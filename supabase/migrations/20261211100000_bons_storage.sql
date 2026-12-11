-- Colony: photos of the paper order slips ("bons") joined to bills and receipts.
-- One private bucket. Files live under <company id>/<bill id>/<time>.jpg; JPEG only, 1 MB at most
-- (the app shrinks photos to about 1200 px, roughly 60-150 KB). In the rules, objects.name is the file name
-- (a bare "name" inside the members lookup would mean the member's name).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bons', 'bons', false, 1048576, array['image/jpeg'])
on conflict (id) do nothing;

-- everyone in the company (admin, reception, bar, accountant) can see its bons
create policy bons_read on storage.objects for select to authenticated
using (
  bucket_id = 'bons'
  and exists (select 1 from public.members m
               where m.user_id = auth.uid()
                 and m.company_id::text = (storage.foldername(objects.name))[1])
);

-- admin, reception and bar can add a bon (never replace one: there is no update rule)
create policy bons_add on storage.objects for insert to authenticated
with check (
  bucket_id = 'bons'
  and exists (select 1 from public.members m
               where m.user_id = auth.uid()
                 and m.company_id::text = (storage.foldername(objects.name))[1]
                 and m.role in ('admin', 'staff', 'bar'))
);

-- only an admin can delete a bon
create policy bons_del on storage.objects for delete to authenticated
using (
  bucket_id = 'bons'
  and exists (select 1 from public.members m
               where m.user_id = auth.uid()
                 and m.company_id::text = (storage.foldername(objects.name))[1]
                 and m.role = 'admin')
);
