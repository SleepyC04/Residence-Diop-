-- Colony v153: the bar supervisor corrects the bills and receipts of the day being worked
-- NOT APPLIED YET (waits for the owner). Apply just before v153 goes online.
--
-- Asked by Ken on 2027-01-02: "can alter any invoice, including invoices closed but only for the day in question.
-- Nothing prior to today". On top of 20261229170000_bar_supervisor, for the role barsup only:
--   * open bills: a payment of the day may be taken off, written on the bill ("rmp") and copied to the deletions list;
--     an item dated before the day can no longer be taken off;
--   * receipts of the day, of every kind: quantities of orders and payments of the day, with a reason; who, when, why and
--     the total and payments before are added to the receipt's history ("hist").
-- Never: nights, tourist tax, late checkout, purchases for the client, deposits, prices, new lines, cancelling a receipt,
-- anything dated before the day. The bar's own rules do not change.
begin;

-- 1. The day being worked, as in the app (wday): ends at the time set in Settings (dend, 03:00 by default), UTC like
--    Guinea. One hour more, so that a correction made just before the end still goes through on a slow connection.
create or replace function public.sup_day(cid uuid) returns date
  language sql stable security definer set search_path = public
as $$
  select ((now() at time zone 'utc') - interval '1 hour' - coalesce(
    (select case when data->>'dend' ~ '^(0[0-9]|1[01]):[0-5][0-9]$' then (data->>'dend')::time end
       from docs where company_id = cid and kind = 'cfg' and id = 'cfg'), '03:00'::time)::interval)::date;
$$;
revoke execute on function public.sup_day(uuid) from public, anon, authenticated;

-- a payment a supervisor may change or take off: of the day, not a deposit, not on a partner's account.
-- rday: the day of the receipt, for a payment with no date of its own
create or replace function public.sup_pay_ok(p jsonb, sday date, rday date) returns boolean
  language sql immutable set search_path = public
as $$
  select not (p ? 'dp' or p ? 'cr' or p ? 'iv') and coalesce(p->>'m','') in ('cash','om','momo','card','bank')
     and coalesce((p->>'a')::numeric, 0) > 0
     and coalesce(coalesce(nullif(p->>'wd',''), left(nullif(p->>'ts',''), 10)) >= sday::text, rday >= sday, false);
$$;
revoke execute on function public.sup_pay_ok(jsonb, date, date) from public, anon, authenticated;

-- 2. What it may write --------------------------------------------------------
drop policy if exists docs_ins_sup on public.docs;
create policy docs_ins_sup on public.docs for insert to authenticated with check (
  public.my_role(company_id) = 'barsup' and kind in ('tab','shift','rec'));   -- a new receipt: bar only (docs_guard_new)
drop policy if exists docs_upd_sup on public.docs;
create policy docs_upd_sup on public.docs for update to authenticated
  using (public.my_role(company_id) = 'barsup' and kind in ('tab','rec'))
  with check (public.my_role(company_id) = 'barsup' and kind in ('tab','rec'));

