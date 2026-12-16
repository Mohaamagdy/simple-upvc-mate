-- Jobs that were already running before the system ("طلب قائم"):
--  * opening_cost: what was already spent on the job before go-live (typed by
--    hand). It is job cost (work in progress, then cost of sales when the job
--    is closed) but no money moves: it left the cash before the opening balance.
--  * Only partners and accountants set it, like opening_paid.
--  * Money paid before the system can't be more than the job.
--  * A job entered already «completed» with an installation date inside a
--    closed month is refused, as editing one would be.

alter table public.orders
  add column if not exists opening_cost numeric(14,2) not null default 0;
alter table public.orders drop constraint if exists orders_opening_cost_nonneg;
alter table public.orders add constraint orders_opening_cost_nonneg check (opening_cost >= 0);
alter table public.orders drop constraint if exists orders_opening_paid_le_total;
alter table public.orders add constraint orders_opening_paid_le_total check (coalesce(opening_paid, 0) <= total + 0.005);

create or replace function public.guard_order_opening_paid()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null
     and not public.is_money_user()
     and ((tg_op = 'INSERT' and (new.opening_paid <> 0 or new.opening_cost <> 0))
          or (tg_op = 'UPDATE' and (new.opening_paid is distinct from old.opening_paid
                                    or new.opening_cost is distinct from old.opening_cost))) then
    raise exception 'Only partners and accountants set money paid or spent before the system';
  end if;
  return new;
end $$;

create or replace function public.guard_closed_order()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    -- An existing job entered as already installed: its revenue lands on the installation day.
    if new.status = 'completed' and new.installed_at is not null then
      perform public.raise_if_closed((new.installed_at at time zone 'Africa/Cairo')::date);
    end if;
    return new;
  end if;
  if old.status = 'completed' and old.installed_at is not null then
    if tg_op = 'DELETE' then
      perform public.raise_if_closed((old.installed_at at time zone 'Africa/Cairo')::date);
    elsif new.total is distinct from old.total
       or new.status is distinct from old.status
       or new.installed_at is distinct from old.installed_at
       or new.opening_paid is distinct from old.opening_paid
       or new.opening_cost is distinct from old.opening_cost then
      perform public.raise_if_closed((old.installed_at at time zone 'Africa/Cairo')::date);
    end if;
  end if;
  -- Closing a job inside a closed month (back-dating) is not possible: the stamp is now().
  return coalesce(new, old);
end $$;

drop trigger if exists guard_closed_period on public.orders;
create trigger guard_closed_period before insert or update or delete on public.orders
  for each row execute function public.guard_closed_order();
