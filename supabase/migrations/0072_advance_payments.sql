-- Advance payments (0072).
-- A customer can pay before there is a job, and we can pay a supplier before
-- his invoice comes. Such a payment sits on the customer (or the supplier)
-- with no order (or invoice). Later all or part of it is applied to a job or
-- an invoice through an allocation row. The money moved once, on the day it
-- was paid, so the treasury reads the payment and never the allocation.
-- What a job (or an invoice) has been paid = its own payments + what was
-- applied to it from advances.

-- ---------- payments: an advance has a customer and no order ----------
alter table public.payments
  add column if not exists customer_id uuid references public.customers(id);
alter table public.payments alter column order_id drop not null;
alter table public.payments drop constraint if exists payments_order_or_customer;
alter table public.payments add constraint payments_order_or_customer
  check ((order_id is null) <> (customer_id is null));
-- Only partners and accountants record advances, and they are confirmed.
alter table public.payments drop constraint if exists payments_advance_confirmed;
alter table public.payments add constraint payments_advance_confirmed
  check (order_id is not null or status = 'confirmed');
create index if not exists payments_customer_idx on public.payments (customer_id) where customer_id is not null;

-- ---------- supplier payments: an advance has a supplier and no invoice ----------
alter table public.supplier_payments
  add column if not exists supplier_id uuid references public.suppliers(id);
alter table public.supplier_payments alter column purchase_id drop not null;
alter table public.supplier_payments drop constraint if exists supplier_payments_purchase_or_supplier;
alter table public.supplier_payments add constraint supplier_payments_purchase_or_supplier
  check ((purchase_id is null) <> (supplier_id is null));
create index if not exists supplier_payments_supplier_idx on public.supplier_payments (supplier_id) where supplier_id is not null;

-- ---------- allocations ----------
create table if not exists public.payment_allocations (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments(id),
  order_id uuid not null references public.orders(id),
  amount numeric not null check (amount > 0),
  date date not null default current_date,
  note text not null default '',
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references public.profiles(id) on delete set null
);
create index if not exists payment_allocations_payment_idx on public.payment_allocations (payment_id);
create index if not exists payment_allocations_order_idx on public.payment_allocations (order_id);

create table if not exists public.supplier_payment_allocations (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.supplier_payments(id),
  purchase_id uuid not null references public.purchases(id),
  amount numeric not null check (amount > 0),
  date date not null default current_date,
  note text not null default '',
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references public.profiles(id) on delete set null
);
create index if not exists supplier_payment_allocations_payment_idx on public.supplier_payment_allocations (payment_id);
create index if not exists supplier_payment_allocations_purchase_idx on public.supplier_payment_allocations (purchase_id);

-- An allocation must come from an advance of the same party, and never take
-- more than is left of it. The advance row is locked, so two people applying
-- the same advance at once can't overspend it.
create or replace function public.check_payment_allocation()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare
  pay public.payments%rowtype;
  order_customer uuid;
  used numeric;
begin
  select * into pay from public.payments where id = new.payment_id for update;
  if not found or pay.order_id is not null then
    raise exception 'NOT_AN_ADVANCE';
  end if;
  select customer_id into order_customer from public.orders where id = new.order_id;
  if order_customer is distinct from pay.customer_id then
    raise exception 'ADVANCE_OTHER_PARTY';
  end if;
  select coalesce(sum(amount), 0) into used
    from public.payment_allocations
   where payment_id = new.payment_id and id <> new.id;
  if used + new.amount > pay.amount + 0.005 then
    raise exception 'ADVANCE_NOT_ENOUGH';
  end if;
  return new;
end $function$;

create or replace function public.check_supplier_payment_allocation()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare
  pay public.supplier_payments%rowtype;
  bill_supplier uuid;
  used numeric;
