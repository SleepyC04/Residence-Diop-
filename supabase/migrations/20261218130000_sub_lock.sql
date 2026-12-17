-- Colony: full lock for a company that has not paid (asked by the owner 2026-12-17).
-- Until now an ended company stayed read only. From now on, once the trial is over, or 7 days after paid_until,
-- its members can no longer READ its records or bon photos either; only the companies row (to see the
-- subscription) and members stay readable, so the app can show the Abonnement page. Nothing is deleted: the data
-- comes back as soon as BigAnt records a payment. BigAnt's console functions are security definer and still see
-- everything.

-- records: a restrictive rule, added on top of docs_sel (both must pass)
drop policy if exists docs_sub_read on public.docs;
create policy docs_sub_read on public.docs as restrictive for select to authenticated
  using (public.co_active(company_id));

-- bon photos
drop policy if exists bons_read on storage.objects;
create policy bons_read on storage.objects for select to authenticated
using (
  bucket_id = 'bons'
  and exists (select 1 from public.members m
               where m.user_id = auth.uid()
                 and m.company_id::text = (storage.foldername(objects.name))[1]
                 and public.co_active(m.company_id))
);
