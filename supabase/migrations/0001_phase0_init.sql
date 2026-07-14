-- uPVC Workshop Hub — Phase 0 schema
-- One-time migration: mirrors the existing localStorage model into Postgres.
-- Roles: 'partner' (full access) | 'accountant' (add/edit, no delete)

-- ============ PROFILES & ROLES ============
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null,
  role text not null check (role in ('partner', 'accountant')),
  created_at timestamptz not null default now()
);

-- Helper: current user's role (used by RLS policies)
create or replace function public.current_role_of_user()
returns text language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid()
$$;

-- ============ CORE ENTITIES ============
create table public.customers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  mobile text not null default '',
  address text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now()
);

create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text not null default '',
  address text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now()
);

-- ============ ORDERS (the business cycle spine) ============
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  number text not null unique,
  customer_id uuid not null references public.customers (id),
  date date not null,
  item_count integer,
  total_area numeric(12,2),          -- m² contracted
  total numeric(14,2) not null default 0,
  -- line items stay lightweight (quotation detail lives in Excel by design)
  items jsonb not null default '[]'::jsonb,
  status text not null default 'quotation' check (status in
    ('quotation','approved','in_production','ready_for_installation',
     'installing','completed','cancelled')),
  notes text not null default '',
  created_at timestamptz not null default now()
);

create table public.order_status_history (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  status text not null,
  at timestamptz not null default now(),
  changed_by uuid references public.profiles (id)
);

-- Attachments: real files live in Storage; this table holds metadata + path
create table public.order_attachments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  name text not null,
  storage_path text not null,        -- path inside the 'attachments' bucket
  size integer not null default 0,
  mime_type text not null default '',
  kind text not null check (kind in ('quotation','drawing')),
  uploaded_at timestamptz not null default now(),
  uploaded_by uuid references public.profiles (id)
);

-- ============ MONEY IN ============
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id),
  amount numeric(14,2) not null check (amount > 0),
  date date not null,
  note text not null default '',
  created_at timestamptz not null default now()
);

-- ============ INVENTORY & PURCHASES ============
create table public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text not null default '',
  quantity numeric(14,3) not null default 0,
  purchase_price numeric(14,2) not null default 0,
  min_stock numeric(14,3) not null default 0,
  created_at timestamptz not null default now()
);

create table public.purchases (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers (id),
  date date not null,
  total numeric(14,2) not null default 0,
  notes text not null default '',
  created_at timestamptz not null default now()
);

create table public.purchase_items (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references public.purchases (id) on delete cascade,
  item_id uuid not null references public.inventory_items (id),
  quantity numeric(14,3) not null check (quantity > 0),
  price numeric(14,2) not null default 0
);

-- ============ MONEY OUT ============
create table public.supplier_payments (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references public.purchases (id),
  amount numeric(14,2) not null check (amount > 0),
  date date not null,
  note text not null default '',
  created_at timestamptz not null default now()
);

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  category text not null default '',
  amount numeric(14,2) not null check (amount > 0),
  description text not null default '',
  created_at timestamptz not null default now()
);

-- ============ PEOPLE ============
create table public.employees (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  role text not null default '',
  base_salary numeric(14,2) not null default 0,
  created_at timestamptz not null default now()
);

create table public.payroll_entries (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id),
  month text not null,               -- 'YYYY-MM'
  salary numeric(14,2) not null default 0,
  bonus numeric(14,2) not null default 0,
  deduction numeric(14,2) not null default 0,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  unique (employee_id, month)
);

-- ============ SETTINGS (single-row tables) ============
create table public.company_settings (
  id integer primary key default 1 check (id = 1),
  name text not null default '',
  phone text not null default '',
  address text not null default '',
  currency text not null default 'EGP'
);
insert into public.company_settings (id) values (1);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('expense','inventory')),
  name text not null,
  unique (kind, name)
);

-- ============ ROW LEVEL SECURITY ============
-- Everyone logged in can read everything (partners need full visibility).
-- Insert/update: any authenticated user (partner or accountant).
-- Delete: partners only — the accountant cannot erase history.

alter table public.profiles enable row level security;
create policy "profiles readable by authenticated"
  on public.profiles for select to authenticated using (true);
create policy "profiles self-update name only via app"
  on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

do $$
declare t text;
begin
  foreach t in array array[
    'customers','suppliers','orders','order_status_history',
    'order_attachments','payments','inventory_items','purchases',
    'purchase_items','supplier_payments','expenses','employees',
    'payroll_entries','company_settings','categories']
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

-- ============ HELPFUL INDEXES ============
create index on public.orders (customer_id);
create index on public.orders (status);
create index on public.payments (order_id);
create index on public.order_attachments (order_id);
create index on public.purchases (supplier_id);
create index on public.purchase_items (purchase_id);
create index on public.supplier_payments (purchase_id);
create index on public.payroll_entries (employee_id);

-- ============ STORAGE ============
-- Bucket for order attachments (quotation Excel files + drawings).
insert into storage.buckets (id, name, public)
values ('attachments', 'attachments', false)
on conflict (id) do nothing;

create policy "attachments read" on storage.objects
  for select to authenticated using (bucket_id = 'attachments');
create policy "attachments insert" on storage.objects
  for insert to authenticated with check (bucket_id = 'attachments');
create policy "attachments delete partners only" on storage.objects
  for delete to authenticated
  using (bucket_id = 'attachments'
         and public.current_role_of_user() = 'partner');
