-- Appointments (kind 'rdv'), regular billing (kind 'pln') and files such as building sites, trips and repairs
-- (kind 'job'), for every kind of business other than hotels and restaurants.
-- NOT APPLIED YET: to apply only with the owner's OK, before the version that has them goes live, after
-- 20261229180000_clients_quotes, 20261229190000_shop_credit_payments and 20261229200000_shop_cost_prices.
--
-- Admins may already write any kind. This lets staff add and change these three, as they already do for clients and
-- quotes. The policies have names of their own: docs_ins and docs_upd are not touched, so this can be applied before
-- or after any other migration that rewrites them. The bar, supervisor, rooms, accountant and viewer roles still write
-- none of the three, and reading follows docs_sel, unchanged. None of these records is ever deleted: the app marks
-- them (x), so a deletion is refused for staff.
begin;

drop policy if exists docs_ins_any on public.docs;
create policy docs_ins_any on public.docs for insert to authenticated with check (
  kind in ('rdv','pln','job') and public.my_role(company_id) = 'staff' and not coalesce(deleted, false));

drop policy if exists docs_upd_any on public.docs;
create policy docs_upd_any on public.docs for update to authenticated
  using (kind in ('rdv','pln','job') and public.my_role(company_id) = 'staff')
  with check (kind in ('rdv','pln','job') and public.my_role(company_id) = 'staff' and not coalesce(deleted, false));

commit;
