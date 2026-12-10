-- Colony: base schema (companies, members, docs) and the functions the app calls.
--
-- These objects were first made by hand in the Supabase dashboard; this file records
-- them so a fresh database can be built from supabase/migrations/ alone. It matches the
-- live database as of 2026-12-10, minus what the later migrations add or replace:
--   20261209120000_server_roles   roles bar/accountant, my_role, docs_ins/docs_upd, guards
--   20261209180000_shift_close    "shift" records
--   20261209230000_cigale_addon   companies.addons, has_addon, docs_sel for expenses
-- Every statement is safe to run again on the live database (it changes nothing there).
--
-- One company per user. A person creates a company (and becomes its admin) or joins
-- one with its 8-letter code (as staff). Everything the app keeps is a "doc": one JSON
-- record per (company, kind, id), synced by updated_at.

-- 1. Tables -----------------------------------------------------------------
create table if not exists public.companies (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  code       text not null unique
             default upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8)),
  created_at timestamptz not null default now()
);

create table if not exists public.members (
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  role       text not null,
  name       text not null,
  primary key (company_id, user_id)
);
-- 20261209120000 sets this same rule again
alter table public.members drop constraint if exists members_role_check;
alter table public.members add constraint members_role_check
  check (role in ('admin','staff','bar','accountant'));

-- kind: cfg, menu, tab (bill), rec (receipt), book (booking), trash, shift, exp, cig
create table if not exists public.docs (
  company_id uuid not null references public.companies(id) on delete cascade,
  kind       text not null,
  id         text not null,
  data       jsonb,
  deleted    boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (company_id, kind, id)
);
-- the app pulls everything changed since its last sync
create index if not exists docs_sync on public.docs (company_id, updated_at);

-- 2. updated_at is always set by the server ---------------------------------
create or replace function public.touch() returns trigger
  language plpgsql set search_path = public
as $$
begin new.updated_at := clock_timestamp(); return new; end $$;
drop trigger if exists docs_touch on public.docs;
create trigger docs_touch before insert or update on public.docs
  for each row execute function public.touch();

-- 3. Membership helpers -----------------------------------------------------
create or replace function public.is_member(c uuid) returns boolean
  language sql stable security definer set search_path = public
as $$ select exists(select 1 from public.members where company_id=c and user_id=auth.uid()) $$;

create or replace function public.is_admin(c uuid) returns boolean
  language sql stable security definer set search_path = public
as $$ select exists(select 1 from public.members where company_id=c and user_id=auth.uid() and role='admin') $$;

-- 4. Functions the app calls (sb.rpc) ---------------------------------------
create or replace function public.create_company(cname text, uname text) returns uuid
  language plpgsql security definer set search_path = public
as $$
declare cid uuid;
begin
  if auth.uid() is null or coalesce(trim(cname),'')='' or coalesce(trim(uname),'')='' then raise exception 'invalid'; end if;
  if exists(select 1 from members where user_id=auth.uid()) then raise exception 'already a member'; end if;
  insert into companies(name) values (trim(cname)) returning id into cid;
  insert into members(company_id, user_id, role, name) values (cid,auth.uid(),'admin',trim(uname));
  return cid;
end $$;

create or replace function public.join_company(jcode text, uname text) returns uuid
  language plpgsql security definer set search_path = public
as $$
declare cid uuid;
begin
  if auth.uid() is null or coalesce(trim(uname),'')='' then raise exception 'invalid'; end if;
  if exists(select 1 from members where user_id=auth.uid()) then raise exception 'already a member'; end if;
  select id into cid from companies where code=upper(trim(jcode));
  if cid is null then raise exception 'bad code'; end if;
  insert into members(company_id, user_id, role, name) values (cid,auth.uid(),'staff',trim(uname));
  return cid;
end $$;

-- the join code, shown to admins only
create or replace function public.company_code(c uuid) returns text
  language sql stable security definer set search_path = public
as $$ select code from companies where id=c and public.is_admin(c) $$;

-- an admin changes someone else's role (20261209120000 replaces this with the full role list)
create or replace function public.set_member(uid uuid, newrole text) returns void
  language plpgsql security definer set search_path = public
as $$
declare cid uuid;
begin
  select company_id into cid from members where user_id = auth.uid() and role = 'admin';
  if cid is null or newrole not in ('admin','staff','bar','accountant') or uid = auth.uid() then
    raise exception 'denied';
  end if;
  update members set role = newrole where company_id = cid and user_id = uid;
end $$;

-- an admin removes someone else from the company
create or replace function public.remove_member(uid uuid) returns void
  language plpgsql security definer set search_path = public
as $$
declare cid uuid;
begin
  select company_id into cid from members where user_id=auth.uid() and role='admin';
  if cid is null or uid=auth.uid() then raise exception 'denied'; end if;
  delete from members where company_id=cid and user_id=uid;
end $$;

revoke execute on function public.is_member(uuid), public.is_admin(uuid),
  public.create_company(text,text), public.join_company(text,text), public.company_code(uuid),
  public.set_member(uuid,text), public.remove_member(uuid) from public, anon;
grant execute on function public.is_member(uuid), public.is_admin(uuid),
  public.create_company(text,text), public.join_company(text,text), public.company_code(uuid),
  public.set_member(uuid,text), public.remove_member(uuid) to authenticated;

-- 5. Table access -----------------------------------------------------------
-- Signed-in people only. Companies and members change only through the functions above;
-- the join code is never readable directly (only via company_code, for admins).
-- Nothing is ever deleted through the API: a doc is marked deleted instead.
-- (service_role, used only from the dashboard, is limited the same way on the live database)
revoke all on public.companies, public.members, public.docs from anon;
revoke select, insert, update, delete on public.companies, public.members, public.docs from service_role;
revoke insert, update, delete, truncate, references, trigger on public.companies, public.members from authenticated;
revoke delete, truncate, references, trigger on public.docs from authenticated;
-- companies: only some columns are readable. A table-wide revoke of select would also drop the
-- column grants made later (addons, 20261209230000), so it only runs while the table-wide grant exists.
do $$
begin
  if has_table_privilege('authenticated', 'public.companies', 'select') then
    revoke select on public.companies from authenticated;
  end if;
end $$;
grant select (id, name) on public.companies to authenticated;
grant select on public.members to authenticated;
grant select, insert, update on public.docs to authenticated;

alter table public.companies enable row level security;
alter table public.members   enable row level security;
alter table public.docs      enable row level security;

drop policy if exists co_sel on public.companies;
create policy co_sel on public.companies for select to authenticated using (public.is_member(id));

drop policy if exists mem_sel on public.members;
create policy mem_sel on public.members for select to authenticated using (public.is_member(company_id));

-- starting rules for docs: any member of the company. The later migrations narrow these by
-- role (docs_ins, docs_upd in 20261209120000 and 20261209180000; docs_sel in 20261209230000),
-- so these are only created when missing, to leave the live rules alone.
do $$
begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='docs' and policyname='docs_sel') then
    create policy docs_sel on public.docs for select to authenticated using (public.is_member(company_id));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='docs' and policyname='docs_ins') then
    create policy docs_ins on public.docs for insert to authenticated with check (public.is_member(company_id));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='docs' and policyname='docs_upd') then
    create policy docs_upd on public.docs for update to authenticated
      using (public.is_member(company_id)) with check (public.is_member(company_id));
  end if;
end $$;
