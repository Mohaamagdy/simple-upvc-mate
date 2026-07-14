-- uPVC Workshop Hub — Phase 2: honest numbers
--
-- Two lies the app currently tells:
--   1. An order counts as revenue the moment it is typed in, even as a quotation.
--   2. Profit ignores materials entirely.
--
-- The fix for (2) is to record what materials were ACTUALLY ISSUED to each job.
-- That is the real cost of that job, and it is also what leaves the warehouse.
-- (1) is fixed in code: revenue counts orders from 'approved' onward.
--
-- Purchases follow the same philosophy as orders: enter the totals, attach the
-- detailed breakdown as an Excel/PDF file. Stock lines stay optional.

-- ============ EXPECTED MATERIAL COST (for the cash forecast) ============
-- Taken from the quotation breakdown. Without it we can still show the money
-- customers owe, but we cannot forecast what it costs us to finish the job.
alter table public.orders
  add column material_budget numeric(14,2) not null default 0;

-- ============ MATERIALS ISSUED TO A JOB (the real COGS) ============
create table public.order_materials (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  item_id uuid not null references public.inventory_items (id),
  quantity numeric(14,3) not null check (quantity > 0),
  -- Snapshot of the cost at the moment of issue: later price changes must not
  -- silently rewrite the profit of a job that is already finished.
  unit_cost numeric(14,2) not null default 0,
  date date not null default current_date,
  note text not null default '',
  created_at timestamptz not null default now(),
  issued_by uuid references public.profiles (id)
);

-- ============ PURCHASE BREAKDOWN AS AN ATTACHED FILE ============
create table public.purchase_attachments (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references public.purchases (id) on delete cascade,
  name text not null,
  storage_path text not null,        -- path inside the 'attachments' bucket
  size integer not null default 0,
  mime_type text not null default '',
  uploaded_at timestamptz not null default now(),
  uploaded_by uuid references public.profiles (id)
);

-- ============ ROW LEVEL SECURITY (same rules as Phase 0/1) ============
do $$
declare t text;
begin
  foreach t in array array['order_materials', 'purchase_attachments']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "read all" on public.%I
      for select to authenticated using (true)', t);
    execute format('create policy "insert all" on public.%I
      for insert to authenticated with check (true)', t);
    execute format('create policy "update all" on public.%I
      for update to authenticated using (true) with check (true)', t);
    execute format('create policy "delete partners only" on public.%I
      for delete to authenticated
      using (public.current_role_of_user() = ''partner'')', t);
  end loop;
end $$;

grant select, insert, update, delete
  on public.order_materials, public.purchase_attachments
  to authenticated;

-- ============ INDEXES ============
create index on public.order_materials (order_id);
create index on public.order_materials (item_id);
create index on public.order_materials (date);
create index on public.purchase_attachments (purchase_id);