begin
  select * into pay from public.supplier_payments where id = new.payment_id for update;
  if not found or pay.purchase_id is not null then
    raise exception 'NOT_AN_ADVANCE';
  end if;
  select supplier_id into bill_supplier from public.purchases where id = new.purchase_id;
  if bill_supplier is distinct from pay.supplier_id then
    raise exception 'ADVANCE_OTHER_PARTY';
  end if;
  select coalesce(sum(amount), 0) into used
    from public.supplier_payment_allocations
   where payment_id = new.payment_id and id <> new.id;
  if used + new.amount > pay.amount + 0.005 then
    raise exception 'ADVANCE_NOT_ENOUGH';
  end if;
  return new;
end $function$;

drop trigger if exists check_allocation on public.payment_allocations;
create trigger check_allocation before insert or update on public.payment_allocations
  for each row execute function public.check_payment_allocation();
drop trigger if exists check_allocation on public.supplier_payment_allocations;
create trigger check_allocation before insert or update on public.supplier_payment_allocations
  for each row execute function public.check_supplier_payment_allocation();

-- An advance that was already applied keeps its party and can't shrink below
-- what was applied from it.
create or replace function public.guard_applied_advance()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare
  used numeric;
begin
  if tg_table_name = 'payments' then
    select coalesce(sum(amount), 0) into used from public.payment_allocations where payment_id = old.id;
    if used > 0 and (new.order_id is not null or new.customer_id is distinct from old.customer_id
                     or new.amount < used - 0.005 or new.status <> 'confirmed') then
      raise exception 'ADVANCE_ALREADY_APPLIED';
    end if;
  else
    select coalesce(sum(amount), 0) into used from public.supplier_payment_allocations where payment_id = old.id;
    if used > 0 and (new.purchase_id is not null or new.supplier_id is distinct from old.supplier_id
                     or new.amount < used - 0.005) then
      raise exception 'ADVANCE_ALREADY_APPLIED';
    end if;
  end if;
  return new;
end $function$;

drop trigger if exists guard_applied_advance on public.payments;
create trigger guard_applied_advance before update on public.payments
  for each row execute function public.guard_applied_advance();
drop trigger if exists guard_applied_advance on public.supplier_payments;
create trigger guard_applied_advance before update on public.supplier_payments
  for each row execute function public.guard_applied_advance();

-- Audit and closed months, like every other money table.
drop trigger if exists audit on public.payment_allocations;
create trigger audit after insert or delete or update on public.payment_allocations
  for each row execute function public.write_audit();
drop trigger if exists guard_closed_period on public.payment_allocations;
create trigger guard_closed_period before insert or delete or update on public.payment_allocations
  for each row execute function public.guard_closed_period('date');
drop trigger if exists audit on public.supplier_payment_allocations;
create trigger audit after insert or delete or update on public.supplier_payment_allocations
  for each row execute function public.write_audit();
drop trigger if exists guard_closed_period on public.supplier_payment_allocations;
create trigger guard_closed_period before insert or delete or update on public.supplier_payment_allocations
  for each row execute function public.guard_closed_period('date');

-- ---------- who can do what ----------
alter table public.payment_allocations enable row level security;
alter table public.supplier_payment_allocations enable row level security;

drop policy if exists "read allocations" on public.payment_allocations;
create policy "read allocations" on public.payment_allocations for select to authenticated
  using (public.is_money_user() or (public.is_sales_user() and public.owns_order(order_id)));
drop policy if exists "write money users" on public.payment_allocations;
create policy "write money users" on public.payment_allocations for all to authenticated
  using (public.is_money_user()) with check (public.is_money_user());

drop policy if exists "money users" on public.supplier_payment_allocations;
create policy "money users" on public.supplier_payment_allocations for all to authenticated
  using (public.is_money_user()) with check (public.is_money_user());

revoke all on public.payment_allocations, public.supplier_payment_allocations from anon;
grant select, insert, update, delete on public.payment_allocations, public.supplier_payment_allocations to authenticated;

