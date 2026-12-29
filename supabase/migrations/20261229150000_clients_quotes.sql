-- Clients (kind 'cli') and quotes (kind 'quo'), for companies in services and trade.
-- NOT APPLIED YET: to apply only with the owner's OK, before the version that has them goes live.
--
-- Admins may already write any kind. This lets staff add and change clients and quotes too, exactly as they already do
-- for bills and bookings. Nothing else changes: the bar, rooms, accountant and viewer roles write neither (bar and
-- rooms by the lists below, accountant and viewer by "else false"), and reading follows docs_sel, unchanged.
-- Same policies as in 20261219100000_rooms_role.sql, with 'cli' and 'quo' added on the staff lines.
begin;

drop policy if exists docs_ins on public.docs;
create policy docs_ins on public.docs for insert to authenticated with check (
  case public.my_role(company_id)
    when 'admin' then true
    when 'staff' then kind in ('tab','rec','book','trash','cln','cli','quo')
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
    when 'staff' then kind in ('tab','book','cln','cli','quo')
    when 'bar'   then kind = 'tab'
    when 'rooms' then kind = 'cln'
    else false end)
  with check (
  case public.my_role(company_id)
    when 'admin' then true
    when 'staff' then kind in ('tab','book','cln','cli','quo')
    when 'bar'   then kind = 'tab'
    when 'rooms' then kind = 'cln'
    else false end);

commit;
