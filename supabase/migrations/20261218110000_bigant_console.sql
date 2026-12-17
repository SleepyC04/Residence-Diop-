-- BigAnt console (console.html): BigAnt manages every customer company from one private page.
-- Needs 20261218100000_subscription. Only people listed in bigant_admins may call these functions;
-- they are checked by the e-mail of the signed-in account (Supabase confirms e-mails before sign-in).
-- A BigAnt account is not a member of any company.
--
-- Add a BigAnt person (SQL editor):  insert into bigant_admins(email) values ('someone@example.com');

create table if not exists public.bigant_admins (
  email      text primary key check (email = lower(email)),
  created_at timestamptz not null default now()
);
alter table public.bigant_admins enable row level security;
revoke all on public.bigant_admins from anon, authenticated;
insert into public.bigant_admins(email) values ('nouhouconde@bigantsolutions.com') on conflict do nothing;

create or replace function public.is_bigant() returns boolean
  language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.bigant_admins
                  where email = lower(coalesce(auth.jwt() ->> 'email', '')))
$$;

create or replace function public.bigant_check() returns void
  language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_bigant() then raise exception 'bigant: not allowed' using errcode = '42501'; end if;
end $$;

-- every company, with what the console lists
create or replace function public.bigant_companies()
  returns table (id uuid, name text, code text, created_at timestamptz, trial_until date, paid_until date,
                 plan text, addons text[], active boolean, members bigint, docs bigint, last_at timestamptz,
                 paid_total numeric)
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
           coalesce((select sum(p.amount) from bigant_payments p where p.company_id = c.id), 0)
      from companies c
     order by c.created_at desc;
end $$;

-- one company's people (with their sign-in e-mail) and payment history
create or replace function public.bigant_company(cid uuid) returns jsonb
  language plpgsql stable security definer set search_path = public, auth
as $$
begin
  perform public.bigant_check();
  return jsonb_build_object(
    'members', coalesce((select jsonb_agg(jsonb_build_object('name', m.name, 'role', m.role, 'email', u.email,
                                         'last', u.last_sign_in_at) order by m.role, m.name)
                           from public.members m join auth.users u on u.id = m.user_id
                          where m.company_id = cid), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at desc)
                            from public.bigant_payments p where p.company_id = cid), '[]'::jsonb));
end $$;

-- every payment (for the month's total and the list)
create or replace function public.bigant_payments_all() returns setof public.bigant_payments
  language plpgsql stable security definer set search_path = public
as $$
begin
  perform public.bigant_check();
  return query select * from bigant_payments order by created_at desc;
end $$;

-- record a payment: the period starts the day after the current end (paid or trial) or today,
-- so paying early never loses days; puntil overrides the end date
create or replace function public.bigant_pay(cid uuid, pplan text, pamount numeric, pmethod text, pref text,
                                             puntil date default null) returns date
  language plpgsql security definer set search_path = public
as $$
declare c record; st date; en date;
begin
  perform public.bigant_check();
  select * into c from companies where id = cid;
  if c.id is null then raise exception 'no such company'; end if;
  st := greatest(current_date, coalesce(c.paid_until, current_date - 1) + 1,
                 coalesce(c.trial_until, current_date - 1) + 1);
  en := coalesce(puntil, case pplan
          when '1m'  then (st + interval '1 month')::date - 1
          when '6m'  then (st + interval '6 months')::date - 1
          when '12m' then (st + interval '12 months')::date - 1 end);
  if en is null or pplan not in ('1m', '6m', '12m', 'other') then raise exception 'bad plan or date'; end if;
  update companies set paid_until = en, plan = pplan where id = cid;
  insert into bigant_payments(company_id, plan, amount, method, ref, from_day, to_day)
    values (cid, pplan, coalesce(pamount, 0), pmethod, nullif(trim(pref), ''), st, en);
  return en;
end $$;

-- free days: move the trial end (a past date ends the trial now)
create or replace function public.bigant_trial(cid uuid, puntil date) returns void
  language plpgsql security definer set search_path = public
as $$
begin
  perform public.bigant_check();
  update companies set trial_until = puntil where id = cid;
  if not found then raise exception 'no such company'; end if;
  insert into bigant_payments(company_id, plan, amount, method, ref, from_day, to_day)
    values (cid, 'trial', 0, null, 'jours gratuits', current_date, puntil);
end $$;

-- correct a mistake: set paid_until by hand (no money recorded)
create or replace function public.bigant_set_paid(cid uuid, puntil date) returns void
  language plpgsql security definer set search_path = public
as $$
begin
  perform public.bigant_check();
  update companies set paid_until = puntil where id = cid;
end $$;

-- switch an add-on (Cigale) on or off
create or replace function public.bigant_addon(cid uuid, a text, onoff boolean) returns text[]
  language plpgsql security definer set search_path = public
as $$
declare r text[];
begin
  perform public.bigant_check();
  if a not in ('cigale') then raise exception 'unknown add-on'; end if;
  update companies
     set addons = case when onoff then array(select distinct x from unnest(addons || a) x)
                       else array_remove(addons, a) end
   where id = cid returning addons into r;
  return r;
end $$;

-- delete a company and everything in it (people lose access; their sign-in accounts stay).
-- The name must be typed again. Résidence Diop can't be deleted this way.
create or replace function public.bigant_delete(cid uuid, confirm_name text) returns void
  language plpgsql security definer set search_path = public
as $$
declare n text;
begin
  perform public.bigant_check();
  select name into n from companies where id = cid;
  if n is null then raise exception 'no such company'; end if;
  if cid = 'd4157422-02f1-4d12-9756-fa93117543e7' then raise exception 'protected company'; end if;
  if trim(confirm_name) is distinct from trim(n) then raise exception 'name does not match'; end if;
  delete from companies where id = cid;            -- members, docs, payments go with it (on delete cascade)
end $$;

revoke execute on function public.is_bigant(), public.bigant_check(), public.bigant_companies(),
  public.bigant_company(uuid), public.bigant_payments_all(),
  public.bigant_pay(uuid, text, numeric, text, text, date), public.bigant_trial(uuid, date),
  public.bigant_set_paid(uuid, date), public.bigant_addon(uuid, text, boolean),
  public.bigant_delete(uuid, text) from public, anon;
grant execute on function public.is_bigant(), public.bigant_check(), public.bigant_companies(),
  public.bigant_company(uuid), public.bigant_payments_all(),
  public.bigant_pay(uuid, text, numeric, text, text, date), public.bigant_trial(uuid, date),
  public.bigant_set_paid(uuid, date), public.bigant_addon(uuid, text, boolean),
  public.bigant_delete(uuid, text) to authenticated;
