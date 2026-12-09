-- Cigale: the money-out add-on of Colony, sold separately.
-- BigAnt switches it on per company (companies.addons); nobody else can.
-- Expenses (kind 'exp') and Cigale settings (kind 'cig') are refused for a company without it.

alter table public.companies add column if not exists addons text[] not null default '{}';
-- members may read which add-ons their company has (read only: there is no update policy)
grant select (addons) on public.companies to authenticated;

create or replace function public.has_addon(co uuid, a text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.companies where id = co and a = any(addons))
$$;

create or replace function public.docs_addon_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.kind in ('exp', 'cig') then
    if not public.has_addon(new.company_id, 'cigale') then
      raise exception 'cigale: add-on not active for this company' using errcode = '42501';
    end if;
    -- an expense is cancelled (data.x), never deleted, so the money trail stays complete
    if new.deleted or new.data is null then
      raise exception 'cigale: an expense is cancelled, never deleted' using errcode = '42501';
    end if;
    if (new.data->>'id') is distinct from new.id then
      raise exception 'cigale: id mismatch' using errcode = '42501';
    end if;
  end if;
  return new;
end
$$;

drop trigger if exists docs_addon_guard on public.docs;
create trigger docs_addon_guard before insert or update on public.docs
  for each row execute function public.docs_addon_guard();

-- Expenses hold wages and other private figures: only admins and the accountant may read them.
drop policy if exists docs_sel on public.docs;
create policy docs_sel on public.docs for select to authenticated
  using (public.is_member(company_id)
         and (kind not in ('exp', 'cig') or public.my_role(company_id) in ('admin', 'accountant')));
