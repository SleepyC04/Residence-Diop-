-- Grenier, the food store (add-on 'grenier'): items (kind 'gri'), movements (kind 'grm') and the storekeeper (role 'store')
-- NOT APPLIED YET: to apply only with the owner's OK, before the version that has the Grenier goes live.
--
--   store   sees the Grenier only in the app; may add an item or a movement, in their own name; changes nothing.
--   staff   the same in the Grenier, on top of what staff already does.
--   admin   also changes an item (name, unit, what goes out with sales) and cancels a movement (it stays, marked).
-- The add-on is switched on per company by BigAnt (companies.addons, bigant_addon). Reading follows docs_sel, unchanged:
-- the app needs the bills and receipts to work out what the sales took out, so the storekeeper's device reads them too,
-- as the rooms role does; the app does not show them. Cigale records stay closed to this role.
-- The rules are policies of their own: docs_ins and docs_upd are not touched.
begin;

-- 1. The role ---------------------------------------------------------------
alter table public.members drop constraint if exists members_role_check;
alter table public.members add constraint members_role_check
  check (role in ('admin','staff','bar','accountant','rooms','viewer','barsup','store'));

create or replace function public.set_member(uid uuid, newrole text) returns void
  language plpgsql security definer set search_path = public
as $$
declare cid uuid;
begin
  select company_id into cid from members where user_id = auth.uid() and role = 'admin';
  if cid is null or newrole not in ('admin','staff','bar','accountant','rooms','viewer','barsup','store') or uid = auth.uid() then
    raise exception 'denied';
  end if;
  update members set role = newrole where company_id = cid and user_id = uid;
end $$;

-- 2. Staff and storekeeper add; only admins (docs_upd) change ------------------------
drop policy if exists docs_ins_gr on public.docs;
create policy docs_ins_gr on public.docs for insert to authenticated with check (
  kind in ('gri', 'grm') and public.my_role(company_id) in ('staff', 'store'));

-- 3. What a record may be ------------------------------------------------------
create or replace function public.docs_gr_guard() returns trigger
  language plpgsql security definer set search_path = public
as $$
declare me text; o jsonb;
begin
  if new.kind not in ('gri', 'grm') or auth.uid() is null then
    return new;
  end if;
  if not public.has_addon(new.company_id, 'grenier') then
    raise exception 'grenier: add-on not active for this company' using errcode = '42501';
  end if;
  if new.deleted or new.data is null or (new.data->>'id') is distinct from new.id then
    raise exception 'grenier: never deleted' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    select d.data into o from public.docs d
     where d.company_id = new.company_id and d.kind = new.kind and d.id = new.id;
    if o is not null then
      return new;                     -- an existing one, sent again: nothing happens, or the update rules decide
    end if;
    if new.kind = 'grm' and (coalesce(new.data->>'ty', '') not in ('in', 'out', 'cnt')
        or jsonb_typeof(new.data->'ls') is distinct from 'array') then
      raise exception 'grenier: not a movement' using errcode = '42501';
    end if;
    if public.my_role(new.company_id) is distinct from 'admin' then
      select name into me from public.members where company_id = new.company_id and user_id = auth.uid();
      if (new.data->>'by') is distinct from me or new.data ? 'x' or new.data ? 'lk' or new.data ? 'cg' then
        raise exception 'grenier: a line must be new and in your own name' using errcode = '42501';
      end if;
    end if;
    return new;
  end if;
  -- a movement is never changed, only cancelled, once ('cg' is the admin's "nothing to write in Cigale")
  if new.kind = 'grm' and ((new.data - 'x' - 'cg') is distinct from (old.data - 'x' - 'cg')
      or (old.data ? 'x' and (new.data->'x') is distinct from (old.data->'x'))) then
    raise exception 'grenier: a movement cannot be changed' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.docs_gr_guard() from public, anon, authenticated;

drop trigger if exists docs_gr_guard on public.docs;
create trigger docs_gr_guard before insert or update on public.docs
  for each row execute function public.docs_gr_guard();

-- 4. BigAnt's console may switch it on or off --------------------------------------
create or replace function public.bigant_addon(cid uuid, a text, onoff boolean) returns text[]
  language plpgsql security definer set search_path = public
as $$
declare r text[];
begin
  perform public.bigant_check();
  if a not in ('cigale', 'grenier') then raise exception 'unknown add-on'; end if;
  update companies
     set addons = case when onoff then array(select distinct x from unnest(addons || a) x)
                       else array_remove(addons, a) end
   where id = cid returning addons into r;
  return r;
end $$;

commit;
