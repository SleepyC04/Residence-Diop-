-- Orders to suppliers (kind 'pco'), and what an employee counted or received until the owner confirms it (kind 'stq'),
-- for shops with stock.
-- NOT APPLIED YET: to apply only with the owner's OK, before the version that has them goes live, after
-- 20261229200000_shop_cost_prices.
--
-- Admins may already write any kind; orders are theirs alone, so 'pco' needs no new right. This lets staff ADD a count
-- or a delivery in their own name, with quantities only. It changes nothing in the stock: the owner confirms it, which
-- writes the real movement ('stk', admins only, as before), or asks for it again. Nobody changes it otherwise and it is
-- never deleted. Neither kind may carry a buying price: everyone in the company reads them. The policy has a name of its
-- own: docs_ins and docs_upd are not touched, so this can be applied before or after any migration that rewrites them.
begin;

drop policy if exists docs_ins_stq on public.docs;
create policy docs_ins_stq on public.docs for insert to authenticated with check (
  kind = 'stq' and public.my_role(company_id) = 'staff' and not coalesce(deleted, false));

create or replace function public.docs_stq_guard() returns trigger
  language plpgsql security definer set search_path = public
as $$
declare me text; o jsonb;
begin
  if new.kind not in ('pco', 'stq') or auth.uid() is null then
    return new;
  end if;
  if new.deleted or new.data is null or (new.data->>'id') is distinct from new.id then
    raise exception 'stq: never deleted' using errcode = '42501';
  end if;
  if new.data ?| array['fr', 'tv', 'pc', 'c'] or jsonb_path_exists(new.data, '$.ls[*].c') then
    raise exception 'stq: no buying price here' using errcode = '42501';
  end if;
  if new.kind = 'pco' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    select d.data into o from public.docs d
     where d.company_id = new.company_id and d.kind = 'stq' and d.id = new.id;
    if o is not null then
      return new;                     -- "insert or update" of an existing one: the update rules decide
    end if;
    if coalesce(new.data->>'ty', '') not in ('cnt', 'in') or jsonb_typeof(new.data->'ls') is distinct from 'array'
       or jsonb_path_exists(new.data, '$.ls[*] ? (@.q.type() != "number" || @.q < 0)')
       or jsonb_path_exists(new.data, '$.ls[*] ? (!exists(@.q) || !exists(@.pid))') then
      raise exception 'stq: quantities only' using errcode = '42501';
    end if;
    select name into me from public.members where company_id = new.company_id and user_id = auth.uid();
    if (new.data->>'by') is distinct from me or new.data ?| array['ok', 'x'] then
      raise exception 'stq: must be new and in your own name' using errcode = '42501';
    end if;
    return new;
  end if;
  -- the only change: an admin confirms it or asks for it again, once
  if public.my_role(new.company_id) is distinct from 'admin'
     or (new.data - 'ok' - 'x') is distinct from (old.data - 'ok' - 'x')
     or (old.data ?| array['ok', 'x'] and new.data is distinct from old.data) then
    raise exception 'stq: cannot be changed' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.docs_stq_guard() from public, anon, authenticated;

drop trigger if exists docs_stq_guard on public.docs;
create trigger docs_stq_guard before insert or update on public.docs
  for each row execute function public.docs_stq_guard();

commit;