-- ---------- what already counted payments now counts allocations too ----------
-- A quotation that got an advance applied to it has been paid on.
create or replace function public.reject_quotation(p_order uuid, p_reason text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  r text := public.current_role_of_user();
  o public.orders%rowtype;
begin
  if r is null or r = 'technician' then raise exception 'Not authorised'; end if;
  if r = 'sales' and not public.owns_order(p_order) then raise exception 'Not authorised'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'REJECTION_REASON_REQUIRED'; end if;

  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  if o.status <> 'quotation' then raise exception 'ONLY_OPEN_QUOTATION'; end if;
  if exists (select 1 from public.payments where order_id = p_order and status in ('pending', 'confirmed'))
     or exists (select 1 from public.payment_allocations where order_id = p_order) then
    raise exception 'QUOTATION_HAS_PAYMENTS';
  end if;

  update public.orders set status = 'rejected', rejection_reason = trim(p_reason) where id = p_order;
  insert into public.order_status_history (order_id, status, changed_by) values (p_order, 'rejected', auth.uid());

  update public.customers c set stage = 'lost', lost_reason = trim(p_reason)
   where c.id = o.customer_id
     and c.stage not in ('won', 'lost')
     and not exists (select 1 from public.orders x
                      where x.customer_id = c.id and x.id <> p_order
                        and x.status not in ('rejected', 'cancelled'));
end $function$;

-- A fixed asset's bill counts what was applied to it from an advance as paid.
create or replace function public.sync_asset_bill()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_paid numeric;
  v_note text;
begin
  if tg_op <> 'INSERT' and old.purchase_id is not null then
    select coalesce(sum(amount), 0) into v_paid from public.supplier_payments where purchase_id = old.purchase_id;
    v_paid := v_paid + (select coalesce(sum(amount), 0) from public.supplier_payment_allocations where purchase_id = old.purchase_id);
  end if;

  if tg_op = 'DELETE' then
    if coalesce(v_paid, 0) > 0 then
      raise exception 'ASSET_BILL_PAID';
    end if;
    return old;
  end if;

  if new.funding <> 'supplier' then
    if tg_op = 'UPDATE' and old.purchase_id is not null then
      if v_paid > 0 then
        raise exception 'ASSET_BILL_PAID';
      end if;
      new.purchase_id := null;
    end if;
    new.supplier_id := null;
    return new;
  end if;

  v_note := 'أصل ثابت: ' || new.name;
  perform set_config('app.asset_bill', '1', true);
  if new.purchase_id is null then
    insert into public.purchases (supplier_id, date, total, notes)
      values (new.supplier_id, new.purchase_date, new.cost, v_note)
      returning id into new.purchase_id;
  else
    if coalesce(v_paid, 0) > 0 and (new.supplier_id is distinct from old.supplier_id or new.cost < v_paid) then
      raise exception 'ASSET_BILL_PAID';
    end if;
    update public.purchases
       set supplier_id = new.supplier_id, date = new.purchase_date, total = new.cost, notes = v_note
     where id = new.purchase_id
       and (supplier_id, date, total, notes) is distinct from (new.supplier_id, new.purchase_date, new.cost, v_note);
  end if;
  perform set_config('app.asset_bill', '', true);
  return new;
end $function$;

-- A bill's supplier can't change once an advance of the old supplier was applied to it.
create or replace function public.guard_bill_supplier()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  if new.supplier_id is distinct from old.supplier_id
     and exists (select 1 from public.supplier_payment_allocations where purchase_id = old.id) then
    raise exception 'ADVANCE_ALREADY_APPLIED';
  end if;
  return new;
end $function$;
drop trigger if exists guard_bill_supplier on public.purchases;
create trigger guard_bill_supplier before update of supplier_id on public.purchases
  for each row execute function public.guard_bill_supplier();

-- Same for an order's customer.
create or replace function public.guard_order_customer()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  if new.customer_id is distinct from old.customer_id
     and exists (select 1 from public.payment_allocations where order_id = old.id) then
    raise exception 'ADVANCE_ALREADY_APPLIED';
  end if;
  return new;
end $function$;
drop trigger if exists guard_order_customer on public.orders;
create trigger guard_order_customer before update of customer_id on public.orders
  for each row execute function public.guard_order_customer();
