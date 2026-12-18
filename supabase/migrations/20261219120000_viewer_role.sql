-- Colony v93: "Lecture seule" (role viewer)
--   viewer  reads everything staff reads (docs_sel, bons_read): notes, bookings, receipts, reports.
--           Writes nothing: docs_ins and docs_upd fall to "else false" for any role they do not name,
--           and bons_add only lets admin, staff and bar add photos. Cigale records (exp, cig) stay
--           are readable by viewer too (below), like admin and accountant.

alter table public.members drop constraint if exists members_role_check;
alter table public.members add constraint members_role_check
  check (role in ('admin','staff','bar','accountant','rooms','viewer'));

create or replace function public.set_member(uid uuid, newrole text) returns void
  language plpgsql security definer set search_path = public
as $$
declare cid uuid;
begin
  select company_id into cid from members where user_id = auth.uid() and role = 'admin';
  if cid is null or newrole not in ('admin','staff','bar','accountant','rooms','viewer') or uid = auth.uid() then
    raise exception 'denied';
  end if;
  update members set role = newrole where company_id = cid and user_id = uid;
end $$;

-- "Sees everything like an admin": Cigale records (expenses, wages) too, read only.
drop policy if exists docs_sel on public.docs;
create policy docs_sel on public.docs for select to authenticated
  using (public.is_member(company_id)
         and (kind not in ('exp', 'cig') or public.my_role(company_id) in ('admin', 'accountant', 'viewer')));
