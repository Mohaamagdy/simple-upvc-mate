-- Stock is valued at its weighted average cost (متوسط التكلفة المرجح).
-- Before this, each purchase overwrote the item's price, so the whole shelf
-- (and the next job's material cost) jumped to the last invoice's price.
--
--   new average = (on hand × average + bought × its cost) / (on hand + bought)
--
-- When nothing is on hand (zero or below), the new cost simply becomes the average.
-- Issuing to a job and stocktakes keep using the average, so they are unchanged.
-- Deleting a purchase and returning material to the shelf undo their part of it.

create or replace function public.add_purchase(
  p_supplier uuid, p_date date, p_total numeric, p_notes text, p_items jsonb,
  p_extra jsonb default '{}'::jsonb)
 returns uuid
 language plpgsql
 set search_path to 'public'
as $function$
declare
  pid uuid;
  it jsonb;
  v_sub numeric := 0;
  v_disc numeric := coalesce(nullif(p_extra->>'discount', '')::numeric, 0);
  v_vat numeric := coalesce(nullif(p_extra->>'vat', '')::numeric, 0);
  v_factor numeric := 1;
  v_qty numeric;
  v_cost numeric;
begin
  insert into public.purchases (supplier_id, date, total, notes, invoice_no, discount, vat)
  values (p_supplier, p_date, p_total, coalesce(p_notes, ''),
          btrim(coalesce(p_extra->>'invoice_no', '')), v_disc, v_vat)
  returning id into pid;

  select coalesce(sum((x->>'quantity')::numeric * (x->>'price')::numeric), 0)
    into v_sub from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x;
  if v_sub > 0 and (v_disc > 0 or v_vat > 0) then
    v_factor := (v_sub - v_disc + v_vat) / v_sub;
  end if;

  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    if nullif(it->>'order_id', '') is not null then
      insert into public.purchase_items (purchase_id, item_id, order_id, description, quantity, price)
      values (pid, null, (it->>'order_id')::uuid, coalesce(it->>'description', ''),
              (it->>'quantity')::numeric, (it->>'price')::numeric);
    elsif btrim(coalesce(it->>'job_note', '')) <> '' then
      insert into public.purchase_items (purchase_id, description, job_note, quantity, price)
      values (pid, coalesce(it->>'description', ''), btrim(it->>'job_note'),
              (it->>'quantity')::numeric, (it->>'price')::numeric);
    elsif btrim(coalesce(it->>'expense_category', '')) <> '' then
      insert into public.purchase_items (purchase_id, description, expense_category, quantity, price)
      values (pid, coalesce(it->>'description', ''), btrim(it->>'expense_category'),
              (it->>'quantity')::numeric, (it->>'price')::numeric);
    else
      insert into public.purchase_items (purchase_id, item_id, quantity, price)
      values (pid, (it->>'item_id')::uuid, (it->>'quantity')::numeric, (it->>'price')::numeric);

      -- What this line really cost per unit: after discount, with VAT.
      v_qty := (it->>'quantity')::numeric;
      v_cost := (it->>'price')::numeric * v_factor;
      update public.inventory_items
         set purchase_price = case
               when quantity <= 0 or quantity + v_qty <= 0 then round(v_cost, 2)
               else round((quantity * purchase_price + v_qty * v_cost) / (quantity + v_qty), 2)
             end,
             quantity = quantity + v_qty
       where id = (it->>'item_id')::uuid;
    end if;
  end loop;

  return pid;
end $function$;

-- Deleting a purchase takes its goods back out at what they cost on that
-- invoice, so the average goes back to what it was without them.
create or replace function public.delete_purchase(p_purchase uuid)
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
           ii.quantity as on_hand, ii.purchase_price as avg_cost, ii.name
      from public.purchase_items pi
      join public.inventory_items ii on ii.id = pi.item_id
     where pi.purchase_id = p_purchase
     group by pi.item_id, ii.quantity, ii.purchase_price, ii.name
  loop
    if r.on_hand < r.qty then
      raise exception 'PURCHASE_STOCK_USED: %', r.name;
    end if;
    v_left := r.on_hand - r.qty;
    update public.inventory_items
       set quantity = v_left,
           -- Nothing left, or the sum would go below zero: keep the average as it is.
           purchase_price = case
             when v_left > 0 and r.on_hand * r.avg_cost - r.cost >= 0
               then round((r.on_hand * r.avg_cost - r.cost) / v_left, 2)
             else purchase_price
           end
     where id = r.item_id;
  end loop;

  delete from public.purchases where id = p_purchase;
end $function$;

-- Material returned from a job comes back at the cost it left with.
create or replace function public.return_material(p_material uuid)
 returns void
 language plpgsql
 set search_path to 'public'
as $function$
declare
  m record;
begin
  delete from public.order_materials where id = p_material
  returning item_id, quantity, unit_cost into m;
  if not found then
    raise exception 'Material not found';
  end if;
  update public.inventory_items
     set purchase_price = case
           when quantity <= 0 then round(m.unit_cost, 2)
           else round((quantity * purchase_price + m.quantity * m.unit_cost) / (quantity + m.quantity), 2)
         end,
         quantity = quantity + m.quantity
   where id = m.item_id;
end $function$;
