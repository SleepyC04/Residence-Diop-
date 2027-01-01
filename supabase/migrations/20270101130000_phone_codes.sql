-- Colony: 2-step sign-in by phone (asked by the owner 2027-01-01).
--
-- After the password, a person types a 6-digit code sent by SMS to their number. Off for every company until one of
-- its admins switches it on (Réglages > Utilisateurs). Rules:
--   * the code is asked once per sign-in, and not again for 90 days on a device they chose to remember;
--   * an admin enters each person's number: a stolen password can't add its own number;
--   * it can only be switched on once every person has a number and the admin has received a real code on theirs;
--   * devices already signed in when it is switched on keep working (nobody is locked out in the middle of service);
--   * an admin can give a code by voice to a person who gets no SMS; BigAnt can switch it off (bigant_tfa_off).
-- The server refuses records, photos and team changes to a sign-in whose code was not entered, whatever the app does.
-- Codes are sent by the edge function tfa-send, the only one that can read a new code (tfa_new, service_role).
-- Safe to run again.

alter table public.companies add column if not exists tfa boolean not null default false;
grant select (tfa) on public.companies to authenticated;

-- 1. Tables: reached only through the functions below --------------------------------------
create table if not exists public.tfa_phones (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  company_id uuid not null,
  phone      text not null,                 -- 224620000000
  ok_at      timestamptz,                   -- a code sent to this number was typed back
  foreign key (company_id, user_id) references public.members(company_id, user_id) on delete cascade
);
create table if not exists public.tfa_codes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  session_id uuid,                          -- null: given by an admin, for any sign-in of this person
  given_by   uuid,
  hash       text not null,
  at         timestamptz not null default now(),
  until      timestamptz not null,
  tries      int not null default 0,
  used       boolean not null default false
);
create index if not exists tfa_codes_user on public.tfa_codes (user_id, at);
create index if not exists tfa_codes_co on public.tfa_codes (company_id, at);
create table if not exists public.tfa_sessions (
  session_id uuid primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  at         timestamptz not null default now()
);
create index if not exists tfa_sessions_user on public.tfa_sessions (user_id);
create table if not exists public.tfa_devices (
  hash       text primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  until      timestamptz not null
);
create index if not exists tfa_devices_user on public.tfa_devices (user_id);
alter table public.tfa_phones enable row level security;
alter table public.tfa_codes enable row level security;
alter table public.tfa_sessions enable row level security;
alter table public.tfa_devices enable row level security;
revoke all on public.tfa_phones, public.tfa_codes, public.tfa_sessions, public.tfa_devices from public, anon, authenticated;

-- 2. Is this sign-in let in? ----------------------------------------------------------------
create or replace function public.tfa_sid() returns uuid
  language sql stable set search_path = public
as $$ select nullif(auth.jwt() ->> 'session_id', '')::uuid $$;

create or replace function public.tfa_hash(a text, b text) returns text
  language sql immutable set search_path = pg_catalog
as $$ select encode(sha256(convert_to(a || ':' || b, 'UTF8')), 'hex') $$;

create or replace function public.tfa_in() returns boolean
  language sql stable security definer set search_path = public
as $$
  select not exists (select 1 from members m join companies c on c.id = m.company_id
                      where m.user_id = auth.uid() and c.tfa)
      or exists (select 1 from tfa_sessions s where s.session_id = tfa_sid() and s.user_id = auth.uid())
$$;

-- records and photos: one more rule on top of the others (read, add, change, delete)
drop policy if exists docs_tfa on public.docs;
create policy docs_tfa on public.docs as restrictive for all to authenticated
  using ((select public.tfa_in())) with check ((select public.tfa_in()));
drop policy if exists bons_tfa on storage.objects;
create policy bons_tfa on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'bons' or (select public.tfa_in()))
  with check (bucket_id <> 'bons' or (select public.tfa_in()));

-- team and company changes (set_member, remove_member and any later function)
create or replace function public.tfa_guard() returns trigger
  language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is not null and not public.tfa_in() then
    raise exception 'tfa: code needed' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists members_tfa on public.members;
create trigger members_tfa before insert or update or delete on public.members
  for each row execute function public.tfa_guard();
drop trigger if exists companies_tfa on public.companies;
create trigger companies_tfa before update or delete on public.companies
  for each row execute function public.tfa_guard();

create or replace function public.company_code(c uuid) returns text
  language sql stable security definer set search_path = public
as $$ select code from companies where id = c and public.is_admin(c) and public.tfa_in() $$;

-- 3. The person signing in ------------------------------------------------------------------
-- what the app asks right after the password; dev = this device's token, if it was remembered
create or replace function public.tfa_me(dev text default null) returns jsonb
  language plpgsql security definer set search_path = public
as $$
declare u uuid := auth.uid(); ph text;
begin
  if u is null then raise exception 'denied'; end if;
  if tfa_in() then return jsonb_build_object('need', false); end if;
  if coalesce(dev, '') <> '' and tfa_sid() is not null and exists (
       select 1 from tfa_devices where hash = tfa_hash(u::text, dev) and user_id = u and until > now()) then
    insert into tfa_sessions(session_id, user_id) values (tfa_sid(), u) on conflict do nothing;
    return jsonb_build_object('need', false);
  end if;
  select right(phone, 4) into ph from tfa_phones where user_id = u;
  return jsonb_build_object('need', true, 'end', ph);
