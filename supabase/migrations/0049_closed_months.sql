-- Closing a month (قفل الشهر). Once a month's books are approved, nothing
-- dated inside it can be added, changed or deleted: its reports stay as they
-- were printed. A correction goes into the current month instead.
--
-- Partners and accountants close a month; only a partner can reopen one.
-- Changes made with no signed-in user (the database owner fixing data) are
-- not blocked, like the other guards.

create table if not exists public.closed_months (
  id uuid not null unique default gen_random_uuid(),
  month text primary key check (month ~ '^\d{4}-\d{2}$'),
  closed_at timestamptz not null default now(),
  closed_by uuid default auth.uid() references public.profiles (id)
);

alter table public.closed_months enable row level security;
drop policy if exists "read any user" on public.closed_months;
create policy "read any user" on public.closed_months for select to authenticated using (true);
drop policy if exists "close money users" on public.closed_months;
create policy "close money users" on public.closed_months for insert to authenticated
  with check (public.is_money_user() and month < to_char(current_date, 'YYYY-MM'));
drop policy if exists "reopen partners only" on public.closed_months;
create policy "reopen partners only" on public.closed_months for delete to authenticated
  using (public.current_role_of_user() = 'partner');
grant select, insert, delete on public.closed_months to authenticated;

drop trigger if exists audit on public.closed_months;
create trigger audit after insert or update or delete on public.closed_months
  for each row execute function public.write_audit();

-- Is this day inside a closed month?
create or replace function public.month_is_closed(d date)
returns boolean language sql stable security definer set search_path = public as $$
  select d is not null and exists (select 1 from public.closed_months where month = to_char(d, 'YYYY-MM'))
$$;
grant execute on function public.month_is_closed(date) to authenticated;

create or replace function public.raise_if_closed(d date)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and public.month_is_closed(d) then
    raise exception 'PERIOD_CLOSED: %', to_char(d, 'YYYY-MM');
  end if;
end $$;

-- One guard for every table whose rows carry their own date (column named in the trigger).
create or replace function public.guard_closed_period()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  col text := tg_argv[0];
begin
  if tg_op in ('UPDATE', 'DELETE') then
    perform public.raise_if_closed(((to_jsonb(old) ->> col))::date);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    perform public.raise_if_closed(((to_jsonb(new) ->> col))::date);
  end if;
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'payments', 'supplier_payments', 'expenses', 'purchases', 'order_materials',
    'account_transfers', 'capital_movements', 'cash_counts', 'stocktakes',
    'employee_advances', 'advance_repayments']
  loop
    execute format('drop trigger if exists guard_closed_period on public.%I', t);
    execute format('create trigger guard_closed_period before insert or update or delete on public.%I
      for each row execute function public.guard_closed_period(%L)', t, 'date');
  end loop;
end $$;

-- Bill lines take their bill's date (linking a line to a job changes that month's cost).
create or replace function public.guard_closed_purchase_item()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    perform public.raise_if_closed((select date from public.purchases where id = old.purchase_id));
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    perform public.raise_if_closed((select date from public.purchases where id = new.purchase_id));
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists guard_closed_period on public.purchase_items;
create trigger guard_closed_period before insert or update or delete on public.purchase_items
  for each row execute function public.guard_closed_purchase_item();

-- Salaries: a closed month's salary cannot change, but it can still be paid
-- later (the payment is dated the day it is paid).
create or replace function public.guard_closed_payroll()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public.raise_if_closed((new.month || '-01')::date);
  elsif tg_op = 'DELETE' then
    perform public.raise_if_closed((old.month || '-01')::date);
    perform public.raise_if_closed((old.paid_at at time zone 'Africa/Cairo')::date);
  else
    if (to_jsonb(new) - 'paid_at' - 'account_id' - 'voucher_no') is distinct from (to_jsonb(old) - 'paid_at' - 'account_id' - 'voucher_no') then
      perform public.raise_if_closed((old.month || '-01')::date);
      perform public.raise_if_closed((new.month || '-01')::date);
    end if;
    if new.paid_at is distinct from old.paid_at or new.account_id is distinct from old.account_id then
      perform public.raise_if_closed((old.paid_at at time zone 'Africa/Cairo')::date);
      perform public.raise_if_closed((new.paid_at at time zone 'Africa/Cairo')::date);
    end if;
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists guard_closed_period on public.payroll_entries;
create trigger guard_closed_period before insert or update or delete on public.payroll_entries
  for each row execute function public.guard_closed_payroll();

-- A job earned in a closed month (closed «completed» then) keeps its price and its status.
create or replace function public.guard_closed_order()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'completed' and old.installed_at is not null then
    if tg_op = 'DELETE' then
      perform public.raise_if_closed((old.installed_at at time zone 'Africa/Cairo')::date);
    elsif new.total is distinct from old.total
       or new.status is distinct from old.status
       or new.installed_at is distinct from old.installed_at
       or new.opening_paid is distinct from old.opening_paid then
      perform public.raise_if_closed((old.installed_at at time zone 'Africa/Cairo')::date);
    end if;
  end if;
  -- Closing a job inside a closed month (back-dating) is not possible: the stamp is now().
  return coalesce(new, old);
end $$;
drop trigger if exists guard_closed_period on public.orders;
create trigger guard_closed_period before update or delete on public.orders
  for each row execute function public.guard_closed_order();

-- An account's opening balance sits in its opening month.
create or replace function public.guard_closed_account()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.opening_balance is distinct from old.opening_balance or new.opening_date is distinct from old.opening_date then
    perform public.raise_if_closed(old.opening_date);
    perform public.raise_if_closed(new.opening_date);
  end if;
  return new;
end $$;
drop trigger if exists guard_closed_period on public.accounts;
create trigger guard_closed_period before update on public.accounts
  for each row execute function public.guard_closed_account();

revoke execute on function public.guard_closed_period() from public, anon, authenticated;
revoke execute on function public.guard_closed_purchase_item() from public, anon, authenticated;
revoke execute on function public.guard_closed_payroll() from public, anon, authenticated;
revoke execute on function public.guard_closed_order() from public, anon, authenticated;
revoke execute on function public.guard_closed_account() from public, anon, authenticated;
revoke execute on function public.raise_if_closed(date) from public, anon;
