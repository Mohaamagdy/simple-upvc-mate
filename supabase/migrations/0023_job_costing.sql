-- The real cost of a job.
--
-- Until now a job's cost was only the stock issued to it. Glass and fittings
-- bought for a specific job were recorded as general purchases, and transport
-- or installation costs as general expenses — so a job could look profitable
-- while losing money.
--
-- * A purchase LINE is now either for STOCK (an inventory item; raises the
--   quantity, as before) or for a JOB (free description; never enters stock;
--   its cost lands on that job). One supplier invoice can mix both, and can
--   serve several jobs.
-- * An expense can be charged to a job.
-- * A job with direct purchases or expenses cannot be deleted (cancel it).

-- ---------- purchase lines: stock or job ----------
alter table public.purchase_items
  alter column item_id drop not null,
  add column if not exists order_id uuid references public.orders (id) on delete restrict,
  add column if not exists description text not null default '';

alter table public.purchase_items drop constraint if exists purchase_items_stock_or_job;
alter table public.purchase_items add constraint purchase_items_stock_or_job
  check (
    (item_id is not null and order_id is null)
    or (item_id is null and order_id is not null and btrim(description) <> '')
  );

create index if not exists purchase_items_order_idx on public.purchase_items (order_id)
  where order_id is not null;

-- ---------- expenses charged to a job ----------
alter table public.expenses
  add column if not exists order_id uuid references public.orders (id) on delete restrict;

create index if not exists expenses_order_idx on public.expenses (order_id)
  where order_id is not null;

-- ---------- add_purchase: stock lines move stock, job lines don't ----------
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
    if nullif(it->>'order_id', '') is not null then
      -- For a job: recorded against the job, never touches stock.
      insert into public.purchase_items (purchase_id, item_id, order_id, description, quantity, price)
      values (pid, null, (it->>'order_id')::uuid, coalesce(it->>'description', ''),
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
end $$;
-- delete_purchase (0018) already only touches lines that join an inventory
-- item, so job lines are simply deleted with the purchase.

-- ---------- a job with costs cannot be deleted ----------
create or replace function public.guard_order_delete()
returns trigger language plpgsql set search_path = public as $$
begin
  if exists (select 1 from public.order_materials where order_id = old.id) then
    raise exception 'ORDER_HAS_MATERIALS';
  end if;
  if exists (select 1 from public.purchase_items where order_id = old.id)
     or exists (select 1 from public.expenses where order_id = old.id) then
    raise exception 'ORDER_HAS_COSTS';
  end if;
  return old;
end $$;
