-- Two stages for supplier invoices, supplier payments and customer collections (0075).
--
-- 1. Recorded (pending): saved as typed. It counts nowhere: no stock, no
--    average price, no account, no customer / supplier balance, no advance
--    applied, no receipt / voucher number. It can be changed or deleted.
-- 2. Approved by a partner or an accountant: only then does it post. A
--    partner can take an approval back while the month is open: everything it
--    posted is reversed and it is pending again.
--
-- The app asks for pending explicitly (add_purchase: p_extra.pending; the
-- payment rows: status = 'pending'). Without it things post at once as before,
-- so an app not yet published keeps working, and so do the bills a fixed asset
-- makes (0052). Every row already there is approved.

-- ---------- columns ----------
alter table public.purchases
  add column if not exists status text not null default 'approved',
  add column if not exists approved_by uuid references public.profiles (id),
  add column if not exists approved_at timestamptz;
alter table public.purchases drop constraint if exists purchases_status_check;
alter table public.purchases add constraint purchases_status_check check (status in ('pending', 'approved'));
create index if not exists purchases_pending_idx on public.purchases (status) where status = 'pending';

alter table public.supplier_payments
  add column if not exists status text not null default 'confirmed',
  add column if not exists approved_by uuid references public.profiles (id),
  add column if not exists approved_at timestamptz;
alter table public.supplier_payments drop constraint if exists supplier_payments_status_check;
alter table public.supplier_payments add constraint supplier_payments_status_check check (status in ('pending', 'confirmed'));
create index if not exists supplier_payments_pending_idx on public.supplier_payments (status) where status = 'pending';

-- ---------- stock: posting and taking back one bill ----------
-- What add_purchase did for the stock and the per-job prices (0047, 0064, 0071), on its own.
create or replace function public.post_purchase_stock(p_purchase uuid)
 returns void
 language plpgsql
 set search_path to 'public'
as $function$
declare
  it record;
  v_sub numeric;
  v_disc numeric;
  v_vat numeric;
  v_factor numeric := 1;
  v_cost numeric;
begin
  select discount, vat into v_disc, v_vat from public.purchases where id = p_purchase;
  select coalesce(sum(quantity * price), 0) into v_sub from public.purchase_items where purchase_id = p_purchase;
  if v_sub > 0 and (coalesce(v_disc, 0) > 0 or coalesce(v_vat, 0) > 0) then
    v_factor := (v_sub - coalesce(v_disc, 0) + coalesce(v_vat, 0)) / v_sub;
  end if;

  for it in select * from public.purchase_items where purchase_id = p_purchase order by id loop
    if it.order_id is not null then
      if it.ref_item_id is not null then
        update public.inventory_items
           set purchase_price = round(it.price * v_factor, 2)
         where id = it.ref_item_id and per_job;
      end if;
    elsif it.item_id is not null then
      v_cost := it.price * v_factor;
      update public.inventory_items
         set purchase_price = case
               when not counted or quantity <= 0 or quantity + it.quantity <= 0 then round(v_cost, 2)
               else round((quantity * purchase_price + it.quantity * v_cost) / (quantity + it.quantity), 2)
             end,
             quantity = quantity + it.quantity
       where id = it.item_id;
    end if;
  end loop;
end $function$;

-- What delete_purchase did to the stock (0071), on its own.
create or replace function public.unpost_purchase_stock(p_purchase uuid)
 returns void
 language plpgsql
 set search_path to 'public'
as $function$
declare
  r record;
  v_sub numeric;
  v_factor numeric := 1;
  v_left numeric;
