-- What the goods cost (kind 'kpc'), for shops: the seller can't read it, whatever the device or the tool used.
-- NOT APPLIED YET: to apply only with the owner's OK, before the version that has shops goes live.
--
-- Products (prd) and stock movements (stk) are read by every member: the seller needs names, selling prices and
-- quantities. Their buying prices, transport and VAT are in records of their own, kind 'kpc', that only admins, the
-- accountant and the viewer can read. A rule of its own (restrictive: it can only take rights away), so docs_sel is not
-- touched. The guard refuses a product or a movement that still carries a buying price.
-- Writing: only admins can write kinds that docs_ins and docs_upd do not name, so nothing to add.
begin;

drop policy if exists docs_sel_kpc on public.docs;
create policy docs_sel_kpc on public.docs as restrictive for select to authenticated using (
  kind <> 'kpc' or public.my_role(company_id) in ('admin', 'accountant', 'viewer'));

create or replace function public.docs_cost_guard() returns trigger
  language plpgsql set search_path = public
as $$
begin
  if new.kind = 'prd' and new.data ? 'pc' then
    raise exception 'kpc: a buying price is not kept on the product' using errcode = '42501';
  end if;
  if new.kind = 'stk' and (new.data ?| array['fr', 'tv']
      or jsonb_path_exists(new.data, '$.ls[*].c')) then
    raise exception 'kpc: a buying price is not kept on the movement' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.docs_cost_guard() from public, anon, authenticated;

drop trigger if exists docs_cost_guard on public.docs;
create trigger docs_cost_guard before insert or update on public.docs
  for each row execute function public.docs_cost_guard();

commit;
