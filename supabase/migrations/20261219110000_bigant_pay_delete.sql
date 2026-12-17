-- BigAnt console: deleting a payment (or a free-days line) from a company's history.
-- Only the OWNER can do it (asked by the owner 2026-12-17): the signed-in e-mail must be the bigant_admins row
-- marked owner, AND the owner's password is checked again, like deleting a company.
-- The company's dates follow: if the deleted line is the one that set paid_until (or trial_until), the date goes
-- back to the latest remaining line of that kind (no paid line left: no paid_until; no free-days line left: the
-- 14-day trial from creation). A line in the middle of the history leaves the dates alone (correct them by hand).

create or replace function public.bigant_is_owner() returns boolean
  language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.bigant_admins
                  where owner and email = lower(coalesce(auth.jwt() ->> 'email', '')))
$$;

create or replace function public.bigant_pay_delete(pid bigint, pw text) returns void
  language plpgsql security definer set search_path = public, extensions, auth
as $$
declare p record; c record; h text; nx record;
begin
  perform public.bigant_check();
  if not public.bigant_is_owner() then
    raise exception 'bigant: owner only' using errcode = '42501';
  end if;
  select u.encrypted_password into h
    from auth.users u join public.bigant_admins a on lower(u.email) = a.email
   where a.owner
   order by u.created_at limit 1;
  if h is null or coalesce(pw, '') = '' or extensions.crypt(pw, h) <> h then
    raise exception 'bigant: wrong password' using errcode = '42501';
  end if;
  select * into p from bigant_payments where id = pid;
  if p.id is null then raise exception 'no such payment'; end if;
  select * into c from companies where id = p.company_id;
  delete from bigant_payments where id = pid;
  if p.plan = 'trial' then
    if c.trial_until = p.to_day then
      select to_day into nx from bigant_payments
       where company_id = c.id and plan = 'trial' order by to_day desc, id desc limit 1;
      update companies set trial_until = coalesce(nx.to_day, (c.created_at)::date + 14) where id = c.id;
    end if;
  elsif c.paid_until = p.to_day then
    select to_day, plan into nx from bigant_payments
     where company_id = c.id and plan <> 'trial' order by to_day desc, id desc limit 1;
    update companies set paid_until = nx.to_day, plan = nx.plan where id = c.id;
  end if;
end $$;

revoke execute on function public.bigant_is_owner(), public.bigant_pay_delete(bigint, text) from public, anon;
grant execute on function public.bigant_is_owner(), public.bigant_pay_delete(bigint, text) to authenticated;
