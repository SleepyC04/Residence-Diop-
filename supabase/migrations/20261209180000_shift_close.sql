-- Colony: end-of-shift closes for the bar ("shift" records)
--   admin  may record, change or cancel a close
--   bar    may record a new close, in their own name; never change or remove one
--   staff and accountant: read only

-- 1. Who may create records: the bar may now add "shift" records
drop policy if exists docs_ins on public.docs;
create policy docs_ins on public.docs for insert to authenticated with check (
  case public.my_role(company_id)
    when 'admin' then true
    when 'staff' then kind in ('tab','rec','book','trash')
    -- the app saves with "insert or update", which checks this rule even for an
    -- existing record, so what the bar may create is checked in docs_guard_new
    when 'bar'   then kind in ('tab','shift') or (kind = 'rec' and data->>'type' = 'bar')
    else false end);
-- docs_upd is unchanged: only admin may change a "shift" record

-- 2. A new close from the bar must be new, not cancelled and in the person's own name
create or replace function public.docs_guard_new() returns trigger
  language plpgsql security definer set search_path = public
as $$
declare me text;
begin
  if public.my_role(new.company_id) is distinct from 'bar' then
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