-- 3. New records (from 20261229170000, one rule more for a supervisor's receipts) --
create or replace function public.docs_guard_new() returns trigger
  language plpgsql security definer set search_path = public
as $$
declare me text; r text;
begin
  r := public.my_role(new.company_id);
  if new.kind = 'cln' then
    if new.deleted or new.data is null or (new.data->>'room') is distinct from new.id then
      raise exception 'cln: one record per room, never deleted' using errcode = '42501';
    end if;
    return new;
  end if;
  if r = 'rooms' then
    if exists (select 1 from public.docs d
                where d.company_id = new.company_id and d.kind = new.kind and d.id = new.id) then
      raise exception 'rooms: cannot change a booking' using errcode = '42501';
    end if;
    if new.kind <> 'book' or new.deleted or new.data is null or (new.data->>'id') is distinct from new.id
       or coalesce(new.data->>'st','') <> '' then
      raise exception 'rooms: can only add a new unpaid booking' using errcode = '42501';
    end if;
    return new;
  end if;
  if r is null or r not in ('bar', 'barsup') then
    return new;
  end if;
  if exists (select 1 from public.docs d
              where d.company_id = new.company_id and d.kind = new.kind and d.id = new.id) then
    return new;                                     -- a save of an existing record: the update rules decide
  end if;
  if new.kind = 'shift' then
    select name into me from public.members where company_id = new.company_id and user_id = auth.uid();
    if new.deleted or new.data is null or (new.data->>'id') is distinct from new.id
       or (new.data->>'by') is distinct from me or new.data ? 'x' then
      raise exception 'bar: a shift close must be new and in your own name' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.kind = 'rec' and r = 'barsup' and (new.deleted or coalesce(new.data->>'type','') <> 'bar') then
    raise exception 'bar: can only close bar bills' using errcode = '42501';
  end if;
  if new.kind = 'tab' and (new.deleted or coalesce(new.data->>'type','') not in ('bar','acct')) then
    raise exception 'bar: can only open bar or long-term bills' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.docs_guard_new() from public, anon, authenticated;

-- 4. Open bills (from 20261229170000: payments of the day taken off, items of the day only) --
create or replace function public.docs_guard()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare i int; o jsonb; n jsonb; me text; ok boolean; feeup numeric := 0; feedn numeric := 0;
  r text; sup boolean; adds jsonb; bad text;
  oldp jsonb; rp jsonb; pos int; sday date;
begin
  if new.kind <> 'tab' then
    return new;
  end if;
  r := coalesce(public.my_role(new.company_id), '');
  if r not in ('bar', 'barsup') then
    return new;
  end if;
  sup := r = 'barsup';
  if old.deleted then
    raise exception 'bar: cannot bring back a deleted bill' using errcode = '42501';
  end if;
  if new.deleted then
    if old.data->>'type' = 'bar' and exists (
         select 1 from public.docs r
          where r.company_id = new.company_id and r.kind = 'rec' and r.data->>'id' = new.id) then
      return new;                                   -- closing a paid bar bill
    end if;
    raise exception 'bar: cannot delete a bill' using errcode = '42501';
  end if;
  if (new.data->>'type') is distinct from (old.data->>'type') then
    raise exception 'bar: cannot change the kind of bill' using errcode = '42501';
  end if;

  -- on every bill: payments can be added, never removed; changed only to correct the method of one's own
  -- cash / Orange Money / MoMo payment (the earlier method is kept in "mx")
  oldp := coalesce(old.data->'pays','[]');
  if sup then
    -- supervisor: a payment of the day may be taken off, if the bill says so in "rmp" (id, at, by, y = the payment)
    sday := public.sup_day(new.company_id);
    for rp in select e from jsonb_array_elements(coalesce(new.data->'rmp','[]')) e
              where not exists (select 1 from jsonb_array_elements(coalesce(old.data->'rmp','[]')) y where y->>'id' = e->>'id')
    loop
      if coalesce(rp->>'id','') = '' or jsonb_typeof(rp->'y') is distinct from 'object'
         or exists (select 1 from public.docs d
                     where d.company_id = new.company_id and d.kind = 'trash' and d.id = rp->>'id') then
        raise exception 'bar: removed payment badly recorded' using errcode = '42501';
      end if;
      -- not found: taken off before it was ever sent, so nothing is missing from the bill either
      select (e.i - 1)::int into pos from jsonb_array_elements(oldp) with ordinality e(p, i) where e.p = rp->'y' limit 1;
      if pos is not null then
        if not public.sup_pay_ok(rp->'y', sday, null) then
          raise exception 'bar: cannot remove this payment' using errcode = '42501';
        end if;
        oldp := oldp - pos;
        feedn := feedn + coalesce((rp->'y'->>'fee')::numeric, 0);
      end if;
    end loop;
  end if;
  if jsonb_array_length(coalesce(new.data->'pays','[]')) < jsonb_array_length(oldp) then
    raise exception 'bar: cannot remove a payment' using errcode = '42501';
  end if;
  for i in 0 .. jsonb_array_length(oldp) - 1 loop
    o := oldp->i; n := new.data->'pays'->i;
    if n is distinct from o then
      if me is null then
        select name into me from public.members where company_id = new.company_id and user_id = auth.uid();
      end if;
      ok := (o->>'by') is not distinct from me;
      -- between cash / OM / MoMo (and card without a fee): same amount
      if ok and not (o ? 'fee') and not (n ? 'fee')
         and (o - 'm' - 'mx') = (n - 'm' - 'mx')
         and (o->>'m') in ('cash', 'om', 'momo', 'card') and (n->>'m') in ('cash', 'om', 'momo', 'card') then
        null;
      -- cash / OM / MoMo to card with the card fee
      elsif ok and not (o ? 'fee') and (o->>'m') in ('cash', 'om', 'momo') and (n->>'m') = 'card'
         and (o - 'm' - 'mx' - 'a') = (n - 'm' - 'mx' - 'a' - 'fee')
         and (n->>'fee')::numeric > 0 and (n->>'fee')::numeric <= ceil((o->>'a')::numeric * 0.1)
         and (n->>'a')::numeric = (o->>'a')::numeric + (n->>'fee')::numeric then
        feeup := feeup + (n->>'fee')::numeric;
      -- card back to the method it had first, the fee taken off
      elsif ok and (o ? 'fee') and (o->>'m') = 'card' and (o->>'mx') in ('cash', 'om', 'momo')
         and (n->>'m') = (o->>'mx') and not (n ? 'fee') and not (n ? 'mx')
         and (o - 'm' - 'mx' - 'a' - 'fee') = (n - 'm' - 'a')
         and (n->>'a')::numeric = (o->>'a')::numeric - (o->>'fee')::numeric then
        feedn := feedn + (o->>'fee')::numeric;
      -- card back to another of cash / OM / MoMo, the fee taken off, first method still kept
      elsif ok and (o ? 'fee') and (o->>'m') = 'card' and (o->>'mx') in ('cash', 'om', 'momo')
         and (n->>'m') in ('cash', 'om', 'momo') and (n->>'mx') = (o->>'mx') and not (n ? 'fee')
         and (o - 'm' - 'a' - 'fee') = (n - 'm' - 'a')
         and (n->>'a')::numeric = (o->>'a')::numeric - (o->>'fee')::numeric then
        feedn := feedn + (o->>'fee')::numeric;
      else
        raise exception 'bar: cannot change a payment' using errcode = '42501';
      end if;
    end if;
  end loop;
  if (feeup > 0 or feedn > 0)
     and coalesce((new.data->>'fee')::numeric,0) < coalesce((old.data->>'fee')::numeric,0) + feeup - feedn then
    raise exception 'bar: card fee does not match' using errcode = '42501';
  end if;

  if old.data->>'type' <> 'bar' then
    -- room and long-term bills: only items and payments may be added (a card payment raises the card fee),
    -- and an unnamed long-term bill may be named
    if (case when sup then old.data - 'rmv' - 'rmp' else old.data end - 'items' - 'label' - 'pays' - 'fee')
       is distinct from (case when sup then new.data - 'rmv' - 'rmp' else new.data end - 'items' - 'label' - 'pays' - 'fee') then
      raise exception 'bar: can only add items or payments to this bill' using errcode = '42501';
    end if;
    if coalesce((new.data->>'fee')::numeric,0) < coalesce((old.data->>'fee')::numeric,0) - feedn then
      raise exception 'bar: cannot lower the card fee' using errcode = '42501';
    end if;
    if (new.data->>'label') is distinct from (old.data->>'label')
       and not (old.data->>'type' = 'acct' and coalesce(btrim(old.data->>'label'),'') = '') then
      raise exception 'bar: cannot rename this bill' using errcode = '42501';
    end if;
  end if;

  -- what is written as removed never changes. For the bar too: its device saving a bill as it was just before a
  -- supervisor's removal is refused, takes the removal in and sends again, instead of bringing the item back
  if exists (select 1 from jsonb_array_elements(coalesce(old.data->'rmv','[]')) z
              where not coalesce(new.data->'rmv','[]') @> jsonb_build_array(z))
     or exists (select 1 from jsonb_array_elements(coalesce(old.data->'rmp','[]')) z
              where not coalesce(new.data->'rmp','[]') @> jsonb_build_array(z)) then
    raise exception 'bar: cannot change the list of removed items' using errcode = '42501';
  end if;
  if sup then
    -- supervisor: an item may be taken off, but only if the bill says so in "rmv" (id, at, by, l = the item, l.q = how
    -- many). docs_sup_log copies each new line to the deletions list.
    select coalesce(jsonb_agg(z), '[]') into adds
      from jsonb_array_elements(coalesce(new.data->'rmv','[]')) z
     where not exists (select 1 from jsonb_array_elements(coalesce(old.data->'rmv','[]')) y where y->>'id' = z->>'id');
    if exists (select 1 from jsonb_array_elements(adds) z
                where coalesce(z->>'id','') = '' or coalesce((z->'l'->>'q')::numeric,0) <= 0
                   or exists (select 1 from public.docs d
                               where d.company_id = new.company_id and d.kind = 'trash' and d.id = z->>'id')) then
      raise exception 'bar: removed item badly recorded' using errcode = '42501';
    end if;
    -- every item: how many before, now, and written as removed (same item, price and time)
    with o1 as (select concat_ws('|', z->>'e', z->>'n', z->>'p', z->>'d') k, sum(coalesce((z->>'q')::numeric,0)) q,
                       bool_or(z ? 'rm' or z ? 'lco' or z ? 'db' or coalesce(z->>'d','9') < sday::text) fix
                  from jsonb_array_elements(coalesce(old.data->'items','[]')) z group by 1),
         n1 as (select concat_ws('|', z->>'e', z->>'n', z->>'p', z->>'d') k, sum(coalesce((z->>'q')::numeric,0)) q
                  from jsonb_array_elements(coalesce(new.data->'items','[]')) z group by 1),
         a1 as (select concat_ws('|', z->'l'->>'e', z->'l'->>'n', z->'l'->>'p', z->'l'->>'d') k,
                       sum((z->'l'->>'q')::numeric) q
                  from jsonb_array_elements(adds) z group by 1)
    select o1.k into bad
      from o1 left join n1 using (k) left join a1 using (k)
     where coalesce(n1.q,0) < o1.q and (o1.fix or coalesce(n1.q,0) < o1.q - coalesce(a1.q,0))
     limit 1;
    if bad is not null then
      raise exception 'bar: item removed without being recorded' using errcode = '42501';
    end if;
    return new;
  end if;

  -- items can be added or increased, never changed, reduced or removed
  if jsonb_array_length(coalesce(new.data->'items','[]')) < jsonb_array_length(coalesce(old.data->'items','[]')) then
    raise exception 'bar: cannot remove items' using errcode = '42501';
  end if;
  for i in 0 .. jsonb_array_length(coalesce(old.data->'items','[]')) - 1 loop
    o := old.data->'items'->i; n := new.data->'items'->i;
    if (n->>'n') is distinct from (o->>'n') or (n->'p') is distinct from (o->'p')
       or coalesce((n->>'q')::numeric,0) < coalesce((o->>'q')::numeric,0) then
      raise exception 'bar: cannot change or remove items' using errcode = '42501';
    end if;
  end loop;
  return new;
end $function$;
revoke execute on function public.docs_guard() from public, anon, authenticated;

-- 5. Receipts ------------------------------------------------------------------
create or replace function public.docs_sup_rec() returns trigger
  language plpgsql security definer set search_path = public
as $$
declare o jsonb; n jsonb; sday date; rday date; me text; h0 int; h1 int; i int; pos int; rate numeric;
  rest jsonb; p jsonb; tot numeric; paid numeric; bad text;
begin
  if coalesce(public.my_role(old.company_id), '') <> 'barsup' then
    return new;
  end if;
  if new.kind is distinct from old.kind or new.id is distinct from old.id
     or new.company_id is distinct from old.company_id then
    raise exception 'bar: cannot turn a record into another' using errcode = '42501';
  end if;
  if new.kind <> 'rec' then
    return new;
  end if;
  o := old.data; n := new.data;
  if not new.deleted and not old.deleted and n = o then
    return new;                                     -- sent twice
  end if;
  if new.deleted or old.deleted or n is null or o ? 'void' or o ? 'dpc' then
    raise exception 'bar: cannot delete, cancel or bring back a receipt' using errcode = '42501';
  end if;
  sday := public.sup_day(old.company_id);
  if left(old.id, 8) !~ '^[0-9]{8}$' or left(old.id, 8) < to_char(sday, 'YYYYMMDD') then
    raise exception 'bar: receipt of an earlier day' using errcode = '42501';
  end if;
  rday := to_date(left(old.id, 8), 'YYYYMMDD');

  -- only the lines, totals and payments, and the name on a bar receipt
  if (o - 'snap' - 'pays' - 'hist' - 'mt' - 'pd' - (case when o->>'type' = 'bar' then '{label,guest}' else '{}' end)::text[])
     is distinct from
     (n - 'snap' - 'pays' - 'hist' - 'mt' - 'pd' - (case when o->>'type' = 'bar' then '{label,guest}' else '{}' end)::text[])
     or (not o ? 'inv' and (o->'pd') is distinct from (n->'pd'))
     or ((o->'snap') - 'ls' - 'ht' - 'tva' - 'tot') is distinct from ((n->'snap') - 'ls' - 'ht' - 'tva' - 'tot') then
    raise exception 'bar: cannot change this on a receipt' using errcode = '42501';
  end if;

  -- the history: nothing taken off, and the new correction says who, why and what was there before
  select name into me from public.members where company_id = old.company_id and user_id = auth.uid();
  h0 := jsonb_array_length(coalesce(o->'hist','[]')); h1 := jsonb_array_length(coalesce(n->'hist','[]'));
  if h1 <= h0 then
    raise exception 'bar: correction not recorded' using errcode = '42501';
  end if;
  for i in 0 .. h1 - 1 loop
    p := n->'hist'->i;
    if i < h0 then
      if p is distinct from o->'hist'->i then
        raise exception 'bar: cannot change the history' using errcode = '42501';
      end if;
    elsif p->>'by' is distinct from me or p->>'act' is distinct from 'edit' or coalesce(btrim(p->>'why'),'') = ''
       or coalesce(p->>'ts','') = ''
       or (i = h0 and (p->'was'->'tot' is distinct from o->'snap'->'tot' or p->'was'->'pays' is distinct from o->'pays')) then
      raise exception 'bar: correction badly recorded' using errcode = '42501';
    end if;
  end loop;

  -- lines: same article, price and day as before; only the quantity of an order of the day moves
  rate := coalesce((o->'snap'->>'rate')::numeric, 0) / 100;
  with o1 as (select l - 'q' - 'base' - 'v' - 'ub' - 'ut' k, sum((l->>'q')::numeric) q, sum((l->>'base')::numeric) b,
                     sum((l->>'v')::numeric) v,
                     bool_or(l ? 'rm' or l ? 'lco' or l ? 'db' or l ? 'tour' or coalesce(l->>'d','9') < sday::text) fix
                from jsonb_array_elements(coalesce(o->'snap'->'ls','[]')) l group by 1),
       n1 as (select l - 'q' - 'base' - 'v' - 'ub' - 'ut' k, sum((l->>'q')::numeric) q, sum((l->>'base')::numeric) b,
                     sum((l->>'v')::numeric) v, min((l->>'q')::numeric) mn, count(*) c,
                     coalesce(bool_or((l->>'tx')::boolean), false) tx
                from jsonb_array_elements(coalesce(n->'snap'->'ls','[]')) l group by 1)
  select coalesce(o1.k, n1.k)::text into bad
    from o1 full join n1 on o1.k = n1.k
   where o1.k is null                                                                    -- a new line
      or (o1.fix and (n1.k is null or (n1.q, n1.b, n1.v) is distinct from (o1.q, o1.b, o1.v)))
      or (n1.k is not null and not o1.fix
          and (n1.mn is null or n1.mn <= 0 or n1.q <> trunc(n1.q) or (n1.k ? 'fee' and n1.q > o1.q)
               or n1.b is null or n1.v is null or o1.q <= 0
               or abs(n1.b - n1.q * o1.b / o1.q) > n1.c
               or abs(n1.v - case when n1.tx then n1.b * rate else 0 end) > n1.c))
   limit 1;
  if bad is not null then
    raise exception 'bar: cannot change this line' using errcode = '42501';
  end if;
  select sum((l->>'base')::numeric + (l->>'v')::numeric) into tot
    from jsonb_array_elements(coalesce(n->'snap'->'ls','[]')) l;
  if tot is null or tot is distinct from (n->'snap'->>'tot')::numeric
     or tot is distinct from (n->'snap'->>'ht')::numeric + (n->'snap'->>'tva')::numeric
     or (n->'snap'->>'tva')::numeric is distinct from
        (select sum((l->>'v')::numeric) from jsonb_array_elements(n->'snap'->'ls') l) then
    raise exception 'bar: totals do not add up' using errcode = '42501';
  end if;

  -- payments: each one of before is still there or was one of the day, each new one is of the day
  rest := coalesce(n->'pays','[]');
  for p in select e from jsonb_array_elements(coalesce(o->'pays','[]')) e loop
    pos := null;
    select (e.i - 1)::int into pos from jsonb_array_elements(rest) with ordinality e(y, i) where e.y = p limit 1;
    if pos is not null then
      rest := rest - pos;
    elsif not public.sup_pay_ok(p, sday, rday) then
      raise exception 'bar: cannot change this payment' using errcode = '42501';
    end if;
  end loop;
  if exists (select 1 from jsonb_array_elements(rest) e where not public.sup_pay_ok(e, sday, rday)) then
    raise exception 'bar: cannot add this payment' using errcode = '42501';
  end if;
  select coalesce(sum((e->>'a')::numeric), 0) into paid from jsonb_array_elements(coalesce(n->'pays','[]')) e;
  if (o ? 'inv' and paid > tot) or (not o ? 'inv' and paid <> tot) then
    raise exception 'bar: payments must equal the total' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.docs_sup_rec() from public, anon, authenticated;
drop trigger if exists docs_sup_rec on public.docs;
create trigger docs_sup_rec before update on public.docs
  for each row execute function public.docs_sup_rec();

-- 6. The deletions list: payments taken off too --------------------------------
create or replace function public.docs_sup_log() returns trigger
  language plpgsql security definer set search_path = public
as $$
begin
  if new.kind not in ('tab','rec') or new.data is null or (not new.data ? 'rmv' and not new.data ? 'rmp')
     or public.my_role(new.company_id) is distinct from 'barsup' then
    return null;
  end if;
  insert into public.docs (company_id, kind, id, data)
  select new.company_id, 'trash', z->>'id',
         jsonb_build_object('id', z->>'id', 'at', coalesce(z->>'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
           'by', (select name from public.members where company_id = new.company_id and user_id = auth.uid()),
           'kind', 'item', 'tid', new.data->'id', 'label', new.data->'label', 'guest', new.data->'guest',
           'ttype', new.data->'type', 'item', z->'l')
    from jsonb_array_elements(coalesce(new.data->'rmv','[]')) z
   where coalesce(z->>'id','') <> ''
  on conflict (company_id, kind, id) do nothing;
  insert into public.docs (company_id, kind, id, data)
  select new.company_id, 'trash', z->>'id',
         jsonb_build_object('id', z->>'id', 'at', coalesce(z->>'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
           'by', (select name from public.members where company_id = new.company_id and user_id = auth.uid()),
           'kind', 'pay', 'tid', new.data->'id', 'label', new.data->'label', 'guest', new.data->'guest',
           'ttype', new.data->'type', 'pay', z->'y')
    from jsonb_array_elements(coalesce(new.data->'rmp','[]')) z
   where coalesce(z->>'id','') <> ''
  on conflict (company_id, kind, id) do nothing;
  return null;
end $$;
revoke execute on function public.docs_sup_log() from public, anon, authenticated;

commit;
