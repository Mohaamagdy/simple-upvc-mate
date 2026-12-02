-- 0032: opening balances for going live on a business that already runs.
--
-- Money that changed hands BEFORE the go-live day is already inside the
-- treasury's counted opening balances. Recording it as a payment would add it
-- to the treasury a second time. So:
--
--   orders.opening_paid   — what the customer paid before the system. Counts
--                           toward "paid" / "remaining", never toward the
--                           treasury or "collected".
--   purchases.is_opening  — one line-less purchase per supplier holding what we
--                           owed them on day one. It is a payable (and can be
--                           paid off like any invoice) but never stock or cost.
--
-- Only partners and accountants may set opening_paid.

alter table public.orders add column if not exists opening_paid numeric not null default 0;
alter table public.orders add constraint orders_opening_paid_nonneg check (opening_paid >= 0);

alter table public.purchases add column if not exists is_opening boolean not null default false;
create unique index if not exists purchases_one_opening_per_supplier
  on public.purchases (supplier_id) where is_opening;

create or replace function public.guard_order_opening_paid()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if auth.uid() is not null
     and not public.is_money_user()
     and ((tg_op = 'INSERT' and new.opening_paid <> 0)
          or (tg_op = 'UPDATE' and new.opening_paid is distinct from old.opening_paid)) then
    raise exception 'Only partners and accountants set money paid before the system';
  end if;
  return new;
end $$;

drop trigger if exists guard_order_opening_paid on public.orders;
create trigger guard_order_opening_paid before insert or update of opening_paid on public.orders
  for each row execute function public.guard_order_opening_paid();
