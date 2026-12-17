-- Colony v88: "Gestion des chambres" (role rooms)
--   rooms  sees the rooms and the bookings calendar in the app (no bills, no bar, no amounts);
--          may add NEW bookings only: never change, cancel or delete a booking, never open, change or close
--          a bill, never write a receipt, settings or anything else. Bookings it adds are unpaid (no status).
-- The app hides the rest; reading stays as for staff (docs_sel), only writing is limited here.
-- Room cleaning: one record of kind 'cln' per room (id = room number), ticked by admin, staff and rooms.

-- 1. The role --------------------------------------------------------------
alter table public.members drop constraint if exists members_role_check;
alter table public.members add constraint members_role_check
  check (role in ('admin','staff','bar','accountant','rooms'));

create or replace function public.set_member(uid uuid, newrole text) returns void
  language plpgsql security definer set search_path = public
as $$
declare cid uuid;
begin
  select company_id into cid from members where user_id = auth.uid() and role = 'admin';
  if cid is null or newrole not in ('admin','staff','bar','accountant','rooms') or uid = auth.uid() then
    raise exception 'denied';
  end if;
  update members set role = newrole where company_id = cid and user_id = uid;
end $$;

-- 2. What rooms may create: bookings and cleaning ticks; it may change cleaning ticks only
drop policy if exists docs_ins on public.docs;
create policy docs_ins on public.docs for insert to authenticated with check (
  case public.my_role(company_id)
    when 'admin' then true
    when 'staff' then kind in ('tab','rec','book','trash','cln')
    -- the app saves with "insert or update", which checks this rule even for an
    -- existing record, so what the bar may create is checked in docs_guard_new
    when 'bar'   then kind in ('tab','shift') or (kind = 'rec' and data->>'type' = 'bar')
    when 'rooms' then kind in ('book','cln')
    else false end);

drop policy if exists docs_upd on public.docs;
create policy docs_upd on public.docs for update to authenticated
  using (
  case public.my_role(company_id)
    when 'admin' then true
    when 'staff' then kind in ('tab','book','cln')
    when 'bar'   then kind = 'tab'
    when 'rooms' then kind = 'cln'
    else false end)
  with check (
  case public.my_role(company_id)
    when 'admin' then true
    when 'staff' then kind in ('tab','book','cln')
    when 'bar'   then kind = 'tab'
    when 'rooms' then kind = 'cln'
    else false end);

-- 3. A booking from rooms must be new, complete and unpaid; a cleaning tick is never deleted ----
create or replace function public.docs_guard_new() returns trigger
  language plpgsql security definer set search_path = public
as $$
declare me text; r text;
begin
  r := public.my_role(new.company_id);
  if new.kind = 'cln' then
    if new.deleted or new.data is null or (new.data->>'room') is distinct from new.id then
      raise exception 'cln: one record per room, never deleted' using errcode = '42501';
    end if;
    return new;
  end if;
  if r = 'rooms' then
    if exists (select 1 from public.docs d
                where d.company_id = new.company_id and d.kind = new.kind and d.id = new.id) then
      raise exception 'rooms: cannot change a booking' using errcode = '42501';
    end if;
    if new.kind <> 'book' or new.deleted or new.data is null or (new.data->>'id') is distinct from new.id
       or coalesce(new.data->>'st','') <> '' then
      raise exception 'rooms: can only add a new unpaid booking' using errcode = '42501';
    end if;
    return new;
  end if;
  if r is distinct from 'bar' then
    return new;
  end if;
  if exists (select 1 from public.docs d
              where d.company_id = new.company_id and d.kind = new.kind and d.id = new.id) then
    return new;                                     -- a save of an existing record: the update rules decide
  end if;
  if new.kind = 'shift' then
    select name into me from public.members where company_id = new.company_id and user_id = auth.uid();
    if new.deleted or new.data is null or (new.data->>'id') is distinct from new.id
       or (new.data->>'by') is distinct from me or new.data ? 'x' then
      raise exception 'bar: a shift close must be new and in your own name' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.kind = 'tab' and (new.deleted or coalesce(new.data->>'type','') not in ('bar','acct')) then
    raise exception 'bar: can only open bar or long-term bills' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.docs_guard_new() from public, anon, authenticated;
