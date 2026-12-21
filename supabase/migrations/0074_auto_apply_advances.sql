-- Advances apply themselves (0074).
-- 0072 let a customer pay before there is a job (and us pay a supplier before
-- his invoice), with a person applying the advance to a job by hand. Now the
-- database does it: whenever a customer has an advance with money left and a
-- quotation or job with money left, the advance is applied to it, oldest
-- advance first, approved jobs before open quotations, oldest first. Same for
-- a supplier's advance and his bills. What doesn't fit stays on the advance
-- and goes to the next job / bill when there is one.
--
-- An allocation lands on the later of the advance's day and the job's day;
-- if that month is closed it lands on today.
-- A job that is cancelled or rejected gives its applied advances back (except
-- in a closed month), and they move to the customer's next open job.
-- A job whose total drops below what was applied gives back the excess.

-- ---------- customers ----------
create or replace function public.apply_customer_advances(p_customer uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  adv record;
  ord record;
  v_left numeric;
  v_take numeric;
  v_day date;
begin
  if p_customer is null then return; end if;
  for adv in
    select p.id, p.date,
           p.amount - coalesce((select sum(a.amount) from public.payment_allocations a where a.payment_id = p.id), 0) as left_amount
      from public.payments p
     where p.customer_id = p_customer and p.order_id is null and p.status = 'confirmed'
     order by p.date, p.created_at, p.id
  loop
    v_left := adv.left_amount;
    continue when v_left <= 0.005;
    -- Re-read for every advance: the one before may have filled a job.
    for ord in
      select o.id, o.date,
             o.total - coalesce(o.opening_paid, 0)
               - coalesce((select sum(x.amount) from public.payments x where x.order_id = o.id and x.status = 'confirmed'), 0)
               - coalesce((select sum(a.amount) from public.payment_allocations a where a.order_id = o.id), 0) as rem
        from public.orders o
       where o.customer_id = p_customer and o.status not in ('cancelled', 'rejected')
       order by (o.status = 'quotation'), o.date, o.created_at, o.id
    loop
      exit when v_left <= 0.005;
      continue when ord.rem <= 0.005;
      v_take := round(least(v_left, ord.rem), 2);
      continue when v_take <= 0;
      v_day := greatest(adv.date, ord.date);
      if exists (select 1 from public.closed_months where month = to_char(v_day, 'YYYY-MM')) then
        v_day := current_date;
      end if;
      insert into public.payment_allocations (payment_id, order_id, amount, date)
        values (adv.id, ord.id, v_take, v_day);
      v_left := v_left - v_take;
    end loop;
  end loop;
end $function$;

-- Give back what was applied to one job: all of it (cancelled / rejected) or
-- only what is more than the job's total. Newest allocation first; a closed
-- month's allocation stays.
create or replace function public.release_order_allocations(p_order uuid, p_all boolean)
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
    select coalesce(sum(a.amount), 0)
             + coalesce((select sum(x.amount) from public.payments x where x.order_id = o.id and x.status = 'confirmed'), 0)
             + coalesce(o.opening_paid, 0) - o.total
      into v_over
      from public.orders o
      left join public.payment_allocations a on a.order_id = o.id
     where o.id = p_order
     group by o.id, o.opening_paid, o.total;
  end if;
  if coalesce(v_over, 0) <= 0.005 then return; end if;
  for al in
    select a.id, a.amount
      from public.payment_allocations a
     where a.order_id = p_order
       and not exists (select 1 from public.closed_months m where m.month = to_char(a.date, 'YYYY-MM'))
     order by a.date desc, a.created_at desc
  loop
    exit when v_over <= 0.005;
    if al.amount <= v_over + 0.005 then
      delete from public.payment_allocations where id = al.id;
      v_over := v_over - al.amount;
    else
      update public.payment_allocations set amount = round(al.amount - v_over, 2) where id = al.id;
      v_over := 0;
    end if;
  end loop;
end $function$;

create or replace function public.auto_apply_on_order()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if new.status in ('cancelled', 'rejected') then
    if tg_op = 'UPDATE' and old.status not in ('cancelled', 'rejected') then
      perform public.release_order_allocations(new.id, true);
    end if;
  elsif tg_op = 'UPDATE' and new.total < old.total then
    perform public.release_order_allocations(new.id, false);
  end if;
  perform public.apply_customer_advances(new.customer_id);
  return null;
end $function$;

drop trigger if exists auto_apply_advances on public.orders;
create trigger auto_apply_advances after insert or update of status, total, customer_id, opening_paid on public.orders
  for each row execute function public.auto_apply_on_order();

-- A new (or confirmed) advance goes to the customer's open job right away.
-- Money paid on a job itself comes first: if it leaves the job overpaid, the
-- advance gives back the excess. A deleted job payment leaves room again.
create or replace function public.auto_apply_on_payment()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_order uuid;
  v_customer uuid;
begin
  if tg_op = 'DELETE' then
    v_order := old.order_id;
    v_customer := old.customer_id;
  else
    v_order := new.order_id;
    v_customer := new.customer_id;
    if new.order_id is null and new.status <> 'confirmed' then return null; end if;
  end if;
  if v_order is not null then
    if tg_op <> 'DELETE' then
      perform public.release_order_allocations(v_order, false);
    end if;
    select customer_id into v_customer from public.orders where id = v_order;
  end if;
  perform public.apply_customer_advances(v_customer);
  return null;
end $function$;

drop trigger if exists auto_apply_advances on public.payments;
create trigger auto_apply_advances after insert or delete or update of amount, status, customer_id, order_id on public.payments
  for each row execute function public.auto_apply_on_payment();

-- A job or quotation can still be deleted when an advance was applied to it:
-- the advance goes back first.
create or replace function public.release_before_order_delete()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  perform public.release_order_allocations(old.id, true);
  return old;
end $function$;

drop trigger if exists release_advances on public.orders;
create trigger release_advances before delete on public.orders
  for each row execute function public.release_before_order_delete();

-- ... and moves on to the customer's next open job.
create or replace function public.auto_apply_after_order_delete()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  perform public.apply_customer_advances(old.customer_id);
  return null;
end $function$;

drop trigger if exists auto_apply_after_delete on public.orders;
create trigger auto_apply_after_delete after delete on public.orders
  for each row execute function public.auto_apply_after_order_delete();

-- A quotation with an advance applied to it can still be rejected: the advance
-- goes back to the customer (and on to his next open job). Money paid on the
-- quotation itself still blocks, as before.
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
  perform public.release_order_allocations(p_order, true);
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

-- ---------- suppliers ----------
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
     where p.supplier_id = p_supplier and p.purchase_id is null
     order by p.date, p.created_at, p.id
  loop
    v_left := adv.left_amount;
    continue when v_left <= 0.005;
    for bill in
      select b.id, b.date,
             b.total
               - coalesce((select sum(x.amount) from public.supplier_payments x where x.purchase_id = b.id), 0)
               - coalesce((select sum(a.amount) from public.supplier_payment_allocations a where a.purchase_id = b.id), 0) as rem
        from public.purchases b
       where b.supplier_id = p_supplier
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
             + coalesce((select sum(x.amount) from public.supplier_payments x where x.purchase_id = b.id), 0)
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
  if tg_op = 'UPDATE' and new.total < old.total then
    perform public.release_purchase_allocations(new.id, false);
  end if;
  perform public.apply_supplier_advances(new.supplier_id);
  return null;
end $function$;

drop trigger if exists auto_apply_advances on public.purchases;
create trigger auto_apply_advances after insert or update of total, supplier_id on public.purchases
  for each row execute function public.auto_apply_on_purchase();

create or replace function public.release_before_purchase_delete()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  perform public.release_purchase_allocations(old.id, true);
  return old;
end $function$;

drop trigger if exists release_advances on public.purchases;
create trigger release_advances before delete on public.purchases
  for each row execute function public.release_before_purchase_delete();

create or replace function public.auto_apply_after_purchase_delete()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  perform public.apply_supplier_advances(old.supplier_id);
  return null;
end $function$;

drop trigger if exists auto_apply_after_delete on public.purchases;
create trigger auto_apply_after_delete after delete on public.purchases
  for each row execute function public.auto_apply_after_purchase_delete();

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
create trigger auto_apply_advances after insert or delete or update of amount, supplier_id, purchase_id on public.supplier_payments
  for each row execute function public.auto_apply_on_supplier_payment();

-- Only the triggers call these.
revoke all on function public.apply_customer_advances(uuid) from public, anon, authenticated;
revoke all on function public.apply_supplier_advances(uuid) from public, anon, authenticated;
revoke all on function public.release_order_allocations(uuid, boolean) from public, anon, authenticated;
revoke all on function public.release_purchase_allocations(uuid, boolean) from public, anon, authenticated;

-- ---------- advances already waiting ----------
do $$
declare
  c uuid;
begin
  for c in select distinct customer_id from public.payments where order_id is null and customer_id is not null loop
    perform public.apply_customer_advances(c);
  end loop;
  for c in select distinct supplier_id from public.supplier_payments where purchase_id is null and supplier_id is not null loop
    perform public.apply_supplier_advances(c);
  end loop;
end $$;
