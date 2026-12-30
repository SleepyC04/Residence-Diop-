-- Finished months of Cigale, kept by the server too (record lock<YYYY-MM> of kind 'exp', data.on = 1).
-- NOT APPLIED YET: to apply only with the owner's OK.
--
-- Before, only the app refused to change a finished month: a device that was offline when the month was locked could
-- still send a change to it. Now the server refuses, for every device and tool:
--   - an expense, invoice, transfer, money in or entry by hand added to a locked month, moved out of it, changed in what
--     counts (date, amount, VAT, fee, heading, account, name) or cancelled. A note, a slip number or a tick still pass;
--   - the payroll of a locked month and the closing of a year whose December is locked;
--   - the opening balances, and Cigale's starting balance and card fee, while any month is locked;
--   - equipment, when it would change a locked month.
-- Reopening the month (on = 0, by an admin, in the app) allows all of it again. Colony's receipts are not covered.
-- Only looks at kinds 'exp' and 'cig'; nothing is changed in what is already saved.
begin;

create or replace function public.cg_locked(co uuid, mo text) returns boolean
  language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.docs
    where company_id = co and kind = 'exp' and id = 'lock' || mo and not deleted
      and data->>'on' = '1' and coalesce(data->'x', 'null') in ('null', '0'))
$$;
-- any month locked, from a month on ('' = any)
create or replace function public.cg_locked_from(co uuid, mo text) returns boolean
  language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.docs
    where company_id = co and kind = 'exp' and data->>'ty' = 'lock' and not deleted
      and data->>'on' = '1' and coalesce(data->'x', 'null') in ('null', '0')
      and data->>'mo' collate "C" >= mo collate "C")
$$;
revoke execute on function public.cg_locked(uuid, text) from public, anon, authenticated;
revoke execute on function public.cg_locked_from(uuid, text) from public, anon, authenticated;

create or replace function public.docs_lock_guard() returns trigger
  language plpgsql security definer set search_path = public
as $$
declare
  n jsonb := coalesce(new.data, '{}');
  o jsonb;
  ty text := coalesce(new.data->>'ty', '');
  f text[];
  st text;
  a text; b text; lo text;
begin
  if tg_op = 'UPDATE' then
    o := coalesce(old.data, '{}');
    if o = n and old.deleted = new.deleted then return new; end if;
  -- the app sends "insert, or update when it exists": this rule runs once for each, and only the second one knows what
  -- was there before
  elsif exists (select 1 from public.docs where company_id = new.company_id and kind = new.kind and id = new.id) then
    return new;
  end if;

  if new.kind = 'cig' then
    if o is null then return new; end if;
    if (n->'start') is distinct from (o->'start') or (n->'open') is distinct from (o->'open')
       or coalesce(nullif(n->'acc'->>'cc', ''), '0')::numeric <> coalesce(nullif(o->'acc'->>'cc', ''), '0')::numeric
       or (coalesce(nullif(n->'acc'->>'cc', ''), '0')::numeric <> 0
           and (coalesce(nullif(n->'acc'->>'ct', ''), '18')::numeric <> coalesce(nullif(o->'acc'->>'ct', ''), '18')::numeric
             or coalesce(nullif(n->'acc'->>'cb', ''), 'bank') <> coalesce(nullif(o->'acc'->>'cb', ''), 'bank'))) then
      if public.cg_locked_from(new.company_id, '') then
        raise exception 'cigale: month locked' using errcode = '42501';
      end if;
    end if;
    return new;
  end if;

  if ty in ('', 'inv', 'tr', 'in', 'od') then
    f := array['ty', 'd', 'dd', 'amt', 'tva', 'fee', 'cat', 'm', 'm2', 'payee', 'L'];
    -- an empty or missing field and 0 are the same; cancelled or not, whatever is written about it
    if o is not null
       and coalesce(o->'x', 'null') in ('null', '0') = (coalesce(n->'x', 'null') in ('null', '0'))
       and not exists (select 1 from unnest(f) k
         where coalesce(nullif(nullif(o->>k, ''), '0'), '-') <> coalesce(nullif(nullif(n->>k, ''), '0'), '-')) then
      return new;
    end if;
    a := left(coalesce(n->>'d', n->>'dd', ''), 7);
    b := left(coalesce(o->>'d', o->>'dd', ''), 7);
    if public.cg_locked(new.company_id, a) or (b <> '' and b <> a and public.cg_locked(new.company_id, b)) then
      raise exception 'cigale: month locked' using errcode = '42501';
    end if;
  elsif ty = 'pay' and n ? 'mo' then
    if (o is null or (o->'L') is distinct from (n->'L') or (o->'x') is distinct from (n->'x'))
       and public.cg_locked(new.company_id, n->>'mo') then
      raise exception 'cigale: month locked' using errcode = '42501';
    end if;
  elsif ty = 'yr' then
    if ((n->'is') is distinct from (o->'is') or (n->'st') is distinct from (o->'st')) and public.cg_locked(new.company_id, (n->>'y') || '-12') then
      raise exception 'cigale: month locked' using errcode = '42501';
    end if;
  elsif ty = 'glo' then
    if (n->'L') is distinct from (o->'L') and public.cg_locked_from(new.company_id, '') then
      raise exception 'cigale: month locked' using errcode = '42501';
    end if;
  elsif ty = 'im' then
    select left(data->>'start', 10) into st from public.docs
      where company_id = new.company_id and kind = 'cig' and id = 'cfg';
    -- the first month that moves: from the day in use, or bought if that is earlier (never before Cigale's start);
    -- when only the way it goes out changes, from that day
    if o is not null and coalesce(o->'x', 'null') = coalesce(n->'x', 'null') and not exists (
         select 1 from unnest(array['dp', 'ds', 'v', 'y', 'k', 'a0', 'px']) k
          where coalesce(nullif(nullif(o->>k, ''), '0'), '-') <> coalesce(nullif(nullif(n->>k, ''), '0'), '-')) then
      if coalesce(o->>'od', '') = coalesce(n->>'od', '')
         and coalesce(nullif(o->>'op', ''), '0') = coalesce(nullif(n->>'op', ''), '0') then
        return new;
      end if;
      lo := least(nullif(o->>'od', '') collate "C", nullif(n->>'od', '') collate "C");
    else
      lo := least(greatest(n->>'dp', st) collate "C", (n->>'ds') collate "C",
                  case when o is not null then greatest(o->>'dp', st) end collate "C", (o->>'ds') collate "C");
    end if;
    if lo is not null and public.cg_locked_from(new.company_id, left(lo, 7)) then
      raise exception 'cigale: month locked' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.docs_lock_guard() from public, anon, authenticated;

drop trigger if exists docs_lock_guard on public.docs;
create trigger docs_lock_guard before insert or update on public.docs
  for each row when (new.kind in ('exp', 'cig')) execute function public.docs_lock_guard();

commit;
