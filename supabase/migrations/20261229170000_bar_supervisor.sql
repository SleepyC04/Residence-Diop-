-- Colony v140: "Superviseur bar" (role barsup)
-- NOT APPLIED YET: to apply only with the owner's OK, just before v140 goes online.
--
--   barsup  everything the bar may do (same guards), and may also take an item off a bill that is still open.
--           Every item taken off must be written on the bill ("rmv"); the server then copies it to the deletions
--           list (kind trash) itself, with the member's name, so it can't be skipped.
--           Never: room nights, late checkout, purchases for the client, prices, payments, closed receipts, settings,
--           bookings, Cigale records (docs_sel already keeps those for admin, accountant and viewer).
--
-- The rules for barsup are policies of their own, added to docs_ins, docs_upd and bons_add: those are not touched, so
-- this can be applied before or after any other migration that rewrites them.
begin;

-- 1. The role ---------------------------------------------------------------
alter table public.members drop constraint if exists members_role_check;
alter table public.members add constraint members_role_check
  check (role in ('admin','staff','bar','accountant','rooms','viewer','barsup'));

create or replace function public.set_member(uid uuid, newrole text) returns void
  language plpgsql security definer set search_path = public
as $$
declare cid uuid;
begin
  select company_id into cid from members where user_id = auth.uid() and role = 'admin';
  if cid is null or newrole not in ('admin','staff','bar','accountant','rooms','viewer','barsup') or uid = auth.uid() then
    raise exception 'denied';
  end if;
  update members set role = newrole where company_id = cid and user_id = uid;
end $$;

-- 2. What it may write: the same records as the bar ------------------------------
drop policy if exists docs_ins_sup on public.docs;
create policy docs_ins_sup on public.docs for insert to authenticated with check (
  public.my_role(company_id) = 'barsup'
  and (kind in ('tab','shift') or (kind = 'rec' and data->>'type' = 'bar')));
drop policy if exists docs_upd_sup on public.docs;
create policy docs_upd_sup on public.docs for update to authenticated
  using (public.my_role(company_id) = 'barsup' and kind = 'tab')
  with check (public.my_role(company_id) = 'barsup' and kind = 'tab');

drop policy if exists bons_add_sup on storage.objects;
create policy bons_add_sup on storage.objects for insert to authenticated
with check (
  bucket_id = 'bons'
  and exists (select 1 from public.members m
               where m.user_id = auth.uid()
                 and m.company_id::text = (storage.foldername(objects.name))[1]
                 and m.role = 'barsup' and public.co_active(m.company_id))
);

-- 3. New records: as for the bar (from 20261219100000_rooms_role, only the role test changes) --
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
  if new.kind = 'tab' and (new.deleted or coalesce(new.data->>'type','') not in ('bar','acct')) then
    raise exception 'bar: can only open bar or long-term bills' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.docs_guard_new() from public, anon, authenticated;

-- 4. Changes to a bill: as for the bar (from 20261216190000_bar_pay_to_card), except items taken off --
create or replace function public.docs_guard()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare i int; o jsonb; n jsonb; me text; ok boolean; feeup numeric := 0; feedn numeric := 0;
  r text; sup boolean; adds jsonb; bad text;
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
  if jsonb_array_length(coalesce(new.data->'pays','[]')) < jsonb_array_length(coalesce(old.data->'pays','[]')) then
    raise exception 'bar: cannot remove a payment' using errcode = '42501';
  end if;
  for i in 0 .. jsonb_array_length(coalesce(old.data->'pays','[]')) - 1 loop
    o := old.data->'pays'->i; n := new.data->'pays'->i;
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
    if (case when sup then old.data - 'rmv' else old.data end - 'items' - 'label' - 'pays' - 'fee')
       is distinct from (case when sup then new.data - 'rmv' else new.data end - 'items' - 'label' - 'pays' - 'fee') then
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
              where not coalesce(new.data->'rmv','[]') @> jsonb_build_array(z)) then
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
                       bool_or(z ? 'rm' or z ? 'lco' or z ? 'db') fix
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

-- 5. Every item taken off goes to the deletions list, from the bill or from the receipt (a bill closed before the
--    removal was sent). Same shape as the app's own entries (logDel), so admins see it and can put it back.
create or replace function public.docs_sup_log() returns trigger
  language plpgsql security definer set search_path = public
as $$
begin
  if new.kind not in ('tab','rec') or new.data is null or jsonb_array_length(coalesce(new.data->'rmv','[]')) = 0
     or public.my_role(new.company_id) is distinct from 'barsup' then
    return null;
  end if;
  insert into public.docs (company_id, kind, id, data)
  select new.company_id, 'trash', z->>'id',
         jsonb_build_object('id', z->>'id', 'at', coalesce(z->>'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
           'by', (select name from public.members where company_id = new.company_id and user_id = auth.uid()),
           'kind', 'item', 'tid', new.data->'id', 'label', new.data->'label', 'guest', new.data->'guest',
           'ttype', new.data->'type', 'item', z->'l')
    from jsonb_array_elements(new.data->'rmv') z
   where coalesce(z->>'id','') <> ''
  on conflict (company_id, kind, id) do nothing;
  return null;
end $$;
revoke execute on function public.docs_sup_log() from public, anon, authenticated;
drop trigger if exists docs_sup_log on public.docs;
create trigger docs_sup_log after insert or update on public.docs
  for each row execute function public.docs_sup_log();

commit;
