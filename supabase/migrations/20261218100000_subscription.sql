-- v83: a company pays before it can use Colony.
--
-- Every company has a free trial (trial_until, 14 days from its creation) and a paid period
-- (paid_until), which only BigAnt sets (bigant_activate, from the Supabase dashboard).
-- A company is active while its trial runs, or until 7 days after paid_until (grace).
-- An inactive company keeps reading everything it has (receipts, reports, bons, exports)
-- but can't add or change anything: docs and bons writes are refused, nobody can join it.

-- 1. Columns: readable by the company's members, written by nobody through the app ----------
alter table public.companies add column if not exists trial_until date;
alter table public.companies add column if not exists paid_until  date;
alter table public.companies add column if not exists plan        text;
alter table public.companies alter column trial_until set default (current_date + 14);
grant select (trial_until, paid_until, plan) on public.companies to authenticated;

-- companies made before this change: 14 days from today to choose a plan
update public.companies set trial_until = current_date + 14 where trial_until is null;
-- Résidence Diop: paid 6 months (Jan–Jun 2027) on 2026-12-16, invoice BA-INV-2026-001
update public.companies set paid_until = date '2027-06-30', plan = '6m'
 where id = 'd4157422-02f1-4d12-9756-fa93117543e7';

-- 2. Is the company active? (same rule in the app: subSt) ---------------------------------
create or replace function public.co_active(co uuid) returns boolean
  language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.companies
     where id = co
       and (coalesce(trial_until, date '1970-01-01') >= current_date
            or coalesce(paid_until, date '1970-01-01') + 7 >= current_date))
$$;
revoke execute on function public.co_active(uuid) from public, anon;
grant execute on function public.co_active(uuid) to authenticated;

-- 3. Writes refused for an inactive company (only for people signed in through the app;
--    BigAnt's own fixes from the dashboard are not touched) -------------------------------
create or replace function public.docs_sub_guard() returns trigger
  language plpgsql set search_path = public
as $$
begin
  if auth.uid() is not null and not public.co_active(new.company_id) then
    raise exception 'sub: subscription ended, read only' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists docs_sub_guard on public.docs;
create trigger docs_sub_guard before insert or update on public.docs
  for each row execute function public.docs_sub_guard();

-- bons: adding a photo needs an active company too (reading and the admin's delete stay as they are)
drop policy if exists bons_add on storage.objects;
create policy bons_add on storage.objects for insert to authenticated
  with check (bucket_id = 'bons' and exists (
    select 1 from public.members m
     where m.user_id = auth.uid()
       and m.company_id::text = (storage.foldername(objects.name))[1]
       and m.role in ('admin', 'staff', 'bar')
       and public.co_active(m.company_id)));

-- 4. Nobody joins an inactive company --------------------------------------------------------
create or replace function public.join_company(jcode text, uname text) returns uuid
  language plpgsql security definer set search_path = public
as $$
declare cid uuid;
begin
  if auth.uid() is null or coalesce(trim(uname),'')='' then raise exception 'invalid'; end if;
  if exists(select 1 from members where user_id=auth.uid()) then raise exception 'already a member'; end if;
  select id into cid from companies where code=upper(trim(jcode));
  if cid is null then raise exception 'bad code'; end if;
  if not public.co_active(cid) then raise exception 'sub: subscription ended'; end if;
  insert into members(company_id, user_id, role, name) values (cid,auth.uid(),'staff',trim(uname));
  return cid;
end $$;

-- 5. BigAnt's payment book and activation ----------------------------------------------------
-- Not reachable from the app (row level security on, no policy, no grant): dashboard only.
create table if not exists public.bigant_payments (
  id         bigint generated always as identity primary key,
  company_id uuid not null references public.companies(id) on delete cascade,
  plan       text not null check (plan in ('1m', '6m', '12m', 'trial', 'other')),
  amount     numeric not null default 0,           -- GNF received
  method     text,                                 -- om, momo, bank, cash
  ref        text,                                 -- Orange Money transaction id, bank reference…
  from_day   date not null,
  to_day     date not null,
  created_at timestamptz not null default now()
);
alter table public.bigant_payments enable row level security;
revoke all on public.bigant_payments from anon, authenticated;

-- In the SQL editor, for example after 8 100 000 GNF by Orange Money for 6 months:
--   select bigant_activate('ABCD1234', '6m', 8100000, 'om', 'MP261218.1234.A12345');
-- The period starts the day after the current paid_until (or trial end, or today, whichever is
-- latest), so paying early never loses days. plan 'trial' with months = 0 and a date in `until`
-- gives a prospect free days: select bigant_activate('ABCD1234', 'trial', 0, null, null, '2027-01-31');
create or replace function public.bigant_activate(
  jcode text, pplan text, pamount numeric, pmethod text, pref text, puntil date default null)
  returns date
  language plpgsql security definer set search_path = public
as $$
declare c record; st date; en date;
begin
  select * into c from companies where code = upper(trim(jcode));
  if c.id is null then raise exception 'no company with code %', jcode; end if;
  st := greatest(current_date, coalesce(c.paid_until, current_date - 1) + 1, coalesce(c.trial_until, current_date - 1) + 1);
  en := coalesce(puntil, case pplan
          when '1m'  then (st + interval '1 month')::date - 1
          when '6m'  then (st + interval '6 months')::date - 1
          when '12m' then (st + interval '12 months')::date - 1 end);
  if en is null then raise exception 'unknown plan %, give the end date', pplan; end if;
  if pplan = 'trial' then
    update companies set trial_until = en where id = c.id;
  else
    update companies set paid_until = en, plan = pplan where id = c.id;
  end if;
  insert into bigant_payments(company_id, plan, amount, method, ref, from_day, to_day)
    values (c.id, pplan, coalesce(pamount, 0), pmethod, pref, st, en);
  return en;
end $$;
revoke execute on function public.bigant_activate(text, text, numeric, text, text, date) from public, anon, authenticated;