end $$;

-- a code typed. Never raises for a wrong code: the count of tries must be kept.
create or replace function public.tfa_check(code text, keep boolean default false) returns jsonb
  language plpgsql security definer set search_path = public
as $$
declare u uuid := auth.uid(); s uuid := tfa_sid(); k text := regexp_replace(coalesce(code, ''), '\D', '', 'g');
        z tfa_codes; tok text;
begin
  if u is null or s is null then raise exception 'denied'; end if;
  perform pg_advisory_xact_lock(hashtext('tfa' || u::text));
  select * into z from tfa_codes q
   where q.user_id = u and not q.used and q.until > now() and q.tries < 5
     and (q.session_id = s or q.session_id is null) and q.hash = tfa_hash(q.id::text, k)
   limit 1;
  if z.id is null then
    update tfa_codes q set tries = q.tries + 1
     where q.user_id = u and not q.used and q.until > now() and q.tries < 5
       and (q.session_id = s or q.session_id is null);
    if exists (select 1 from tfa_codes q where q.user_id = u and not q.used and q.until > now() and q.tries < 5
                and (q.session_id = s or q.session_id is null)) then
      return jsonb_build_object('err', 'bad');
    end if;
    return jsonb_build_object('err', 'old');
  end if;
  update tfa_codes q set used = true where q.user_id = u and (q.session_id = s or q.id = z.id);
  insert into tfa_sessions(session_id, user_id) values (s, u) on conflict do nothing;
  if z.session_id is not null then update tfa_phones set ok_at = now() where user_id = u; end if;
  delete from tfa_devices where until < now();
  if keep then
    tok := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    insert into tfa_devices(hash, user_id, until) values (tfa_hash(u::text, tok), u, now() + interval '90 days');
  end if;
  return jsonb_build_object('ok', true, 'dev', tok);
end $$;

-- 4. Sending: called by the edge function only ----------------------------------------------
-- at most one a minute, 5 an hour and 15 a day per person, 100 a day per company
create or replace function public.tfa_new(uid uuid, sid uuid) returns jsonb
  language plpgsql security definer set search_path = public
as $$
declare m members; p tfa_phones; i uuid := gen_random_uuid(); c text; isin boolean;
begin
  perform pg_advisory_xact_lock(hashtext('tfa' || uid::text));
  select * into m from members where user_id = uid limit 1;
  if m.user_id is null or sid is null or not public.co_active(m.company_id) then
    return jsonb_build_object('err', 'no');
  end if;
  isin := not (select tfa from companies where id = m.company_id)
          or exists (select 1 from tfa_sessions where session_id = sid and user_id = uid);
  -- already let in: only an admin trying out their own number
  if isin and m.role <> 'admin' then return jsonb_build_object('err', 'no'); end if;
  select * into p from tfa_phones where user_id = uid;
  if p.phone is null then return jsonb_build_object('err', 'phone'); end if;
  if exists (select 1 from tfa_codes where user_id = uid and given_by is null and at > now() - interval '1 minute') then
    return jsonb_build_object('err', 'wait');
  end if;
  if (select count(*) from tfa_codes where user_id = uid and given_by is null and at > now() - interval '1 hour') >= 5
     or (select count(*) from tfa_codes where user_id = uid and given_by is null and at > now() - interval '1 day') >= 15
     or (select count(*) from tfa_codes where company_id = m.company_id and given_by is null
          and at > now() - interval '1 day') >= 100 then
    return jsonb_build_object('err', 'many');
  end if;
  delete from tfa_codes where at < now() - interval '30 days';
  c := lpad((('x' || encode(extensions.gen_random_bytes(6), 'hex'))::bit(48)::bigint % 1000000)::text, 6, '0');
  insert into tfa_codes(id, user_id, company_id, session_id, hash, until)
  values (i, uid, m.company_id, sid, tfa_hash(i::text, c), now() + interval '10 minutes');
  return jsonb_build_object('id', i, 'phone', p.phone, 'code', c);
end $$;

-- the SMS did not leave: the code doesn't count, so the person can ask again at once
create or replace function public.tfa_undo(cid uuid) returns void
  language sql security definer set search_path = public
as $$ delete from tfa_codes where id = cid and not used $$;

-- 5. The admin ------------------------------------------------------------------------------
create or replace function public.tfa_admin() returns uuid
  language plpgsql stable security definer set search_path = public
as $$
declare co uuid;
begin
  select company_id into co from members where user_id = auth.uid() and role = 'admin';
  if co is null or not tfa_in() then raise exception 'denied' using errcode = '42501'; end if;
  return co;
end $$;

create or replace function public.tfa_list() returns jsonb
  language plpgsql stable security definer set search_path = public
