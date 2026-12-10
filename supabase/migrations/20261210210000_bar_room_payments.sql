-- Colony: the bar may take payments on room and long-term bills
-- (payments can be added there, never changed or removed; nothing else on those bills changes)
create or replace function public.docs_guard() returns trigger
  language plpgsql security definer set search_path = public
as $$
declare i int; o jsonb; n jsonb;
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

  -- on every bill: payments can be added, never changed or removed
  if jsonb_array_length(coalesce(new.data->'pays','[]')) < jsonb_array_length(coalesce(old.data->'pays','[]')) then
    raise exception 'bar: cannot remove a payment' using errcode = '42501';
  end if;
  for i in 0 .. jsonb_array_length(coalesce(old.data->'pays','[]')) - 1 loop
    if (new.data->'pays'->i) is distinct from (old.data->'pays'->i) then
      raise exception 'bar: cannot change a payment' using errcode = '42501';
    end if;
  end loop;

  if old.data->>'type' <> 'bar' then
    -- room and long-term bills: only items and payments may be added (a card payment raises the card fee),
    -- and an unnamed long-term bill may be named
    if (old.data - 'items' - 'label' - 'pays' - 'fee') is distinct from (new.data - 'items' - 'label' - 'pays' - 'fee') then
      raise exception 'bar: can only add items or payments to this bill' using errcode = '42501';
    end if;
    if coalesce((new.data->>'fee')::numeric,0) < coalesce((old.data->>'fee')::numeric,0) then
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
end $$;
