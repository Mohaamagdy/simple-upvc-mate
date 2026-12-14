-- A purchase invoice as a table: discount and VAT (14%, only on a tax invoice).
-- Lines keep the prices printed on the invoice; the discount and VAT are
-- spread over them as cost (stock price, job cost) in proportion.
-- The invoice number, discount and VAT are saved in the same transaction.

alter table public.purchases
  add column if not exists discount numeric(14,2) not null default 0 check (discount >= 0),
  add column if not exists vat numeric(14,2) not null default 0 check (vat >= 0);

drop function if exists public.add_purchase(uuid, date, numeric, text, jsonb);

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

      -- The stock is valued at what it really cost: after discount, with VAT.
      update public.inventory_items
         set quantity = quantity + (it->>'quantity')::numeric,
             purchase_price = round((it->>'price')::numeric * v_factor, 2)
       where id = (it->>'item_id')::uuid;
    end if;
  end loop;

  return pid;
end $function$;
