-- Service suppliers (transport, installers…) and where each bill line goes.
--
-- A supplier is either 'materials' (stock / job materials, shown in
-- Purchases) or 'service' (no goods: its bills only charge a job or overhead).
-- A purchase line now goes to exactly ONE of:
--   stock      item_id
--   a job      order_id (+ description)
--   a job not in the system yet   job_note (free text, e.g. "احمد — الشروق");
--              counted as job cost, waiting to be linked to its order later
--   overhead   expense_category (an expense category name)

alter table public.suppliers
  add column if not exists kind text not null default 'materials'
  check (kind in ('materials', 'service'));

alter table public.purchase_items
  add column if not exists job_note text not null default '',
  add column if not exists expense_category text not null default '';

alter table public.purchase_items drop constraint if exists purchase_items_stock_or_job;
alter table public.purchase_items add constraint purchase_items_one_destination check (
  (item_id is not null and order_id is null and btrim(job_note) = '' and btrim(expense_category) = '')
  or (item_id is null and order_id is not null and btrim(description) <> ''
      and btrim(job_note) = '' and btrim(expense_category) = '')
  or (item_id is null and order_id is null and btrim(job_note) <> ''
      and btrim(description) <> '' and btrim(expense_category) = '')
  or (item_id is null and order_id is null and btrim(expense_category) <> ''
      and btrim(description) <> '' and btrim(job_note) = '')
);

create or replace function public.add_purchase(p_supplier uuid, p_date date, p_total numeric, p_notes text, p_items jsonb)
 returns uuid
 language plpgsql
 set search_path to 'public'
as $function$
declare
  pid uuid;
  it jsonb;
begin
  insert into public.purchases (supplier_id, date, total, notes)
  values (p_supplier, p_date, p_total, coalesce(p_notes, ''))
  returning id into pid;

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

      update public.inventory_items
         set quantity = quantity + (it->>'quantity')::numeric,
             purchase_price = (it->>'price')::numeric
       where id = (it->>'item_id')::uuid;
    end if;
  end loop;

  return pid;
end $function$;

-- Link a waiting cost line to the order it turned out to be for.
create or replace function public.link_purchase_line(p_line uuid, p_order uuid)
 returns void
 language plpgsql
 set search_path to 'public'
as $function$
begin
  if not public.is_money_user() then
    raise exception 'not allowed';
  end if;
  update public.purchase_items
     set order_id = p_order, job_note = ''
   where id = p_line and item_id is null and order_id is null and btrim(job_note) <> '';
  if not found then
    raise exception 'LINE_NOT_PENDING';
  end if;
end $function$;
