-- Order numbers are assigned by the database, not the browser.
--
-- The browser computed "highest number it can see + 1". A sales user only
-- sees their own orders, so their first order came out as DOC-0001 — which
-- already existed — and every save failed with 409 (unique violation). Two
-- people saving at the same moment could collide the same way.
--
-- This trigger looks at ALL orders (security definer, so RLS doesn't hide
-- any), serialises concurrent inserts with a transaction-level advisory lock,
-- and fills `number` whenever the insert leaves it empty.

create or replace function public.assign_order_number()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  next_n int;
begin
  if new.number is not null and btrim(new.number) <> '' then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext('orders.number'));

  select coalesce(max((substring(number from '(\d+)\s*$'))::int), 0) + 1
    into next_n
    from public.orders;

  new.number := 'DOC-' || lpad(next_n::text, 4, '0');
  return new;
end $$;

revoke execute on function public.assign_order_number() from public, anon, authenticated;

drop trigger if exists assign_order_number on public.orders;
create trigger assign_order_number
  before insert on public.orders
  for each row execute function public.assign_order_number();
