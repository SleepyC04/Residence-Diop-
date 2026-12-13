-- Store apps (App Store, Play Store): anyone can delete their own account from inside the app.
-- NOT APPLIED YET: apply only when the owner says so.
--
-- What is deleted: the person's sign-in (auth.users) and, through "on delete cascade", their place in every company
-- (members). What stays: the company's bills, receipts, bookings and photos of bons (docs, storage), which are
-- accounting records the company must keep; names written on them (who took a payment) stay as written.
-- A company's only admin cannot delete their account while other people are still in the company: they first make
-- someone else admin (otherwise nobody could manage the team any more). Error text: 'last_admin'.

create or replace function public.delete_my_account() returns void
  language plpgsql security definer set search_path = public
as $$
declare
  me uuid := auth.uid();
  c  uuid;
begin
  if me is null then raise exception 'denied'; end if;
  for c in select company_id from members where user_id = me and role = 'admin' loop
    if not exists (select 1 from members where company_id = c and role = 'admin' and user_id <> me)
       and exists (select 1 from members where company_id = c and user_id <> me) then
      raise exception 'last_admin';
    end if;
  end loop;
  delete from auth.users where id = me;
end $$;

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