begin
  perform 1 from public.inventory_items
   where id in (select item_id from public.purchase_items where purchase_id = p_purchase)
   order by id
   for update;

  select coalesce(sum(pi.quantity * pi.price), 0) into v_sub
    from public.purchase_items pi where pi.purchase_id = p_purchase;
  select case when v_sub > 0 and (p.discount > 0 or p.vat > 0)
              then (v_sub - p.discount + p.vat) / v_sub else 1 end
    into v_factor
    from public.purchases p where p.id = p_purchase;
  v_factor := coalesce(v_factor, 1);

  for r in
    select pi.item_id, sum(pi.quantity) as qty, sum(pi.quantity * pi.price) * v_factor as cost,
           ii.quantity as on_hand, ii.purchase_price as avg_cost, ii.name, ii.counted
      from public.purchase_items pi
      join public.inventory_items ii on ii.id = pi.item_id
     where pi.purchase_id = p_purchase
     group by pi.item_id, ii.quantity, ii.purchase_price, ii.name, ii.counted
  loop
    if r.counted and r.on_hand < r.qty then
      raise exception 'PURCHASE_STOCK_USED: %', r.name;
    end if;
    v_left := r.on_hand - r.qty;
    update public.inventory_items
       set quantity = v_left,
           purchase_price = case
             when r.counted and v_left > 0 and r.on_hand * r.avg_cost - r.cost >= 0
               then round((r.on_hand * r.avg_cost - r.cost) / v_left, 2)
             else purchase_price
           end
     where id = r.item_id;
  end loop;
end $function$;
revoke all on function public.post_purchase_stock(uuid) from public, anon, authenticated;
revoke all on function public.unpost_purchase_stock(uuid) from public, anon, authenticated;

-- The lines of a bill, as add_purchase wrote them; no stock is touched here.
create or replace function public.insert_purchase_lines(p_purchase uuid, p_items jsonb)
 returns void
 language plpgsql
 set search_path to 'public'
as $function$
declare
  it jsonb;
  v_ref uuid;
begin
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    if nullif(it->>'order_id', '') is not null then
      v_ref := nullif(it->>'ref_item_id', '')::uuid;
      if v_ref is not null and not exists (select 1 from public.inventory_items where id = v_ref and per_job) then
        v_ref := null;
      end if;
      insert into public.purchase_items (purchase_id, item_id, order_id, description, quantity, price, ref_item_id)
      values (p_purchase, null, (it->>'order_id')::uuid, coalesce(it->>'description', ''),
              (it->>'quantity')::numeric, (it->>'price')::numeric, v_ref);
    elsif btrim(coalesce(it->>'job_note', '')) <> '' then
      insert into public.purchase_items (purchase_id, description, job_note, quantity, price)
      values (p_purchase, coalesce(it->>'description', ''), btrim(it->>'job_note'),
              (it->>'quantity')::numeric, (it->>'price')::numeric);
    elsif btrim(coalesce(it->>'expense_category', '')) <> '' then
      insert into public.purchase_items (purchase_id, description, expense_category, quantity, price)
      values (p_purchase, coalesce(it->>'description', ''), btrim(it->>'expense_category'),
              (it->>'quantity')::numeric, (it->>'price')::numeric);
    else
      if exists (select 1 from public.inventory_items where id = (it->>'item_id')::uuid and per_job) then
        raise exception 'PER_JOB_ITEM_NOT_STOCK';
      end if;
      insert into public.purchase_items (purchase_id, item_id, quantity, price)
      values (p_purchase, (it->>'item_id')::uuid, (it->>'quantity')::numeric, (it->>'price')::numeric);
    end if;
  end loop;
end $function$;
revoke all on function public.insert_purchase_lines(uuid, jsonb) from public, anon, authenticated;

-- ---------- bills ----------
create or replace function public.add_purchase(p_supplier uuid, p_date date, p_total numeric, p_notes text, p_items jsonb, p_extra jsonb default '{}'::jsonb)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  pid uuid;
  v_pending boolean := coalesce((p_extra->>'pending')::boolean, false);
begin
  if not public.is_money_user() then raise exception 'Not authorised'; end if;
  insert into public.purchases (supplier_id, date, total, notes, invoice_no, discount, vat, status, approved_by, approved_at)
  values (p_supplier, p_date, p_total, coalesce(p_notes, ''),
          btrim(coalesce(p_extra->>'invoice_no', '')),
          coalesce(nullif(p_extra->>'discount', '')::numeric, 0),
          coalesce(nullif(p_extra->>'vat', '')::numeric, 0),
          case when v_pending then 'pending' else 'approved' end,
          case when v_pending then null else auth.uid() end,
          case when v_pending then null else now() end)
  returning id into pid;

  perform public.insert_purchase_lines(pid, p_items);
  if not v_pending then
    perform public.post_purchase_stock(pid);
  end if;
  return pid;
end $function$;

