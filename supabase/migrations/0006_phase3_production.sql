-- uPVC Workshop Hub — Phase 3: production & warehouse truth
--
-- Two more places the system currently assumes instead of knowing:
--
--   1. Stock is whatever the app THINKS it is. Nobody ever counts the shelves,
--      so quiet losses (offcuts, breakage, unrecorded issues) never surface.
--      Fix: periodic stocktake. The count wins, and the difference is LOGGED
--      with its cost rather than silently absorbed.
--
--   2. "m² produced" is assumed to equal "m² contracted". It does not. A job
--      can be half made. Fix: log production as it actually happens.

-- ============ STOCKTAKE (the shelves are the truth) ============
create table public.stocktakes (
  id uuid primary key default gen_random_uuid(),
  date date not null default current_date,
  note text not null default '',
  created_at timestamptz not null default now(),
  counted_by uuid references public.profiles (id)
);

create table public.stocktake_lines (
  id uuid primary key default gen_random_uuid(),
  stocktake_id uuid not null references public.stocktakes (id) on delete cascade,
  item_id uuid not null references public.inventory_items (id),
  -- What the app believed at the moment of counting (kept for the audit trail).
  system_qty numeric(14,3) not null default 0,
  -- What was actually on the shelf. This one wins.
  counted_qty numeric(14,3) not null default 0,
  unit_cost numeric(14,2) not null default 0,
  unique (stocktake_id, item_id)
);

-- ============ PRODUCTION LOG (what the workshop actually made) ============
create table public.production_logs (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  date date not null default current_date,
  area numeric(12,2) not null default 0,     -- m² produced in this entry
  units integer not null default 0,          -- pieces produced in this entry
  note text not null default '',
  created_at timestamptz not null default now(),
  logged_by uuid references public.profiles (id)
);

-- ============ ROW LEVEL SECURITY (same rules as every other table) ============
do $$
declare t text;
begin
  foreach t in array array['stocktakes', 'stocktake_lines', 'production_logs']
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
  on public.stocktakes, public.stocktake_lines, public.production_logs
  to authenticated;

-- ============ INDEXES ============
create index on public.stocktake_lines (stocktake_id);
create index on public.stocktake_lines (item_id);
create index on public.stocktakes (date);
create index on public.production_logs (order_id);
create index on public.production_logs (date);
