-- The Android app on Google Play: anyone can delete their own account from inside the app (Google's rule).
-- NOT APPLIED YET: apply only when the owner says so, before the app is published.
--
-- Deleted: the person's sign-in (auth.users) and, through "on delete cascade", their place in the company (members).
-- Kept: the company's bills, receipts, bookings and photos; names written on them stay as written.
-- The password is asked again and checked here: a tablet at the till stays signed in and is used by several people.
-- A company's only admin cannot leave while other people are still in it: they first make someone else admin.
-- Errors: 'wrong_password', 'last_admin', 'denied'.

create or replace function public.delete_my_account(pw text) returns void
  language plpgsql security definer set search_path = public, extensions, auth
as $$
declare
  me uuid := auth.uid();
  h  text;
  c  uuid;
begin
  if me is null then raise exception 'denied' using errcode = '42501'; end if;
  select encrypted_password into h from auth.users where id = me;
  if coalesce(h, '') = '' or coalesce(pw, '') = '' or extensions.crypt(pw, h) <> h then
    -- slows down guessing from a tablet left signed in
    perform pg_sleep(1);
    raise exception 'wrong_password' using errcode = '42501';
  end if;
  for c in select company_id from members where user_id = me and role = 'admin' order by company_id loop
    -- two admins leaving at the same moment: the second one waits here and sees that the first is gone
    perform 1 from companies where id = c for update;
    if not exists (select 1 from members where company_id = c and role = 'admin' and user_id <> me)
       and exists (select 1 from members where company_id = c and user_id <> me) then
      raise exception 'last_admin' using errcode = 'P0001';
    end if;
  end loop;
  delete from auth.users where id = me;
end $$;

revoke execute on function public.delete_my_account(text) from public, anon;
grant execute on function public.delete_my_account(text) to authenticated;