as $$
declare co uuid := tfa_admin();
begin
  return jsonb_build_object('on', (select tfa from companies where id = co),
    'l', coalesce((select jsonb_agg(jsonb_build_object('u', user_id, 'p', phone, 'ok', ok_at is not null))
                     from tfa_phones where company_id = co), '[]'::jsonb));
end $$;

-- a Guinea number, with or without 224; empty = take it off (not while the codes are on)
create or replace function public.tfa_phone(uid uuid, phone text) returns text
  language plpgsql security definer set search_path = public
as $$
declare co uuid := tfa_admin(); n text := regexp_replace(coalesce(phone, ''), '\D', '', 'g');
begin
  if not exists (select 1 from members where company_id = co and user_id = uid) then raise exception 'denied'; end if;
  n := regexp_replace(n, '^(00)?224', '');
  if n = '' then
    if (select tfa from companies where id = co) then return 'on'; end if;
    delete from tfa_phones where user_id = uid;
    return 'ok';
  end if;
  if n !~ '^6\d{8}$' then return 'bad'; end if;
  n := '224' || n;
  if exists (select 1 from tfa_phones p where p.user_id = uid and p.company_id = co and p.phone = n) then return 'ok'; end if;
  -- another number: the codes sent to the old one and the devices remembered with it stop working
  delete from tfa_codes where user_id = uid and not used;
  delete from tfa_devices where user_id = uid;
  insert into tfa_phones as p (user_id, company_id, phone) values (uid, co, n)
    on conflict (user_id) do update set company_id = co, phone = excluded.phone, ok_at = null;
  return 'ok';
end $$;

create or replace function public.tfa_switch(onoff boolean) returns text
  language plpgsql security definer set search_path = public
as $$
declare co uuid := tfa_admin();
begin
  if onoff then
    if exists (select 1 from members m where m.company_id = co
                and not exists (select 1 from tfa_phones p where p.user_id = m.user_id and p.company_id = co)) then
      return 'phones';
    end if;
    if not exists (select 1 from tfa_phones where user_id = auth.uid() and ok_at is not null) then return 'test'; end if;
    -- devices signed in now keep working
    insert into tfa_sessions(session_id, user_id)
      select s.id, s.user_id from auth.sessions s join members m on m.user_id = s.user_id and m.company_id = co
      on conflict do nothing;
  end if;
  update companies set tfa = coalesce(onoff, false) where id = co;
  return 'ok';
end $$;

-- a code to say out loud to someone who gets no SMS: one use, 15 minutes
create or replace function public.tfa_give(uid uuid) returns text
  language plpgsql security definer set search_path = public
as $$
declare co uuid := tfa_admin(); i uuid := gen_random_uuid(); c text;
begin
  if uid = auth.uid() or not exists (select 1 from members where company_id = co and user_id = uid) then
    raise exception 'denied';
  end if;
  update tfa_codes set used = true where user_id = uid and given_by is not null;
  c := lpad((('x' || encode(extensions.gen_random_bytes(6), 'hex'))::bit(48)::bigint % 1000000)::text, 6, '0');
  insert into tfa_codes(id, user_id, company_id, given_by, hash, until)
  values (i, uid, co, auth.uid(), tfa_hash(i::text, c), now() + interval '15 minutes');
  return c;
end $$;

-- 6. BigAnt: switch it off for a company whose admin can't get in ------------------------------
create or replace function public.bigant_tfa_off(cid uuid) returns void
  language plpgsql security definer set search_path = public
as $$
begin
  perform public.bigant_check();
  update companies set tfa = false where id = cid;
end $$;

create or replace function public.bigant_company(cid uuid) returns jsonb
  language plpgsql stable security definer set search_path = public, auth
as $$
begin
  perform public.bigant_check();
  return jsonb_build_object(
    'tfa', (select c.tfa from public.companies c where c.id = cid),
    'members', coalesce((select jsonb_agg(jsonb_build_object('name', m.name, 'role', m.role, 'email', u.email,
                                         'last', u.last_sign_in_at) order by m.role, m.name)
                           from public.members m join auth.users u on u.id = m.user_id
                          where m.company_id = cid), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at desc)
                            from public.bigant_payments p where p.company_id = cid), '[]'::jsonb));
end $$;

-- 7. Who may call what ----------------------------------------------------------------------
revoke execute on function public.tfa_sid(), public.tfa_hash(text, text), public.tfa_in(), public.tfa_guard(),
  public.tfa_me(text), public.tfa_check(text, boolean), public.tfa_new(uuid, uuid), public.tfa_undo(uuid),
  public.tfa_admin(), public.tfa_list(), public.tfa_phone(uuid, text), public.tfa_switch(boolean),
  public.tfa_give(uuid), public.bigant_tfa_off(uuid) from public, anon, authenticated;
grant execute on function public.tfa_in(), public.tfa_me(text), public.tfa_check(text, boolean), public.tfa_list(),
  public.tfa_phone(uuid, text), public.tfa_switch(boolean), public.tfa_give(uuid), public.bigant_tfa_off(uuid)
  to authenticated;
grant execute on function public.tfa_new(uuid, uuid), public.tfa_undo(uuid) to service_role;
