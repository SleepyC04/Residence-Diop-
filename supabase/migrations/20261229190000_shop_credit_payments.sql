-- Payments on goods sold on credit (kind 'crp'), for shops: the seller can record them.
-- NOT APPLIED YET: to apply only with the owner's OK, before the version that has shops goes live.
--
-- A receipt can only be changed by an admin, and that stays. A payment on a credit is a record of its own, added once
-- by whoever takes the money. Admins may already write any kind; this lets staff ADD such a payment, in their own name,
-- on a receipt sold on credit. Nobody can change it afterwards, except an admin who cancels it (it stays, marked).
-- The rule for staff is a policy of its own: docs_ins and docs_upd are not touched, so this can be applied before or
-- after any other migration that rewrites them.
begin;

drop policy if exists docs_ins_crp on public.docs;
create policy docs_ins_crp on public.docs for insert to authenticated with check (
  kind = 'crp' and public.my_role(company_id) = 'staff');

create or replace function public.docs_crp_guard() returns trigger
  language plpgsql security definer set search_path = public
as $$
declare me text; o jsonb;
begin
  if new.kind <> 'crp' or auth.uid() is null then
    return new;
  end if;
  if new.deleted or new.data is null or (new.data->>'id') is distinct from new.id then
    raise exception 'crp: a payment is never deleted' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    select d.data into o from public.docs d
     where d.company_id = new.company_id and d.kind = 'crp' and d.id = new.id;
    if o is not null then
      return new;                     -- "insert or update" of an existing one: the update rules decide
    end if;
    if jsonb_typeof(new.data->'a') is distinct from 'number' or (new.data->>'a')::numeric <= 0 then
      raise exception 'crp: the amount must be above zero' using errcode = '42501';
    end if;
    if public.my_role(new.company_id) = 'staff' then
      select name into me from public.members where company_id = new.company_id and user_id = auth.uid();
      if (new.data->>'by') is distinct from me or new.data ? 'x' then
        raise exception 'crp: a payment must be new and in your own name' using errcode = '42501';
      end if;
      if not exists (select 1 from public.docs d
                      where d.company_id = new.company_id and d.kind = 'rec'
                        and d.data->>'inv' = '1'
                        and (d.id = new.data->>'no' or d.data->>'id' = new.data->>'rid')) then
        raise exception 'crp: no such credit' using errcode = '42501';
      end if;
    end if;
    return new;
  end if;
  -- the only change: an admin cancels it. The receipt number may follow a receipt that was renumbered.
  if public.my_role(new.company_id) is distinct from 'admin'
     or (new.data - 'x' - 'no') is distinct from (old.data - 'x' - 'no')
     or (old.data ? 'x' and (new.data->'x') is distinct from (old.data->'x')) then
    raise exception 'crp: a payment cannot be changed' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.docs_crp_guard() from public, anon, authenticated;

drop trigger if exists docs_crp_guard on public.docs;
create trigger docs_crp_guard before insert or update on public.docs
  for each row execute function public.docs_crp_guard();

commit;
