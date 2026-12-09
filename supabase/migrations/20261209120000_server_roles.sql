-- Colony: enforce staff roles on the server (not only in the app)
--   admin       everything
--   staff       bills, bookings, deleted-items list; not settings, menu or receipt edits
--   bar         open bar / long-term bills, add items, take payments on bar bills;
--               never change or remove anything; close a bar bill only once its receipt exists
--   accountant  read only

-- 1. Roles ------------------------------------------------------------------
alter table public.members drop constraint if exists members_role_check;
alter table public.members add constraint members_role_check
  check (role in ('admin','staff','bar','accountant'));

create or replace function public.my_role(c uuid) returns text
  language sql stable security definer set search_path = public
as $$ select role from public.members where company_id = c and user_id = auth.uid() $$;
revoke execute on function public.my_role(uuid) from public, anon;
grant execute on function public.my_role(uuid) to authenticated;

create or replace function public.set_member(uid uuid, newrole text) returns void
  language plpgsql security definer set search_path = public
as $$
declare cid uuid;
begin
  select company_id into cid from members where user_id = auth.uid() and role = 'admin';
  if cid is null or newrole not in ('admin','staff','bar','accountant') or uid = auth.uid() then
    raise exception 'denied';
  end if;
  update members set role = newrole where company_id = cid and user_id = uid;
end $$;

-- 2. Carry over the access levels the app kept in its settings --------------
update public.members m set role = 'bar'
  from public.docs d
 where d.kind = 'cfg' and d.id = 'cfg' and d.company_id = m.company_id and m.role = 'staff'
   and coalesce(d.data->'barIds','[]'::jsonb) ? m.user_id::text;
update public.members m set role = 'accountant'
  from public.docs d
 where d.kind = 'cfg' and d.id = 'cfg' and d.company_id = m.company_id and m.role = 'staff'
   and coalesce(d.data->'accIds','[]'::jsonb) ? m.user_id::text;

-- 3. Who may create and change which records --------------------------------
drop policy if exists docs_ins on public.docs;
drop policy if exists docs_upd on public.docs;
create policy docs_ins on public.docs for insert to authenticated with check (
  case public.my_role(company_id)
    when 'admin' then true
    when 'staff' then kind in ('tab','rec','book','trash')
    -- the app saves with "insert or update", which checks this rule even for an
    -- existing bill, so which bills the bar may open is checked in docs_guard_new
    when 'bar'   then kind = 'tab' or (kind = 'rec' and data->>'type' = 'bar')
    else false end);
create policy docs_upd on public.docs for update to authenticated
  using (
  case public.my_role(company_id)
    when 'admin' then true
    when 'staff' then kind in ('tab','book')
    when 'bar'   then kind = 'tab'
    else false end)
  with check (
  case public.my_role(company_id)
    when 'admin' then true
    when 'staff' then kind in ('tab','book')
    when 'bar'   then kind = 'tab'
    else false end);

-- 4. Bar: what may change inside a bill -------------------------------------
create or replace function public.docs_guard() returns trigger
  language plpgsql security definer set search_path = public
as $$
declare i int; o jsonb; n jsonb;
begin
  if new.kind <> 'tab' or public.my_role(new.company_id) is distinct from 'bar' then
    return new;
  end if;
  if old.deleted then
    raise exception 'bar: cannot bring back a deleted bill' using errcode = '42501';
  end if;
  if new.deleted then
    if old.data->>'type' = 'bar' and exists (
         select 1 from public.docs r
          where r.company_id = new.company_id and r.kind = 'rec' and r.data->>'id' = new.id) then
      return new;                                   -- closing a paid bar bill
    end if;
    raise exception 'bar: cannot delete a bill' using errcode = '42501';
  end if;
  if (new.data->>'type') is distinct from (old.data->>'type') then
    raise exception 'bar: cannot change the kind of bill' using errcode = '42501';
  end if;

  if old.data->>'type' = 'bar' then
    -- payments can be added, never changed or removed
    if jsonb_array_length(coalesce(new.data->'pays','[]')) < jsonb_array_length(coalesce(old.data->'pays','[]')) then
      raise exception 'bar: cannot remove a payment' using errcode = '42501';
    end if;
    for i in 0 .. jsonb_array_length(coalesce(old.data->'pays','[]')) - 1 loop
      if (new.data->'pays'->i) is distinct from (old.data->'pays'->i) then
        raise exception 'bar: cannot change a payment' using errcode = '42501';
      end if;
    end loop;
  else
    -- room and long-term bills: only items may be added (and an unnamed long-term bill named)
    if (old.data - 'items' - 'label') is distinct from (new.data - 'items' - 'label') then
      raise exception 'bar: can only add items to this bill' using errcode = '42501';
    end if;
    if (new.data->>'label') is distinct from (old.data->>'label')
       and not (old.data->>'type' = 'acct' and coalesce(btrim(old.data->>'label'),'') = '') then
      raise exception 'bar: cannot rename this bill' using errcode = '42501';
    end if;
  end if;

  -- items can be added or increased, never changed, reduced or removed
  if jsonb_array_length(coalesce(new.data->'items','[]')) < jsonb_array_length(coalesce(old.data->'items','[]')) then
    raise exception 'bar: cannot remove items' using errcode = '42501';
  end if;
  for i in 0 .. jsonb_array_length(coalesce(old.data->'items','[]')) - 1 loop
    o := old.data->'items'->i; n := new.data->'items'->i;
    if (n->>'n') is distinct from (o->>'n') or (n->'p') is distinct from (o->'p')
       or coalesce((n->>'q')::numeric,0) < coalesce((o->>'q')::numeric,0) then
      raise exception 'bar: cannot change or remove items' using errcode = '42501';
    end if;
  end loop;
  return new;
end $$;
revoke execute on function public.docs_guard() from public, anon, authenticated;
drop trigger if exists docs_guard on public.docs;
create trigger docs_guard before update on public.docs
  for each row execute function public.docs_guard();

-- Bar: only bar and long-term bills may be opened (a save of an existing bill is checked above)
create or replace function public.docs_guard_new() returns trigger
  language plpgsql security definer set search_path = public
as $$
begin
  if new.kind <> 'tab' or public.my_role(new.company_id) is distinct from 'bar' then
    return new;
  end if;
  if exists (select 1 from public.docs d
              where d.company_id = new.company_id and d.kind = new.kind and d.id = new.id) then
    return new;
  end if;
  if new.deleted or coalesce(new.data->>'type','') not in ('bar','acct') then
    raise exception 'bar: can only open bar or long-term bills' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.docs_guard_new() from public, anon, authenticated;
drop trigger if exists docs_guard_new on public.docs;
create trigger docs_guard_new before insert on public.docs
  for each row execute function public.docs_guard_new();

-- 5. Housekeeping flagged by the Supabase security advisor ------------------
alter function public.touch() set search_path = public;
