-- Uncounted stock (0071).
-- The warehouse was never counted, so a job's materials can be issued from
-- its materials file after production without a balance to take them from.
-- Every item starts "not counted": it can be issued below zero, its balance is
-- purchases minus issues, and it is priced at its last purchase price (an
-- average over a balance nobody counted means nothing). A stocktake line sets
-- the real quantity and marks the item counted; from then on the balance is
-- checked on every issue and the price is the weighted average, as before.

alter table public.inventory_items
  add column if not exists counted boolean not null default false;

-- The first count of an item is its opening stock, not a gain or a loss.
alter table public.stocktake_lines
  add column if not exists first_count boolean not null default false;

-- ---------- issue: the balance is checked only on counted items ----------
create or replace function public.issue_material(p_order uuid, p_item uuid, p_quantity numeric, p_unit_cost numeric default null::numeric, p_date date default current_date, p_note text default ''::text)
 returns uuid
 language plpgsql
 set search_path to 'public'
as $function$
declare
  on_hand numeric;
  price numeric;
  is_counted boolean;
  mid uuid;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Quantity must be positive';
  end if;

  select quantity, purchase_price, counted into on_hand, price, is_counted
    from public.inventory_items where id = p_item for update;
  if not found then
    raise exception 'Item not found';
  end if;
  if is_counted and on_hand < p_quantity then
    raise exception 'NOT_ENOUGH_STOCK';
  end if;

  insert into public.order_materials (order_id, item_id, quantity, unit_cost, date, note, issued_by)
  values (p_order, p_item, p_quantity, coalesce(p_unit_cost, price), coalesce(p_date, current_date),
          coalesce(p_note, ''), auth.uid())
  returning id into mid;

  update public.inventory_items set quantity = quantity - p_quantity where id = p_item;
  return mid;
end $function$;

-- ---------- a job's materials file, issued in one go ----------
-- p_lines: [{item_id, quantity, unit_cost?}]. All or nothing. A price typed
-- for an item that has none becomes its price.
create or replace function public.issue_material_list(p_order uuid, p_date date, p_note text, p_lines jsonb)
 returns integer
 language plpgsql
 set search_path to 'public'
as $function$
declare
  l jsonb;
  v_item uuid;
  v_qty numeric;
  v_cost numeric;
  n integer := 0;
begin
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' then
    raise exception 'bad lines';
  end if;
  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    v_item := nullif(l->>'item_id', '')::uuid;
    v_qty := nullif(l->>'quantity', '')::numeric;
    v_cost := nullif(l->>'unit_cost', '')::numeric;
    if v_item is null or v_qty is null or v_qty <= 0 then
      continue;
    end if;
    if v_cost is not null and v_cost > 0 then
      update public.inventory_items set purchase_price = round(v_cost, 2)
       where id = v_item and purchase_price <= 0;
    end if;
    perform public.issue_material(p_order, v_item, v_qty, v_cost, p_date, p_note);
    n := n + 1;
  end loop;
  return n;
end $function$;

revoke all on function public.issue_material_list(uuid, date, text, jsonb) from public, anon;
grant execute on function public.issue_material_list(uuid, date, text, jsonb) to authenticated;

-- ---------- purchases: an uncounted item takes the invoice's price ----------
create or replace function public.add_purchase(p_supplier uuid, p_date date, p_total numeric, p_notes text, p_items jsonb, p_extra jsonb default '{}'::jsonb)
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
  v_ref uuid;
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
      v_ref := nullif(it->>'ref_item_id', '')::uuid;
      if v_ref is not null and not exists (select 1 from public.inventory_items where id = v_ref and per_job) then
        v_ref := null;
      end if;
      insert into public.purchase_items (purchase_id, item_id, order_id, description, quantity, price, ref_item_id)
      values (pid, null, (it->>'order_id')::uuid, coalesce(it->>'description', ''),
              (it->>'quantity')::numeric, (it->>'price')::numeric, v_ref);
      if v_ref is not null then
        update public.inventory_items
           set purchase_price = round((it->>'price')::numeric * v_factor, 2)
         where id = v_ref;
      end if;
    elsif btrim(coalesce(it->>'job_note', '')) <> '' then
      insert into public.purchase_items (purchase_id, description, job_note, quantity, price)
      values (pid, coalesce(it->>'description', ''), btrim(it->>'job_note'),
              (it->>'quantity')::numeric, (it->>'price')::numeric);
    elsif btrim(coalesce(it->>'expense_category', '')) <> '' then
      insert into public.purchase_items (purchase_id, description, expense_category, quantity, price)
      values (pid, coalesce(it->>'description', ''), btrim(it->>'expense_category'),
              (it->>'quantity')::numeric, (it->>'price')::numeric);
    else
      if exists (select 1 from public.inventory_items where id = (it->>'item_id')::uuid and per_job) then
        raise exception 'PER_JOB_ITEM_NOT_STOCK';
      end if;
      insert into public.purchase_items (purchase_id, item_id, quantity, price)
      values (pid, (it->>'item_id')::uuid, (it->>'quantity')::numeric, (it->>'price')::numeric);

      v_qty := (it->>'quantity')::numeric;
      v_cost := (it->>'price')::numeric * v_factor;
      update public.inventory_items
         set purchase_price = case
               when not counted or quantity <= 0 or quantity + v_qty <= 0 then round(v_cost, 2)
               else round((quantity * purchase_price + v_qty * v_cost) / (quantity + v_qty), 2)
             end,
             quantity = quantity + v_qty
       where id = (it->>'item_id')::uuid;
    end if;
  end loop;

  return pid;
end $function$;

-- ---------- deleting a purchase: the "already used" check on counted items only ----------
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

  delete from public.purchases where id = p_purchase;
end $function$;

-- ---------- a stocktake line counts the item ----------
create or replace function public.apply_stocktake(p_date date, p_note text, p_lines jsonb)
 returns uuid
 language plpgsql
 set search_path to 'public'
as $function$
declare
  sid uuid;
  l jsonb;
  cur record;
begin
  insert into public.stocktakes (date, note, counted_by)
  values (p_date, coalesce(p_note, ''), auth.uid())
  returning id into sid;

  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    select quantity, purchase_price, counted into cur
      from public.inventory_items where id = (l->>'item_id')::uuid for update;
    if not found then continue; end if;

    insert into public.stocktake_lines (stocktake_id, item_id, system_qty, counted_qty, unit_cost, first_count)
    values (sid, (l->>'item_id')::uuid, cur.quantity, (l->>'counted_qty')::numeric, cur.purchase_price, not cur.counted);

    update public.inventory_items
       set quantity = (l->>'counted_qty')::numeric,
           counted = true
     where id = (l->>'item_id')::uuid;
  end loop;

  return sid;
end $function$;
