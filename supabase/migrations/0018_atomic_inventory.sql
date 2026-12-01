-- Every stock movement now happens INSIDE the database, in one transaction.
--
-- Before: the browser read the quantity from its own (possibly stale) copy,
-- computed "old ± change" and wrote the result back, in separate calls.
-- Two people working at once overwrote each other, and a dropped connection
-- halfway through left a purchase recorded with no stock added.
--
-- Now each function locks the item rows it touches, applies
-- `quantity = quantity ± x`, and either all of it happens or none of it does.
-- They run as the CALLER (security invoker), so RLS still decides who may
-- do it: partners and accountants only.
--
-- Error messages are stable codes the app translates:
--   NOT_ENOUGH_STOCK, PURCHASE_STOCK_USED, ORDER_HAS_MATERIALS

-- ---------- purchases ----------
create or replace function public.add_purchase(
  p_supplier uuid, p_date date, p_total numeric, p_notes text, p_items jsonb
) returns uuid language plpgsql security invoker set search_path = public as $$
declare
  pid uuid;
  it jsonb;
begin
  insert into public.purchases (supplier_id, date, total, notes)
  values (p_supplier, p_date, p_total, coalesce(p_notes, ''))
  returning id into pid;

  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    insert into public.purchase_items (purchase_id, item_id, quantity, price)
    values (pid, (it->>'item_id')::uuid, (it->>'quantity')::numeric, (it->>'price')::numeric);

    update public.inventory_items
       set quantity = quantity + (it->>'quantity')::numeric,
           purchase_price = (it->>'price')::numeric
     where id = (it->>'item_id')::uuid;
  end loop;

  return pid;
end $$;

-- Deleting a purchase takes its goods back out of the warehouse. If some of
-- them were already issued to jobs, the shelf no longer holds them: refuse,
-- and let a stocktake correct the count instead of silently clamping at 0.
create or replace function public.delete_purchase(p_purchase uuid)
returns void language plpgsql security invoker set search_path = public as $$
declare
  r record;
begin
  -- Lock every affected item first, then read the quantities fresh.
  perform 1 from public.inventory_items
   where id in (select item_id from public.purchase_items where purchase_id = p_purchase)
   order by id
   for update;

  for r in
    select pi.item_id, sum(pi.quantity) as qty, ii.quantity as on_hand, ii.name
      from public.purchase_items pi
      join public.inventory_items ii on ii.id = pi.item_id
     where pi.purchase_id = p_purchase
     group by pi.item_id, ii.quantity, ii.name
  loop
    if r.on_hand < r.qty then
      raise exception 'PURCHASE_STOCK_USED: %', r.name;
    end if;
    update public.inventory_items set quantity = quantity - r.qty where id = r.item_id;
  end loop;

  delete from public.purchases where id = p_purchase;
end $$;

-- ---------- materials issued to a job ----------
create or replace function public.issue_material(
  p_order uuid, p_item uuid, p_quantity numeric,
  p_unit_cost numeric default null, p_date date default current_date, p_note text default ''
) returns uuid language plpgsql security invoker set search_path = public as $$
declare
  on_hand numeric;
  price numeric;
  mid uuid;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Quantity must be positive';
  end if;

  select quantity, purchase_price into on_hand, price
    from public.inventory_items where id = p_item for update;
  if not found then
    raise exception 'Item not found';
  end if;
  if on_hand < p_quantity then
    raise exception 'NOT_ENOUGH_STOCK';
  end if;

  insert into public.order_materials (order_id, item_id, quantity, unit_cost, date, note, issued_by)
  values (p_order, p_item, p_quantity, coalesce(p_unit_cost, price), coalesce(p_date, current_date),
          coalesce(p_note, ''), auth.uid())
  returning id into mid;

  update public.inventory_items set quantity = quantity - p_quantity where id = p_item;
  return mid;
end $$;

-- Undo an issue: the material goes back on the shelf.
create or replace function public.return_material(p_material uuid)
returns void language plpgsql security invoker set search_path = public as $$
declare
  m record;
begin
  delete from public.order_materials where id = p_material
  returning item_id, quantity into m;
  if not found then
    raise exception 'Material not found';
  end if;
  update public.inventory_items set quantity = quantity + m.quantity where id = m.item_id;
end $$;

-- ---------- stocktake ----------
-- The system quantity is read HERE, under lock, at the moment of saving —
-- not from whatever the browser loaded minutes ago.
create or replace function public.apply_stocktake(p_date date, p_note text, p_lines jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  sid uuid;
  l jsonb;
  cur record;
begin
  insert into public.stocktakes (date, note, counted_by)
  values (p_date, coalesce(p_note, ''), auth.uid())
  returning id into sid;

  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    select quantity, purchase_price into cur
      from public.inventory_items where id = (l->>'item_id')::uuid for update;
    if not found then continue; end if;

    insert into public.stocktake_lines (stocktake_id, item_id, system_qty, counted_qty, unit_cost)
    values (sid, (l->>'item_id')::uuid, cur.quantity, (l->>'counted_qty')::numeric, cur.purchase_price);

    update public.inventory_items
       set quantity = (l->>'counted_qty')::numeric
     where id = (l->>'item_id')::uuid;
  end loop;

  return sid;
end $$;

-- ---------- a job with issued material cannot simply be deleted ----------
-- The cascade would erase the issue records without returning anything to the
-- shelf, and the job's material cost would vanish from the reports. Return the
-- materials first, or cancel the job instead.
create or replace function public.guard_order_delete()
returns trigger language plpgsql set search_path = public as $$
begin
  if exists (select 1 from public.order_materials where order_id = old.id) then
    raise exception 'ORDER_HAS_MATERIALS';
  end if;
  return old;
end $$;

drop trigger if exists guard_order_delete on public.orders;
create trigger guard_order_delete
  before delete on public.orders
  for each row execute function public.guard_order_delete();

-- ---------- grants ----------
revoke execute on function public.add_purchase(uuid, date, numeric, text, jsonb) from public, anon;
revoke execute on function public.delete_purchase(uuid) from public, anon;
revoke execute on function public.issue_material(uuid, uuid, numeric, numeric, date, text) from public, anon;
revoke execute on function public.return_material(uuid) from public, anon;
revoke execute on function public.apply_stocktake(date, text, jsonb) from public, anon;
revoke execute on function public.guard_order_delete() from public, anon, authenticated;

grant execute on function public.add_purchase(uuid, date, numeric, text, jsonb) to authenticated;
grant execute on function public.delete_purchase(uuid) to authenticated;
grant execute on function public.issue_material(uuid, uuid, numeric, numeric, date, text) to authenticated;
grant execute on function public.return_material(uuid) to authenticated;
grant execute on function public.apply_stocktake(date, text, jsonb) to authenticated;