-- A pending bill is changed by writing it again: header and lines. Nothing had posted.
create or replace function public.update_pending_purchase(p_purchase uuid, p_supplier uuid, p_date date, p_total numeric, p_notes text, p_items jsonb, p_extra jsonb default '{}'::jsonb)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  cur text;
begin
  if not public.is_money_user() then raise exception 'Not authorised'; end if;
  select status into cur from public.purchases where id = p_purchase for update;
  if cur is null then raise exception 'Purchase not found'; end if;
  if cur <> 'pending' then raise exception 'BILL_ALREADY_APPROVED'; end if;

  delete from public.purchase_items where purchase_id = p_purchase;
  update public.purchases
     set supplier_id = p_supplier, date = p_date, total = p_total, notes = coalesce(p_notes, ''),
         invoice_no = btrim(coalesce(p_extra->>'invoice_no', '')),
         discount = coalesce(nullif(p_extra->>'discount', '')::numeric, 0),
         vat = coalesce(nullif(p_extra->>'vat', '')::numeric, 0)
   where id = p_purchase;
  perform public.insert_purchase_lines(p_purchase, p_items);
end $function$;

create or replace function public.approve_purchase(p_purchase uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  cur text;
begin
  if not public.is_money_user() then raise exception 'Not authorised'; end if;
  select status into cur from public.purchases where id = p_purchase for update;
  if cur is null then raise exception 'Purchase not found'; end if;
  if cur <> 'pending' then raise exception 'BILL_ALREADY_APPROVED'; end if;
  perform public.post_purchase_stock(p_purchase);
  -- The status change runs the advance trigger: the supplier's advances apply now.
  update public.purchases set status = 'approved', approved_by = auth.uid(), approved_at = now() where id = p_purchase;
end $function$;

-- Partners only: the bill goes back to pending, its stock and applied advances come back.
create or replace function public.unapprove_purchase(p_purchase uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  cur text;
begin
  if public.current_role_of_user() is distinct from 'partner' then raise exception 'Not authorised'; end if;
  select status into cur from public.purchases where id = p_purchase for update;
  if cur is null then raise exception 'Purchase not found'; end if;
  if cur <> 'approved' then raise exception 'BILL_NOT_APPROVED'; end if;
  if exists (select 1 from public.fixed_assets where purchase_id = p_purchase) then
    raise exception 'ASSET_BILL_LINKED';
  end if;
  if exists (select 1 from public.supplier_payments where purchase_id = p_purchase and status = 'confirmed') then
    raise exception 'BILL_HAS_PAYMENTS';
  end if;
  perform public.release_purchase_allocations(p_purchase, true);
  if exists (select 1 from public.supplier_payment_allocations where purchase_id = p_purchase) then
    raise exception 'BILL_ADVANCE_IN_CLOSED_MONTH';
  end if;
  perform public.unpost_purchase_stock(p_purchase);
  update public.purchases set status = 'pending', approved_by = null, approved_at = null where id = p_purchase;
end $function$;

-- A pending bill never posted: deleting it touches no stock.
create or replace function public.delete_purchase(p_purchase uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  cur text;
begin
  select status into cur from public.purchases where id = p_purchase for update;
  if cur is null then raise exception 'Purchase not found'; end if;
  -- As before, only a partner deletes a bill that posted; a pending one, any money user.
  if cur = 'pending' then
    if not public.is_money_user() then raise exception 'Not authorised'; end if;
  else
    if public.current_role_of_user() is distinct from 'partner' then raise exception 'Not authorised'; end if;
    perform public.unpost_purchase_stock(p_purchase);
  end if;
  delete from public.purchases where id = p_purchase;
end $function$;

-- ---------- supplier payments ----------
-- A voucher number when the payment is approved (the parts of one payment share it).
create or replace function public.assign_supplier_voucher()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status = 'pending' then
    return new;
  end if;
  if new.voucher_no is null and new.batch_id is not null then
    select voucher_no into new.voucher_no
      from public.supplier_payments
     where batch_id = new.batch_id and voucher_no is not null
     limit 1;
  end if;
  if new.voucher_no is null then
    new.voucher_no := nextval('public.supplier_voucher_seq');
  end if;
  return new;
end $$;
revoke execute on function public.assign_supplier_voucher() from public, anon, authenticated;
drop trigger if exists supplier_voucher on public.supplier_payments;
create trigger supplier_voucher before insert or update of status on public.supplier_payments
  for each row execute function public.assign_supplier_voucher();

-- Money that counts sits on an approved bill.
create or replace function public.guard_supplier_payment_bill()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status = 'confirmed' and new.purchase_id is not null
     and exists (select 1 from public.purchases where id = new.purchase_id and status = 'pending') then
    raise exception 'BILL_NOT_APPROVED';
  end if;
  return new;
end $$;
revoke execute on function public.guard_supplier_payment_bill() from public, anon, authenticated;
drop trigger if exists guard_supplier_payment_bill on public.supplier_payments;
create trigger guard_supplier_payment_bill before insert or update of status, purchase_id on public.supplier_payments
  for each row execute function public.guard_supplier_payment_bill();

-- Approve one payment and the other parts of the same payment (one voucher).
create or replace function public.approve_supplier_payment(p_payment uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_batch uuid;
  cur text;
begin
  if not public.is_money_user() then raise exception 'Not authorised'; end if;
  select batch_id, status into v_batch, cur from public.supplier_payments where id = p_payment for update;
  if cur is null then raise exception 'Payment not found'; end if;
  if cur <> 'pending' then raise exception 'PAYMENT_ALREADY_APPROVED'; end if;
  update public.supplier_payments
     set status = 'confirmed', approved_by = auth.uid(), approved_at = now()
   where status = 'pending' and (id = p_payment or (v_batch is not null and batch_id = v_batch));
end $function$;

-- Partners only: back to pending; an advance gives back what was applied from it.
create or replace function public.unapprove_supplier_payment(p_payment uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_batch uuid;
  cur text;
  v_supplier uuid;
begin
  if public.current_role_of_user() is distinct from 'partner' then raise exception 'Not authorised'; end if;
  select batch_id, status, coalesce(supplier_id, (select supplier_id from public.purchases b where b.id = purchase_id))
    into v_batch, cur, v_supplier
    from public.supplier_payments where id = p_payment for update;
  if cur is null then raise exception 'Payment not found'; end if;
  if cur <> 'confirmed' then raise exception 'PAYMENT_NOT_APPROVED'; end if;
  delete from public.supplier_payment_allocations
   where payment_id in (select id from public.supplier_payments
                         where id = p_payment or (v_batch is not null and batch_id = v_batch));
  update public.supplier_payments
     set status = 'pending', approved_by = null, approved_at = null
   where status = 'confirmed' and (id = p_payment or (v_batch is not null and batch_id = v_batch));
  perform public.apply_supplier_advances(v_supplier);
end $function$;

-- ---------- customer payments ----------
-- An advance may now wait for approval too (0072 allowed confirmed only); it is
-- deleted, never rejected.
alter table public.payments drop constraint if exists payments_advance_confirmed;
alter table public.payments add constraint payments_advance_confirmed
  check (order_id is not null or status in ('pending', 'confirmed'));

-- Partners only: a confirmed collection goes back to pending (it keeps its receipt number).
create or replace function public.unapprove_payment(p_payment uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  pay public.payments%rowtype;
  v_customer uuid;
begin
  if public.current_role_of_user() is distinct from 'partner' then raise exception 'Not authorised'; end if;
  select * into pay from public.payments where id = p_payment for update;
  if not found then raise exception 'Payment not found'; end if;
  if pay.status <> 'confirmed' then raise exception 'PAYMENT_NOT_APPROVED'; end if;
  delete from public.payment_allocations where payment_id = p_payment;
  update public.payments set status = 'pending', reviewed_by = null, reviewed_at = null where id = p_payment;
  v_customer := coalesce(pay.customer_id, (select customer_id from public.orders where id = pay.order_id));
  perform public.apply_customer_advances(v_customer);
end $function$;
revoke execute on function public.unapprove_payment(uuid) from public, anon;
grant execute on function public.unapprove_payment(uuid) to authenticated;

-- An engineer's / office's payment for several customers waits for approval too.
drop function if exists public.add_referrer_payment(uuid, date, uuid, text, jsonb);
create or replace function public.add_referrer_payment(
  p_referrer uuid,
  p_date date,
  p_account uuid,
  p_note text,
  p_splits jsonb,
  p_pending boolean default false
) returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  sp jsonb;
  n integer := 0;
  ord record;
begin
  if not public.is_money_user() then
    raise exception 'Only partners and accountants record an office payment';
  end if;
  if not exists (select 1 from public.referrers where id = p_referrer) then
    raise exception 'Referrer not found';
  end if;
  if p_splits is null or jsonb_typeof(p_splits) <> 'array' or jsonb_array_length(p_splits) = 0 then
    raise exception 'Nothing to pay';
  end if;
  for sp in select * from jsonb_array_elements(p_splits) loop
    if coalesce((sp->>'amount')::numeric, 0) <= 0 then
      continue;
    end if;
    select o.id, c.referrer_id into ord
      from public.orders o join public.customers c on c.id = o.customer_id
     where o.id = (sp->>'order_id')::uuid;
    if not found then
      raise exception 'Order not found';
    end if;
    if ord.referrer_id is distinct from p_referrer then
      raise exception 'REFERRER_NOT_CUSTOMER';
    end if;
    insert into public.payments (order_id, amount, date, note, account_id, paid_by_referrer, status)
    values (ord.id, (sp->>'amount')::numeric, p_date, coalesce(p_note, ''), p_account, p_referrer,
            case when p_pending then 'pending' else 'confirmed' end);
    n := n + 1;
  end loop;
  if n = 0 then
    raise exception 'Nothing to pay';
  end if;
  return n;
end $$;
revoke execute on function public.add_referrer_payment(uuid, date, uuid, text, jsonb, boolean) from public, anon;
grant execute on function public.add_referrer_payment(uuid, date, uuid, text, jsonb, boolean) to authenticated;

-- An allocation needs a confirmed advance and, for a supplier, an approved bill.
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
  if pay.status <> 'confirmed' then
    raise exception 'ADVANCE_NOT_APPROVED';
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
  bill public.purchases%rowtype;
  used numeric;
begin
  select * into pay from public.supplier_payments where id = new.payment_id for update;
  if not found or pay.purchase_id is not null then
    raise exception 'NOT_AN_ADVANCE';
  end if;
  if pay.status <> 'confirmed' then
    raise exception 'ADVANCE_NOT_APPROVED';
  end if;
  select * into bill from public.purchases where id = new.purchase_id;
  if bill.supplier_id is distinct from pay.supplier_id then
    raise exception 'ADVANCE_OTHER_PARTY';
  end if;
  if bill.status <> 'approved' then
    raise exception 'BILL_NOT_APPROVED';
  end if;
  select coalesce(sum(amount), 0) into used
    from public.supplier_payment_allocations
   where payment_id = new.payment_id and id <> new.id;
  if used + new.amount > pay.amount + 0.005 then
    raise exception 'ADVANCE_NOT_ENOUGH';
  end if;
  return new;
end $function$;

-- ---------- 0074, counting only what is approved ----------
create or replace function public.apply_supplier_advances(p_supplier uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  adv record;
  bill record;
  v_left numeric;
  v_take numeric;
  v_day date;
begin
  if p_supplier is null then return; end if;
  for adv in
    select p.id, p.date,
           p.amount - coalesce((select sum(a.amount) from public.supplier_payment_allocations a where a.payment_id = p.id), 0) as left_amount
      from public.supplier_payments p
     where p.supplier_id = p_supplier and p.purchase_id is null and p.status = 'confirmed'
     order by p.date, p.created_at, p.id
  loop
    v_left := adv.left_amount;
    continue when v_left <= 0.005;
    for bill in
      select b.id, b.date,
             b.total
               - coalesce((select sum(x.amount) from public.supplier_payments x where x.purchase_id = b.id and x.status = 'confirmed'), 0)
               - coalesce((select sum(a.amount) from public.supplier_payment_allocations a where a.purchase_id = b.id), 0) as rem
        from public.purchases b
       where b.supplier_id = p_supplier and b.status = 'approved'
       order by b.date, b.created_at, b.id
    loop
      exit when v_left <= 0.005;
      continue when bill.rem <= 0.005;
      v_take := round(least(v_left, bill.rem), 2);
      continue when v_take <= 0;
      v_day := greatest(adv.date, bill.date);
      if exists (select 1 from public.closed_months where month = to_char(v_day, 'YYYY-MM')) then
        v_day := current_date;
      end if;
      insert into public.supplier_payment_allocations (payment_id, purchase_id, amount, date)
        values (adv.id, bill.id, v_take, v_day);
      v_left := v_left - v_take;
    end loop;
  end loop;
end $function$;

create or replace function public.release_purchase_allocations(p_purchase uuid, p_all boolean)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_over numeric;
  al record;
begin
  if p_all then
    v_over := 1e15;
  else
    select coalesce((select sum(a.amount) from public.supplier_payment_allocations a where a.purchase_id = b.id), 0)
             + coalesce((select sum(x.amount) from public.supplier_payments x where x.purchase_id = b.id and x.status = 'confirmed'), 0)
             - b.total
      into v_over
      from public.purchases b
     where b.id = p_purchase;
  end if;
  if coalesce(v_over, 0) <= 0.005 then return; end if;
  for al in
    select a.id, a.amount
      from public.supplier_payment_allocations a
     where a.purchase_id = p_purchase
       and not exists (select 1 from public.closed_months m where m.month = to_char(a.date, 'YYYY-MM'))
     order by a.date desc, a.created_at desc
  loop
    exit when v_over <= 0.005;
    if al.amount <= v_over + 0.005 then
      delete from public.supplier_payment_allocations where id = al.id;
      v_over := v_over - al.amount;
    else
      update public.supplier_payment_allocations set amount = round(al.amount - v_over, 2) where id = al.id;
      v_over := 0;
    end if;
  end loop;
end $function$;

create or replace function public.auto_apply_on_purchase()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if new.status <> 'approved' then
    return null;
  end if;
  if tg_op = 'UPDATE' and new.total < old.total then
    perform public.release_purchase_allocations(new.id, false);
  end if;
  perform public.apply_supplier_advances(new.supplier_id);
  return null;
end $function$;

drop trigger if exists auto_apply_advances on public.purchases;
create trigger auto_apply_advances after insert or update of total, supplier_id, status on public.purchases
  for each row execute function public.auto_apply_on_purchase();

create or replace function public.auto_apply_on_supplier_payment()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_bill uuid;
  v_supplier uuid;
begin
  if tg_op = 'DELETE' then
    v_bill := old.purchase_id;
    v_supplier := old.supplier_id;
  else
    v_bill := new.purchase_id;
    v_supplier := new.supplier_id;
    if new.purchase_id is null and new.status <> 'confirmed' then return null; end if;
  end if;
  if v_bill is not null then
    if tg_op <> 'DELETE' then
      perform public.release_purchase_allocations(v_bill, false);
    end if;
    select supplier_id into v_supplier from public.purchases where id = v_bill;
  end if;
  perform public.apply_supplier_advances(v_supplier);
  return null;
end $function$;

drop trigger if exists auto_apply_advances on public.supplier_payments;
create trigger auto_apply_advances after insert or delete or update of amount, supplier_id, purchase_id, status on public.supplier_payments
  for each row execute function public.auto_apply_on_supplier_payment();

revoke all on function public.apply_supplier_advances(uuid) from public, anon, authenticated;
revoke all on function public.release_purchase_allocations(uuid, boolean) from public, anon, authenticated;

grant execute on function public.add_purchase(uuid, date, numeric, text, jsonb, jsonb) to authenticated;
grant execute on function public.update_pending_purchase(uuid, uuid, date, numeric, text, jsonb, jsonb) to authenticated;
grant execute on function public.approve_purchase(uuid) to authenticated;
grant execute on function public.unapprove_purchase(uuid) to authenticated;
grant execute on function public.delete_purchase(uuid) to authenticated;
grant execute on function public.approve_supplier_payment(uuid) to authenticated;
grant execute on function public.unapprove_supplier_payment(uuid) to authenticated;
revoke execute on function public.update_pending_purchase(uuid, uuid, date, numeric, text, jsonb, jsonb) from anon;
revoke execute on function public.approve_purchase(uuid) from anon;
revoke execute on function public.unapprove_purchase(uuid) from anon;
revoke execute on function public.approve_supplier_payment(uuid) from anon;
revoke execute on function public.unapprove_supplier_payment(uuid) from anon;

-- A pending payment is deleted by any money user (an approved one: partners, as before).
drop policy if exists "delete pending money users" on public.payments;
create policy "delete pending money users" on public.payments for delete to authenticated
  using (public.is_money_user() and status = 'pending');
drop policy if exists "delete pending money users" on public.supplier_payments;
create policy "delete pending money users" on public.supplier_payments for delete to authenticated
  using (public.is_money_user() and status = 'pending');
