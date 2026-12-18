-- 0064: items ordered per job (glass types). They live in the warehouse list
-- with no balance: never stocked, never reserved, never short. A supplier
-- bill on a job can say which of them a line is (purchase_items.ref_item_id);
-- the line stays a job line (item_id null, so the stock rules and
-- delete_purchase are untouched) and the item's price becomes the last bill's
-- price (after the bill's discount / VAT). The job's expected glass cost will
-- use that price.

alter table public.inventory_items
  add column if not exists per_job boolean not null default false;

alter table public.purchase_items
  add column if not exists ref_item_id uuid references public.inventory_items (id) on delete set null;
create index if not exists purchase_items_ref_item_idx on public.purchase_items (ref_item_id);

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
               when quantity <= 0 or quantity + v_qty <= 0 then round(v_cost, 2)
               else round((quantity * purchase_price + v_qty * v_cost) / (quantity + v_qty), 2)
             end,
             quantity = quantity + v_qty
       where id = (it->>'item_id')::uuid;
    end if;
  end loop;

  return pid;
end $function$;

-- The glass types already in the price lists, single and double, as per-job
-- items priced per m² (price 0 until the first bill or until set by hand).
insert into public.inventory_items (name, category, quantity, purchase_price, min_stock, unit, profile, per_job)
select g.n, 'زجاج', 0, 0, 0, 'م²', '', true
  from (
    select distinct 'زجاج ' || btrim(c->>'name') || v.suffix as n
      from public.company_settings cs,
           jsonb_array_elements(coalesce(cs.quote_config->'priceLists', '[]'::jsonb)) l,
           jsonb_array_elements(coalesce(l->'glassColors', '[]'::jsonb)) c,
           (values (''), (' دبل')) v(suffix)
     where btrim(coalesce(c->>'name', '')) <> ''
  ) g
 where not exists (select 1 from public.inventory_items i where i.name = g.n);
