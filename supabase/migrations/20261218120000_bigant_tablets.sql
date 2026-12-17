-- BigAnt console: tablets rented by BigAnt to a company (250 000 GNF per tablet a month, paid with the plan).
-- companies.tablets = how many it rents now (BigAnt only, not readable from the app);
-- bigant_payments.tablets = how many a payment covered. bigant_pay takes the count and keeps it on the company.

alter table public.companies add column if not exists tablets int not null default 0 check (tablets >= 0);
alter table public.bigant_payments add column if not exists tablets int not null default 0 check (tablets >= 0);
-- Résidence Diop rents 2 tablets (agreement BA-2026-001)
update public.companies set tablets = 2 where id = 'd4157422-02f1-4d12-9756-fa93117543e7';

drop function if exists public.bigant_pay(uuid, text, numeric, text, text, date);
create or replace function public.bigant_pay(cid uuid, pplan text, pamount numeric, pmethod text, pref text,
                                             puntil date default null, ptablets int default null) returns date
  language plpgsql security definer set search_path = public
as $$
declare c record; st date; en date;
begin
  perform public.bigant_check();
  select * into c from companies where id = cid;
  if c.id is null then raise exception 'no such company'; end if;
  if ptablets is not null and ptablets < 0 then raise exception 'bad tablet count'; end if;
  st := greatest(current_date, coalesce(c.paid_until, current_date - 1) + 1,
                 coalesce(c.trial_until, current_date - 1) + 1);
  en := coalesce(puntil, case pplan
          when '1m'  then (st + interval '1 month')::date - 1
          when '6m'  then (st + interval '6 months')::date - 1
          when '12m' then (st + interval '12 months')::date - 1 end);
  if en is null or pplan not in ('1m', '6m', '12m', 'other') then raise exception 'bad plan or date'; end if;
  update companies set paid_until = en, plan = pplan, tablets = coalesce(ptablets, tablets) where id = cid;
  insert into bigant_payments(company_id, plan, amount, method, ref, from_day, to_day, tablets)
    values (cid, pplan, coalesce(pamount, 0), pmethod, nullif(trim(pref), ''), st, en, coalesce(ptablets, c.tablets));
  return en;
end $$;

drop function if exists public.bigant_companies();
create or replace function public.bigant_companies()
  returns table (id uuid, name text, code text, created_at timestamptz, trial_until date, paid_until date,
                 plan text, addons text[], active boolean, members bigint, docs bigint, last_at timestamptz,
                 paid_total numeric, tablets int)
  language plpgsql stable security definer set search_path = public
as $$
begin
  perform public.bigant_check();
  return query
    select c.id, c.name, c.code, c.created_at, c.trial_until, c.paid_until, c.plan, c.addons,
           public.co_active(c.id),
           (select count(*) from members m where m.company_id = c.id),
           (select count(*) from docs d where d.company_id = c.id),
           (select max(d.updated_at) from docs d where d.company_id = c.id),
           coalesce((select sum(p.amount) from bigant_payments p where p.company_id = c.id), 0),
           c.tablets
      from companies c
     order by c.created_at desc;
end $$;

-- change the number of tablets rented without a payment (a tablet given back, or added mid-plan)
create or replace function public.bigant_tablets(cid uuid, n int) returns void
  language plpgsql security definer set search_path = public
as $$
begin
  perform public.bigant_check();
  if n is null or n < 0 then raise exception 'bad tablet count'; end if;
  update companies set tablets = n where id = cid;
  if not found then raise exception 'no such company'; end if;
end $$;

revoke execute on function public.bigant_pay(uuid, text, numeric, text, text, date, int),
  public.bigant_companies(), public.bigant_tablets(uuid, int) from public, anon;
grant execute on function public.bigant_pay(uuid, text, numeric, text, text, date, int),
  public.bigant_companies(), public.bigant_tablets(uuid, int) to authenticated;

-- Deleting a company also asks for the OWNER's password (the bigant_admins row marked owner, DEE's
-- nouhouconde@bigantsolutions.com), whoever is signed in: another BigAnt person can't delete with their own.
-- Checked against auth.users with pgcrypto's crypt (extensions schema on Supabase).
-- The old two-argument version is removed.
alter table public.bigant_admins add column if not exists owner boolean not null default false;
update public.bigant_admins set owner = true where email = 'nouhouconde@bigantsolutions.com';
create unique index if not exists bigant_admins_one_owner on public.bigant_admins (owner) where owner;
drop function if exists public.bigant_delete(uuid, text);
create or replace function public.bigant_delete(cid uuid, confirm_name text, pw text) returns void
  language plpgsql security definer set search_path = public, extensions, auth
as $$
declare n text; h text;
begin
  perform public.bigant_check();
  select u.encrypted_password into h
    from auth.users u join public.bigant_admins a on lower(u.email) = a.email
   where a.owner
   order by u.created_at limit 1;
  if h is null or coalesce(pw, '') = '' or extensions.crypt(pw, h) <> h then
    raise exception 'bigant: wrong password' using errcode = '42501';
  end if;
  select name into n from companies where id = cid;
  if n is null then raise exception 'no such company'; end if;
  if cid = 'd4157422-02f1-4d12-9756-fa93117543e7' then raise exception 'protected company'; end if;
  if trim(confirm_name) is distinct from trim(n) then raise exception 'name does not match'; end if;
  delete from companies where id = cid;            -- members, docs, payments go with it (on delete cascade)
end $$;
revoke execute on function public.bigant_delete(uuid, text, text) from public, anon;
grant execute on function public.bigant_delete(uuid, text, text) to authenticated;
