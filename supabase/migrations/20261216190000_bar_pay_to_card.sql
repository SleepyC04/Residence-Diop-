-- v79: the bar may also switch its own cash / Orange Money / MoMo payment to card (Visa) and back.
-- To card: the card fee is added to that payment (n.a = o.a + n.fee, fee at most 10 %) and to the bill's fee.
-- Back from card: only to the method it had first (mx), the fee comes off the payment and the bill again.
-- Nothing else about the payment may change; other people's payments and removals stay refused.
create or replace function public.docs_guard()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare i int; o jsonb; n jsonb; me text; ok boolean; feeup numeric := 0; feedn numeric := 0;
begin
  if new.kind <> 'tab' or public.my_role(new.company_id) is distinct from 'bar' then
    return new;
  end if;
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
    if (old.data - 'items' - 'label' - 'pays' - 'fee') is distinct from (new.data - 'items' - 'label' - 'pays' - 'fee') then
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
