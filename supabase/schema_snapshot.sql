-- Schema snapshot of the PRODUCTION database (public schema + storage policies).
-- Generated from the live catalog on 2026-12-02 after migration 0029.
-- Reference only — do not run. It is how production actually looks, to compare
-- against when the migrations and the database might have drifted apart.
-- Regenerate after schema changes (the query is in supabase/tests/README.md).

-- ===== sequences =====

create sequence public.audit_log_id_seq start 1;
create sequence public.customer_no_seq start 3000;
create sequence public.payment_receipt_seq start 1;

-- ===== tables =====

create table public.account_transfers (
  id uuid not null default gen_random_uuid(),
  from_account_id uuid not null,
  to_account_id uuid not null,
  amount numeric(14,2) not null,
  fee numeric(14,2) not null default 0,
  date date not null,
  note text not null default ''::text,
  created_at timestamp with time zone not null default now(),
  created_by uuid,
  constraint account_transfers_amount_check CHECK ((amount > (0)::numeric)),
  constraint account_transfers_check CHECK ((from_account_id <> to_account_id)),
  constraint account_transfers_fee_check CHECK ((fee >= (0)::numeric)),
  constraint account_transfers_created_by_fkey FOREIGN KEY (created_by) REFERENCES profiles(id),
  constraint account_transfers_from_account_id_fkey FOREIGN KEY (from_account_id) REFERENCES accounts(id),
  constraint account_transfers_to_account_id_fkey FOREIGN KEY (to_account_id) REFERENCES accounts(id),
  constraint account_transfers_pkey PRIMARY KEY (id)
);

create table public.accounts (
  id uuid not null default gen_random_uuid(),
  name text not null,
  kind text not null default 'cash'::text,
  holder text not null default ''::text,
  opening_balance numeric(14,2) not null default 0,
  opening_date date not null default CURRENT_DATE,
  active boolean not null default true,
  notes text not null default ''::text,
  created_at timestamp with time zone not null default now(),
  constraint accounts_kind_check CHECK ((kind = ANY (ARRAY['cash'::text, 'wallet'::text, 'bank'::text, 'other'::text]))),
  constraint accounts_pkey PRIMARY KEY (id)
);

create table public.audit_log (
  id bigint not null,
  at timestamp with time zone not null default now(),
  actor uuid,
  actor_role text,
  table_name text not null,
  row_id uuid,
  action text not null,
  old_row jsonb,
  new_row jsonb,
  constraint audit_log_action_check CHECK ((action = ANY (ARRAY['insert'::text, 'update'::text, 'delete'::text]))),
  constraint audit_log_pkey PRIMARY KEY (id)
);

create table public.capital_movements (
  id uuid not null default gen_random_uuid(),
  account_id uuid not null,
  partner_name text not null default ''::text,
  direction text not null,
  amount numeric(14,2) not null,
  date date not null,
  note text not null default ''::text,
  created_at timestamp with time zone not null default now(),
  created_by uuid,
  constraint capital_movements_amount_check CHECK ((amount > (0)::numeric)),
  constraint capital_movements_direction_check CHECK ((direction = ANY (ARRAY['in'::text, 'out'::text]))),
  constraint capital_movements_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id),
  constraint capital_movements_created_by_fkey FOREIGN KEY (created_by) REFERENCES profiles(id),
  constraint capital_movements_pkey PRIMARY KEY (id)
);

create table public.cash_counts (
  id uuid not null default gen_random_uuid(),
  account_id uuid not null,
  date date not null default CURRENT_DATE,
  counted numeric(14,2) not null,
  system_balance numeric(14,2) not null,
  note text not null default ''::text,
  counted_by uuid default auth.uid(),
  created_at timestamp with time zone not null default now(),
  constraint cash_counts_counted_check CHECK ((counted >= (0)::numeric)),
  constraint cash_counts_explain_difference CHECK (((counted = system_balance) OR (btrim(note) <> ''::text))),
  constraint cash_counts_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE RESTRICT,
  constraint cash_counts_counted_by_fkey FOREIGN KEY (counted_by) REFERENCES profiles(id) ON DELETE SET NULL,
  constraint cash_counts_pkey PRIMARY KEY (id)
);

create table public.categories (
  id uuid not null default gen_random_uuid(),
  kind text not null,
  name text not null,
  constraint categories_kind_check CHECK ((kind = ANY (ARRAY['expense'::text, 'inventory'::text]))),
  constraint categories_pkey PRIMARY KEY (id),
  constraint categories_kind_name_key UNIQUE (kind, name)
);

create table public.company_settings (
  id integer not null default 1,
  name text not null default ''::text,
  phone text not null default ''::text,
  address text not null default ''::text,
  currency text not null default 'EGP'::text,
  constraint company_settings_id_check CHECK ((id = 1)),
  constraint company_settings_pkey PRIMARY KEY (id)
);

create table public.customer_activities (
  id uuid not null default gen_random_uuid(),
  customer_id uuid not null,
  type text not null,
  note text not null default ''::text,
  at timestamp with time zone not null default now(),
  created_by uuid default auth.uid(),
  constraint customer_activities_type_check CHECK ((type = ANY (ARRAY['call'::text, 'visit'::text, 'inspection'::text, 'whatsapp'::text, 'note'::text]))),
  constraint customer_activities_created_by_fkey FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE SET NULL,
  constraint customer_activities_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE,
  constraint customer_activities_pkey PRIMARY KEY (id)
);

create table public.customers (
  id uuid not null default gen_random_uuid(),
  name text not null,
  mobile text not null default ''::text,
  address text not null default ''::text,
  notes text not null default ''::text,
  created_at timestamp with time zone not null default now(),
  created_by uuid default auth.uid(),
  assigned_to uuid default auth.uid(),
  stage text not null default 'lead'::text,
  lost_reason text not null default ''::text,
  next_action_type text,
  next_action_date date,
  stage_changed_at timestamp with time zone not null default now(),
  customer_no bigint not null,
  constraint customers_lost_reason_check CHECK (((stage <> 'lost'::text) OR (btrim(lost_reason) <> ''::text))),
  constraint customers_next_action_type_check CHECK (((next_action_type IS NULL) OR (next_action_type = ANY (ARRAY['call'::text, 'visit'::text, 'inspection'::text, 'whatsapp'::text])))),
  constraint customers_stage_check CHECK ((stage = ANY (ARRAY['lead'::text, 'inspection'::text, 'quoted'::text, 'negotiating'::text, 'won'::text, 'lost'::text]))),
  constraint customers_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES profiles(id) ON DELETE SET NULL,
  constraint customers_pkey PRIMARY KEY (id),
  constraint customers_customer_no_key UNIQUE (customer_no)
);

create table public.employees (
  id uuid not null default gen_random_uuid(),
  name text not null,
  role text not null default ''::text,
  base_salary numeric(14,2) not null default 0,
  created_at timestamp with time zone not null default now(),
  active boolean not null default true,
  attendance_id text,
  constraint employees_pkey PRIMARY KEY (id)
);

create table public.expenses (
  id uuid not null default gen_random_uuid(),
  date date not null,
  category text not null default ''::text,
  amount numeric(14,2) not null,
  description text not null default ''::text,
  created_at timestamp with time zone not null default now(),
  account_id uuid,
  created_by uuid default auth.uid(),
  order_id uuid,
  constraint expenses_amount_check CHECK ((amount > (0)::numeric)),
  constraint expenses_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id),
  constraint expenses_created_by_fkey FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE SET NULL,
  constraint expenses_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT,
  constraint expenses_pkey PRIMARY KEY (id)
);

create table public.inventory_items (
  id uuid not null default gen_random_uuid(),
  name text not null,
  category text not null default ''::text,
  quantity numeric(14,3) not null default 0,
  purchase_price numeric(14,2) not null default 0,
  min_stock numeric(14,3) not null default 0,
  created_at timestamp with time zone not null default now(),
  item_code text,
  brand text,
  length numeric,
  width numeric,
  constraint inventory_items_pkey PRIMARY KEY (id)
);

create table public.order_attachments (
  id uuid not null default gen_random_uuid(),
  order_id uuid not null,
  name text not null,
  storage_path text not null,
  size integer not null default 0,
  mime_type text not null default ''::text,
  kind text not null,
  uploaded_at timestamp with time zone not null default now(),
  uploaded_by uuid,
  constraint order_attachments_kind_check CHECK ((kind = ANY (ARRAY['quotation'::text, 'drawing'::text]))),
  constraint order_attachments_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  constraint order_attachments_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES profiles(id),
  constraint order_attachments_pkey PRIMARY KEY (id)
);

create table public.order_materials (
  id uuid not null default gen_random_uuid(),
  order_id uuid not null,
  item_id uuid not null,
  quantity numeric(14,3) not null,
  unit_cost numeric(14,2) not null default 0,
  date date not null default CURRENT_DATE,
  note text not null default ''::text,
  created_at timestamp with time zone not null default now(),
  issued_by uuid,
  constraint order_materials_quantity_check CHECK ((quantity > (0)::numeric)),
  constraint order_materials_issued_by_fkey FOREIGN KEY (issued_by) REFERENCES profiles(id),
  constraint order_materials_item_id_fkey FOREIGN KEY (item_id) REFERENCES inventory_items(id),
  constraint order_materials_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  constraint order_materials_pkey PRIMARY KEY (id)
);

create table public.order_status_history (
  id uuid not null default gen_random_uuid(),
  order_id uuid not null,
  status text not null,
  at timestamp with time zone not null default now(),
  changed_by uuid,
  constraint order_status_history_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES profiles(id),
  constraint order_status_history_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  constraint order_status_history_pkey PRIMARY KEY (id)
);

create table public.orders (
  id uuid not null default gen_random_uuid(),
  number text not null,
  customer_id uuid not null,
  date date not null,
  item_count integer,
  total_area numeric(12,2),
  total numeric(14,2) not null default 0,
  items jsonb not null default '[]'::jsonb,
  status text not null default 'quotation'::text,
  notes text not null default ''::text,
  created_at timestamp with time zone not null default now(),
  material_budget numeric(14,2) not null default 0,
  production_started_at timestamp with time zone,
  production_ended_at timestamp with time zone,
  installation_started_at timestamp with time zone,
  installed_at timestamp with time zone,
  production_started_by uuid,
  production_ended_by uuid,
  installed_by uuid,
  expected_date date,
  created_by uuid default auth.uid(),
  constraint orders_status_check CHECK ((status = ANY (ARRAY['quotation'::text, 'approved'::text, 'in_production'::text, 'ready_for_installation'::text, 'installing'::text, 'completed'::text, 'cancelled'::text]))),
  constraint orders_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers(id),
  constraint orders_installed_by_fkey FOREIGN KEY (installed_by) REFERENCES profiles(id),
  constraint orders_production_ended_by_fkey FOREIGN KEY (production_ended_by) REFERENCES profiles(id),
  constraint orders_production_started_by_fkey FOREIGN KEY (production_started_by) REFERENCES profiles(id),
  constraint orders_pkey PRIMARY KEY (id),
  constraint orders_number_key UNIQUE (number)
);

create table public.payments (
  id uuid not null default gen_random_uuid(),
  order_id uuid not null,
  amount numeric(14,2) not null,
  date date not null,
  note text not null default ''::text,
  created_at timestamp with time zone not null default now(),
  account_id uuid,
  status text not null default 'confirmed'::text,
  created_by uuid default auth.uid(),
  reviewed_by uuid,
  reviewed_at timestamp with time zone,
  rejection_reason text not null default ''::text,
  receipt_no bigint,
  constraint payments_amount_check CHECK ((amount > (0)::numeric)),
  constraint payments_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'rejected'::text]))),
  constraint payments_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id),
  constraint payments_created_by_fkey FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE SET NULL,
  constraint payments_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id),
  constraint payments_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES profiles(id) ON DELETE SET NULL,
  constraint payments_pkey PRIMARY KEY (id),
  constraint payments_receipt_no_key UNIQUE (receipt_no)
);

create table public.payroll_entries (
  id uuid not null default gen_random_uuid(),
  employee_id uuid not null,
  month text not null,
  salary numeric(14,2) not null default 0,
  bonus numeric(14,2) not null default 0,
  deduction numeric(14,2) not null default 0,
  paid_at timestamp with time zone,
  created_at timestamp with time zone not null default now(),
  account_id uuid,
  created_by uuid default auth.uid(),
  constraint payroll_entries_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id),
  constraint payroll_entries_created_by_fkey FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE SET NULL,
  constraint payroll_entries_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES employees(id),
  constraint payroll_entries_pkey PRIMARY KEY (id),
  constraint payroll_entries_employee_id_month_key UNIQUE (employee_id, month)
);

create table public.profiles (
  id uuid not null,
  name text not null,
  role text not null,
  created_at timestamp with time zone not null default now(),
  email text not null default ''::text,
  constraint profiles_role_check CHECK ((role = ANY (ARRAY['partner'::text, 'accountant'::text, 'technician'::text, 'sales'::text]))),
  constraint profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE,
  constraint profiles_pkey PRIMARY KEY (id)
);

create table public.purchase_attachments (
  id uuid not null default gen_random_uuid(),
  purchase_id uuid not null,
  name text not null,
  storage_path text not null,
  size integer not null default 0,
  mime_type text not null default ''::text,
  uploaded_at timestamp with time zone not null default now(),
  uploaded_by uuid,
  constraint purchase_attachments_purchase_id_fkey FOREIGN KEY (purchase_id) REFERENCES purchases(id) ON DELETE CASCADE,
  constraint purchase_attachments_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES profiles(id),
  constraint purchase_attachments_pkey PRIMARY KEY (id)
);

create table public.purchase_items (
  id uuid not null default gen_random_uuid(),
  purchase_id uuid not null,
  item_id uuid,
  quantity numeric(14,3) not null,
  price numeric(14,2) not null default 0,
  order_id uuid,
  description text not null default ''::text,
  constraint purchase_items_quantity_check CHECK ((quantity > (0)::numeric)),
  constraint purchase_items_stock_or_job CHECK ((((item_id IS NOT NULL) AND (order_id IS NULL)) OR ((item_id IS NULL) AND (order_id IS NOT NULL) AND (btrim(description) <> ''::text)))),
  constraint purchase_items_item_id_fkey FOREIGN KEY (item_id) REFERENCES inventory_items(id),
  constraint purchase_items_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT,
  constraint purchase_items_purchase_id_fkey FOREIGN KEY (purchase_id) REFERENCES purchases(id) ON DELETE CASCADE,
  constraint purchase_items_pkey PRIMARY KEY (id)
);

create table public.purchases (
  id uuid not null default gen_random_uuid(),
  supplier_id uuid not null,
  date date not null,
  total numeric(14,2) not null default 0,
  notes text not null default ''::text,
  created_at timestamp with time zone not null default now(),
  created_by uuid default auth.uid(),
  constraint purchases_created_by_fkey FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE SET NULL,
  constraint purchases_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
  constraint purchases_pkey PRIMARY KEY (id)
);

create table public.stocktake_lines (
  id uuid not null default gen_random_uuid(),
  stocktake_id uuid not null,
  item_id uuid not null,
  system_qty numeric(14,3) not null default 0,
  counted_qty numeric(14,3) not null default 0,
  unit_cost numeric(14,2) not null default 0,
  constraint stocktake_lines_item_id_fkey FOREIGN KEY (item_id) REFERENCES inventory_items(id),
  constraint stocktake_lines_stocktake_id_fkey FOREIGN KEY (stocktake_id) REFERENCES stocktakes(id) ON DELETE CASCADE,
  constraint stocktake_lines_pkey PRIMARY KEY (id),
  constraint stocktake_lines_stocktake_id_item_id_key UNIQUE (stocktake_id, item_id)
);

create table public.stocktakes (
  id uuid not null default gen_random_uuid(),
  date date not null default CURRENT_DATE,
  note text not null default ''::text,
  created_at timestamp with time zone not null default now(),
  counted_by uuid,
  constraint stocktakes_counted_by_fkey FOREIGN KEY (counted_by) REFERENCES profiles(id),
  constraint stocktakes_pkey PRIMARY KEY (id)
);

create table public.supplier_payments (
  id uuid not null default gen_random_uuid(),
  purchase_id uuid not null,
  amount numeric(14,2) not null,
  date date not null,
  note text not null default ''::text,
  created_at timestamp with time zone not null default now(),
  account_id uuid,
  created_by uuid default auth.uid(),
  constraint supplier_payments_amount_check CHECK ((amount > (0)::numeric)),
  constraint supplier_payments_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id),
  constraint supplier_payments_created_by_fkey FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE SET NULL,
  constraint supplier_payments_purchase_id_fkey FOREIGN KEY (purchase_id) REFERENCES purchases(id),
  constraint supplier_payments_pkey PRIMARY KEY (id)
);

create table public.suppliers (
  id uuid not null default gen_random_uuid(),
  name text not null,
  phone text not null default ''::text,
  address text not null default ''::text,
  notes text not null default ''::text,
  created_at timestamp with time zone not null default now(),
  constraint suppliers_pkey PRIMARY KEY (id)
);

-- ===== indexes =====

CREATE INDEX account_transfers_created_by_idx ON public.account_transfers USING btree (created_by);
CREATE INDEX account_transfers_from_account_id_idx ON public.account_transfers USING btree (from_account_id);
CREATE INDEX account_transfers_to_account_id_idx ON public.account_transfers USING btree (to_account_id);
CREATE INDEX audit_log_actor_idx ON public.audit_log USING btree (actor);
CREATE INDEX audit_log_at_idx ON public.audit_log USING btree (at DESC);
CREATE INDEX audit_log_table_row_idx ON public.audit_log USING btree (table_name, row_id);
CREATE INDEX capital_movements_account_id_idx ON public.capital_movements USING btree (account_id);
CREATE INDEX capital_movements_created_by_idx ON public.capital_movements USING btree (created_by);
CREATE INDEX cash_counts_account_idx ON public.cash_counts USING btree (account_id, date DESC);
CREATE INDEX cash_counts_counted_by_idx ON public.cash_counts USING btree (counted_by);
CREATE INDEX customer_activities_created_by_idx ON public.customer_activities USING btree (created_by);
CREATE INDEX customer_activities_customer_idx ON public.customer_activities USING btree (customer_id, at DESC);
CREATE INDEX customers_assigned_to_idx ON public.customers USING btree (assigned_to);
CREATE INDEX customers_created_by_idx ON public.customers USING btree (created_by);
CREATE INDEX customers_next_action_idx ON public.customers USING btree (next_action_date) WHERE (next_action_date IS NOT NULL);
CREATE INDEX expenses_account_id_idx ON public.expenses USING btree (account_id);
CREATE INDEX expenses_created_by_idx ON public.expenses USING btree (created_by);
CREATE INDEX expenses_order_idx ON public.expenses USING btree (order_id) WHERE (order_id IS NOT NULL);
CREATE INDEX order_attachments_order_id_idx ON public.order_attachments USING btree (order_id);
CREATE INDEX order_attachments_uploaded_by_idx ON public.order_attachments USING btree (uploaded_by);
CREATE INDEX order_materials_date_idx ON public.order_materials USING btree (date);
CREATE INDEX order_materials_issued_by_idx ON public.order_materials USING btree (issued_by);
CREATE INDEX order_materials_item_id_idx ON public.order_materials USING btree (item_id);
CREATE INDEX order_materials_order_id_idx ON public.order_materials USING btree (order_id);
CREATE INDEX order_status_history_changed_by_idx ON public.order_status_history USING btree (changed_by);
CREATE INDEX order_status_history_order_id_idx ON public.order_status_history USING btree (order_id);
CREATE INDEX orders_customer_id_idx ON public.orders USING btree (customer_id);
CREATE INDEX orders_installed_at_idx ON public.orders USING btree (installed_at);
CREATE INDEX orders_installed_by_idx ON public.orders USING btree (installed_by);
CREATE INDEX orders_production_ended_at_idx ON public.orders USING btree (production_ended_at);
CREATE INDEX orders_production_ended_by_idx ON public.orders USING btree (production_ended_by);
CREATE INDEX orders_production_started_by_idx ON public.orders USING btree (production_started_by);
CREATE INDEX orders_status_idx ON public.orders USING btree (status);
CREATE INDEX payments_account_id_idx ON public.payments USING btree (account_id);
CREATE INDEX payments_created_by_idx ON public.payments USING btree (created_by);
CREATE INDEX payments_order_id_idx ON public.payments USING btree (order_id);
CREATE INDEX payments_reviewed_by_idx ON public.payments USING btree (reviewed_by);
CREATE INDEX payments_status_idx ON public.payments USING btree (status) WHERE (status <> 'confirmed'::text);
CREATE INDEX payroll_entries_account_id_idx ON public.payroll_entries USING btree (account_id);
CREATE INDEX payroll_entries_created_by_idx ON public.payroll_entries USING btree (created_by);
CREATE INDEX payroll_entries_employee_id_idx ON public.payroll_entries USING btree (employee_id);
CREATE INDEX purchase_attachments_purchase_id_idx ON public.purchase_attachments USING btree (purchase_id);
CREATE INDEX purchase_attachments_uploaded_by_idx ON public.purchase_attachments USING btree (uploaded_by);
CREATE INDEX purchase_items_item_id_idx ON public.purchase_items USING btree (item_id);
CREATE INDEX purchase_items_order_idx ON public.purchase_items USING btree (order_id) WHERE (order_id IS NOT NULL);
CREATE INDEX purchase_items_purchase_id_idx ON public.purchase_items USING btree (purchase_id);
CREATE INDEX purchases_created_by_idx ON public.purchases USING btree (created_by);
CREATE INDEX purchases_supplier_id_idx ON public.purchases USING btree (supplier_id);
CREATE INDEX stocktake_lines_item_id_idx ON public.stocktake_lines USING btree (item_id);
CREATE INDEX stocktake_lines_stocktake_id_idx ON public.stocktake_lines USING btree (stocktake_id);
CREATE INDEX stocktakes_counted_by_idx ON public.stocktakes USING btree (counted_by);
CREATE INDEX stocktakes_date_idx ON public.stocktakes USING btree (date);
CREATE INDEX supplier_payments_account_id_idx ON public.supplier_payments USING btree (account_id);
CREATE INDEX supplier_payments_created_by_idx ON public.supplier_payments USING btree (created_by);
CREATE INDEX supplier_payments_purchase_id_idx ON public.supplier_payments USING btree (purchase_id);

-- ===== row level security =====

alter table public.account_transfers enable row level security;
alter table public.accounts enable row level security;
alter table public.audit_log enable row level security;
alter table public.capital_movements enable row level security;
alter table public.cash_counts enable row level security;
alter table public.categories enable row level security;
alter table public.company_settings enable row level security;
alter table public.customer_activities enable row level security;
alter table public.customers enable row level security;
alter table public.employees enable row level security;
alter table public.expenses enable row level security;
alter table public.inventory_items enable row level security;
alter table public.order_attachments enable row level security;
alter table public.order_materials enable row level security;
alter table public.order_status_history enable row level security;
alter table public.orders enable row level security;
alter table public.payments enable row level security;
alter table public.payroll_entries enable row level security;
alter table public.profiles enable row level security;
alter table public.purchase_attachments enable row level security;
alter table public.purchase_items enable row level security;
alter table public.purchases enable row level security;
alter table public.stocktake_lines enable row level security;
alter table public.stocktakes enable row level security;
alter table public.supplier_payments enable row level security;
alter table public.suppliers enable row level security;

create policy "delete partners only" on public.account_transfers for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert money users" on public.account_transfers for INSERT to authenticated
  with check (is_money_user());
create policy "read money users" on public.account_transfers for SELECT to authenticated
  using (is_money_user());
create policy "update money users" on public.account_transfers for UPDATE to authenticated
  using (is_money_user())
  with check (is_money_user());
create policy "delete partners only" on public.accounts for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert money users" on public.accounts for INSERT to authenticated
  with check (is_money_user());
create policy "read money users" on public.accounts for SELECT to authenticated
  using (is_money_user());
create policy "update money users" on public.accounts for UPDATE to authenticated
  using (is_money_user())
  with check (is_money_user());
create policy "audit partners read" on public.audit_log for SELECT to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "delete partners only" on public.capital_movements for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert money users" on public.capital_movements for INSERT to authenticated
  with check (is_money_user());
create policy "read money users" on public.capital_movements for SELECT to authenticated
  using (is_money_user());
create policy "update money users" on public.capital_movements for UPDATE to authenticated
  using (is_money_user())
  with check (is_money_user());
create policy "delete partners only" on public.cash_counts for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert money users" on public.cash_counts for INSERT to authenticated
  with check ((is_money_user() AND (counted_by = ( SELECT auth.uid() AS uid))));
create policy "read money users" on public.cash_counts for SELECT to authenticated
  using (is_money_user());
create policy "delete partners only" on public.categories for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert money users" on public.categories for INSERT to authenticated
  with check (is_money_user());
create policy "read any user" on public.categories for SELECT to authenticated
  using ((current_role_of_user() IS NOT NULL));
create policy "update money users" on public.categories for UPDATE to authenticated
  using (is_money_user())
  with check (is_money_user());
create policy "delete partners only" on public.company_settings for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert money users" on public.company_settings for INSERT to authenticated
  with check (is_money_user());
create policy "read any user" on public.company_settings for SELECT to authenticated
  using ((current_role_of_user() IS NOT NULL));
create policy "update money users" on public.company_settings for UPDATE to authenticated
  using (is_money_user())
  with check (is_money_user());
create policy "delete activities partners" on public.customer_activities for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert activities" on public.customer_activities for INSERT to authenticated
  with check (((created_by = ( SELECT auth.uid() AS uid)) AND (is_money_user() OR (is_sales_user() AND owns_customer(customer_id)))));
create policy "read activities" on public.customer_activities for SELECT to authenticated
  using ((is_money_user() OR (is_sales_user() AND owns_customer(customer_id))));
create policy "delete partners only" on public.customers for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert customers" on public.customers for INSERT to authenticated
  with check ((is_money_user() OR (is_sales_user() AND (assigned_to = ( SELECT auth.uid() AS uid)))));
create policy "read customers" on public.customers for SELECT to authenticated
  using ((is_money_user() OR (is_sales_user() AND (assigned_to = ( SELECT auth.uid() AS uid)))));
create policy "update customers" on public.customers for UPDATE to authenticated
  using ((is_money_user() OR (is_sales_user() AND (assigned_to = ( SELECT auth.uid() AS uid)))))
  with check ((is_money_user() OR (is_sales_user() AND (assigned_to = ( SELECT auth.uid() AS uid)))));
create policy "delete partners only" on public.employees for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert money users" on public.employees for INSERT to authenticated
  with check (is_money_user());
create policy "read money users" on public.employees for SELECT to authenticated
  using (is_money_user());
create policy "update money users" on public.employees for UPDATE to authenticated
  using (is_money_user())
  with check (is_money_user());
create policy "delete partners only" on public.expenses for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert money users" on public.expenses for INSERT to authenticated
  with check (is_money_user());
create policy "read money users" on public.expenses for SELECT to authenticated
  using (is_money_user());
create policy "update money users" on public.expenses for UPDATE to authenticated
  using (is_money_user())
  with check (is_money_user());
create policy "delete partners only" on public.inventory_items for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert money users" on public.inventory_items for INSERT to authenticated
  with check (is_money_user());
create policy "read money users" on public.inventory_items for SELECT to authenticated
  using (is_money_user());
create policy "update money users" on public.inventory_items for UPDATE to authenticated
  using (is_money_user())
  with check (is_money_user());
create policy "delete partners only" on public.order_attachments for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert attachments" on public.order_attachments for INSERT to authenticated
  with check ((is_money_user() OR (is_sales_user() AND owns_order(order_id))));
create policy "read attachments" on public.order_attachments for SELECT to authenticated
  using ((is_money_user() OR (is_sales_user() AND owns_order(order_id))));
create policy "update money users" on public.order_attachments for UPDATE to authenticated
  using (is_money_user())
  with check (is_money_user());
create policy "delete partners only" on public.order_materials for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert money users" on public.order_materials for INSERT to authenticated
  with check (is_money_user());
create policy "read money users" on public.order_materials for SELECT to authenticated
  using (is_money_user());
create policy "update money users" on public.order_materials for UPDATE to authenticated
  using (is_money_user())
  with check (is_money_user());
create policy "delete partners only" on public.order_status_history for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert history" on public.order_status_history for INSERT to authenticated
  with check ((is_money_user() OR (is_sales_user() AND owns_order(order_id) AND (status = 'quotation'::text))));
create policy "read history" on public.order_status_history for SELECT to authenticated
  using ((is_money_user() OR (is_sales_user() AND owns_order(order_id))));
create policy "update money users" on public.order_status_history for UPDATE to authenticated
  using (is_money_user())
  with check (is_money_user());
create policy "delete partners only" on public.orders for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert orders" on public.orders for INSERT to authenticated
  with check ((is_money_user() OR (is_sales_user() AND owns_customer(customer_id) AND (status = 'quotation'::text))));
create policy "read orders" on public.orders for SELECT to authenticated
  using ((is_money_user() OR (is_sales_user() AND owns_customer(customer_id))));
create policy "update orders" on public.orders for UPDATE to authenticated
  using ((is_money_user() OR (is_sales_user() AND owns_customer(customer_id) AND (status = 'quotation'::text))))
  with check ((is_money_user() OR (is_sales_user() AND owns_customer(customer_id) AND (status = 'quotation'::text))));
create policy "delete partners only" on public.payments for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert payments" on public.payments for INSERT to authenticated
  with check ((is_money_user() OR (is_sales_user() AND owns_order(order_id) AND (status = 'pending'::text) AND (account_id IS NULL) AND (reviewed_by IS NULL) AND (created_by = ( SELECT auth.uid() AS uid)))));
create policy "read payments" on public.payments for SELECT to authenticated
  using ((is_money_user() OR (is_sales_user() AND owns_order(order_id))));
create policy "update money users" on public.payments for UPDATE to authenticated
  using (is_money_user())
  with check (is_money_user());
create policy "delete partners only" on public.payroll_entries for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert money users" on public.payroll_entries for INSERT to authenticated
  with check (is_money_user());
create policy "read money users" on public.payroll_entries for SELECT to authenticated
  using (is_money_user());
create policy "update money users" on public.payroll_entries for UPDATE to authenticated
  using (is_money_user())
  with check (is_money_user());
create policy "profiles partners delete" on public.profiles for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "profiles read" on public.profiles for SELECT to authenticated
  using ((is_money_user() OR (id = ( SELECT auth.uid() AS uid))));
create policy "profiles update" on public.profiles for UPDATE to authenticated
  using (((current_role_of_user() = 'partner'::text) OR (id = ( SELECT auth.uid() AS uid))))
  with check (((current_role_of_user() = 'partner'::text) OR (id = ( SELECT auth.uid() AS uid))));
create policy "delete partners only" on public.purchase_attachments for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert money users" on public.purchase_attachments for INSERT to authenticated
  with check (is_money_user());
create policy "read money users" on public.purchase_attachments for SELECT to authenticated
  using (is_money_user());
create policy "update money users" on public.purchase_attachments for UPDATE to authenticated
  using (is_money_user())
  with check (is_money_user());
create policy "delete partners only" on public.purchase_items for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert money users" on public.purchase_items for INSERT to authenticated
  with check (is_money_user());
create policy "read money users" on public.purchase_items for SELECT to authenticated
  using (is_money_user());
create policy "update money users" on public.purchase_items for UPDATE to authenticated
  using (is_money_user())
  with check (is_money_user());
create policy "delete partners only" on public.purchases for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert money users" on public.purchases for INSERT to authenticated
  with check (is_money_user());
create policy "read money users" on public.purchases for SELECT to authenticated
  using (is_money_user());
create policy "update money users" on public.purchases for UPDATE to authenticated
  using (is_money_user())
  with check (is_money_user());
create policy "delete partners only" on public.stocktake_lines for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert money users" on public.stocktake_lines for INSERT to authenticated
  with check (is_money_user());
create policy "read money users" on public.stocktake_lines for SELECT to authenticated
  using (is_money_user());
create policy "update money users" on public.stocktake_lines for UPDATE to authenticated
  using (is_money_user())
  with check (is_money_user());
create policy "delete partners only" on public.stocktakes for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert money users" on public.stocktakes for INSERT to authenticated
  with check (is_money_user());
create policy "read money users" on public.stocktakes for SELECT to authenticated
  using (is_money_user());
create policy "update money users" on public.stocktakes for UPDATE to authenticated
  using (is_money_user())
  with check (is_money_user());
create policy "delete partners only" on public.supplier_payments for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert money users" on public.supplier_payments for INSERT to authenticated
  with check (is_money_user());
create policy "read money users" on public.supplier_payments for SELECT to authenticated
  using (is_money_user());
create policy "update money users" on public.supplier_payments for UPDATE to authenticated
  using (is_money_user())
  with check (is_money_user());
create policy "delete partners only" on public.suppliers for DELETE to authenticated
  using ((current_role_of_user() = 'partner'::text));
create policy "insert money users" on public.suppliers for INSERT to authenticated
  with check (is_money_user());
create policy "read money users" on public.suppliers for SELECT to authenticated
  using (is_money_user());
create policy "update money users" on public.suppliers for UPDATE to authenticated
  using (is_money_user())
  with check (is_money_user());
create policy "attachments delete partners only" on storage.objects for DELETE to authenticated
  using (((bucket_id = 'attachments'::text) AND (current_role_of_user() = 'partner'::text)));
create policy "attachments insert" on storage.objects for INSERT to authenticated
  with check (((bucket_id = 'attachments'::text) AND can_access_attachment(name)));
create policy "attachments read" on storage.objects for SELECT to authenticated
  using (((bucket_id = 'attachments'::text) AND can_access_attachment(name)));

-- ===== functions =====

CREATE OR REPLACE FUNCTION public.activity_advances_stage()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.type = 'inspection' then
    update public.customers set stage = 'inspection'
     where id = new.customer_id and stage = 'lead';
  end if;
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.add_purchase(p_supplier uuid, p_date date, p_total numeric, p_notes text, p_items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
end $function$
;
CREATE OR REPLACE FUNCTION public.advance_order_stage(p_order uuid, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r text := public.current_role_of_user();
begin
  if r is null or r = 'sales' then
    raise exception 'Not authorised';
  end if;
  if r = 'technician'
     and p_status not in ('in_production', 'ready_for_installation', 'installing', 'completed') then
    raise exception 'Technicians may only run production and installation';
  end if;
  update public.orders set
    status = p_status,
    production_started_at = case when p_status = 'in_production' then now() else production_started_at end,
    production_started_by = case when p_status = 'in_production' then auth.uid() else production_started_by end,
    production_ended_at = case when p_status = 'ready_for_installation' then now() else production_ended_at end,
    production_ended_by = case when p_status = 'ready_for_installation' then auth.uid() else production_ended_by end,
    installation_started_at = case when p_status = 'installing' then now() else installation_started_at end,
    installed_at = case when p_status = 'completed' then now() else installed_at end,
    installed_by = case when p_status = 'completed' then auth.uid() else installed_by end
  where id = p_order;
  insert into public.order_status_history (order_id, status, changed_by) values (p_order, p_status, auth.uid());
end $function$
;
CREATE OR REPLACE FUNCTION public.apply_stocktake(p_date date, p_note text, p_lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
end $function$
;
CREATE OR REPLACE FUNCTION public.assign_customer_no()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  new.customer_no := nextval('public.customer_no_seq');
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.assign_order_number()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  next_n int;
begin
  if new.number is not null and btrim(new.number) <> '' then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext('orders.number'));

  select coalesce(max((substring(number from '(\d+)\s*$'))::int), 0) + 1
    into next_n
    from public.orders;

  new.number := 'DOC-' || lpad(next_n::text, 4, '0');
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.assign_receipt_no()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.status = 'confirmed' and new.receipt_no is null then
    new.receipt_no := nextval('public.payment_receipt_seq');
  end if;
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.can_access_attachment(p_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case
    when public.is_money_user() then true
    when public.is_sales_user()
         and (storage.foldername(p_name))[1] = 'orders'
         and (storage.foldername(p_name))[2]
             ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then public.owns_order(((storage.foldername(p_name))[2])::uuid)
    else false
  end
$function$
;
CREATE OR REPLACE FUNCTION public.current_role_of_user()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select role from public.profiles where id = auth.uid()
$function$
;
CREATE OR REPLACE FUNCTION public.delete_purchase(p_purchase uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  r record;
begin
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
end $function$
;
CREATE OR REPLACE FUNCTION public.guard_customer_assignment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is not null
     and new.assigned_to is distinct from old.assigned_to
     and public.current_role_of_user() is distinct from 'partner' then
    raise exception 'ONLY_PARTNER_ASSIGNS';
  end if;
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.guard_customer_no()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if new.customer_no is distinct from old.customer_no then
    raise exception 'Customer numbers cannot be changed';
  end if;
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.guard_order_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if exists (select 1 from public.order_materials where order_id = old.id) then
    raise exception 'ORDER_HAS_MATERIALS';
  end if;
  if exists (select 1 from public.purchase_items where order_id = old.id)
     or exists (select 1 from public.expenses where order_id = old.id) then
    raise exception 'ORDER_HAS_COSTS';
  end if;
  return old;
end $function$
;
CREATE OR REPLACE FUNCTION public.guard_profile_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then
    return new;
  end if;
  if new.id is distinct from old.id then
    raise exception 'Profile id cannot change';
  end if;
  if public.current_role_of_user() is distinct from 'partner'
     and (new.role is distinct from old.role
          or new.email is distinct from old.email
          or new.created_at is distinct from old.created_at) then
    raise exception 'Only a partner can change roles';
  end if;
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.guard_receipt_no()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if old.receipt_no is not null and new.receipt_no is distinct from old.receipt_no then
    raise exception 'Receipt numbers cannot be changed';
  end if;
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.is_money_user()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select public.current_role_of_user() in ('partner', 'accountant')
$function$
;
CREATE OR REPLACE FUNCTION public.is_sales_user()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select public.current_role_of_user() = 'sales'
$function$
;
CREATE OR REPLACE FUNCTION public.issue_material(p_order uuid, p_item uuid, p_quantity numeric, p_unit_cost numeric DEFAULT NULL::numeric, p_date date DEFAULT CURRENT_DATE, p_note text DEFAULT ''::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
end $function$
;
CREATE OR REPLACE FUNCTION public.order_advances_customer_stage()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.status in ('approved', 'in_production', 'ready_for_installation', 'installing', 'completed')
     and (tg_op = 'INSERT' or old.status = 'quotation') then
    update public.customers set stage = 'won'
     where id = new.customer_id and stage <> 'won';
  elsif tg_op = 'INSERT' and new.status = 'quotation' then
    update public.customers set stage = 'quoted'
     where id = new.customer_id and stage in ('lead', 'inspection');
  end if;
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.owns_customer(p_customer uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from public.customers where id = p_customer and assigned_to = auth.uid())
$function$
;
CREATE OR REPLACE FUNCTION public.owns_order(p_order uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from public.orders o join public.customers c on c.id = o.customer_id
                 where o.id = p_order and c.assigned_to = auth.uid())
$function$
;
CREATE OR REPLACE FUNCTION public.return_material(p_material uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  m record;
begin
  delete from public.order_materials where id = p_material
  returning item_id, quantity into m;
  if not found then
    raise exception 'Material not found';
  end if;
  update public.inventory_items set quantity = quantity + m.quantity where id = m.item_id;
end $function$
;
CREATE OR REPLACE FUNCTION public.review_payment(p_payment uuid, p_approve boolean, p_account uuid DEFAULT NULL::uuid, p_reason text DEFAULT ''::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  cur text;
begin
  if not public.is_money_user() then
    raise exception 'Only a partner or accountant can review payments';
  end if;

  select status into cur from public.payments where id = p_payment for update;
  if cur is null then
    raise exception 'Payment not found';
  end if;
  if cur <> 'pending' then
    raise exception 'This payment was already reviewed';
  end if;

  if p_approve then
    if p_account is null then
      raise exception 'Choose the account the money landed in';
    end if;
    update public.payments
       set status = 'confirmed', account_id = p_account,
           reviewed_by = auth.uid(), reviewed_at = now()
     where id = p_payment;
  else
    if coalesce(btrim(p_reason), '') = '' then
      raise exception 'A rejection needs a reason';
    end if;
    update public.payments
       set status = 'rejected', rejection_reason = btrim(p_reason),
           reviewed_by = auth.uid(), reviewed_at = now()
     where id = p_payment;
  end if;
end $function$
;
CREATE OR REPLACE FUNCTION public.stamp_customer_stage()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if new.stage is distinct from old.stage then
    new.stage_changed_at := now();
  end if;
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.write_audit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  o jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  n jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
begin
  if tg_op = 'UPDATE' and o = n then
    return new;
  end if;

  insert into public.audit_log (actor, actor_role, table_name, row_id, action, old_row, new_row)
  values (
    auth.uid(),
    public.current_role_of_user(),
    tg_table_name,
    coalesce((n->>'id'), (o->>'id'))::uuid,
    lower(tg_op),
    o,
    n
  );
  return coalesce(new, old);
end $function$
;

-- ===== views =====

create or replace view public.production_jobs as
 SELECT o.id,
    o.number,
    o.customer_id,
    c.name AS customer_name,
    c.mobile AS customer_mobile,
    o.date,
    o.item_count,
    o.total_area,
    o.status,
    o.notes,
    o.created_at,
    o.production_started_at,
    o.production_ended_at,
    o.installation_started_at,
    o.installed_at,
    c.address AS customer_address,
    c.customer_no
   FROM orders o
     JOIN customers c ON c.id = o.customer_id
  WHERE current_role_of_user() = ANY (ARRAY['partner'::text, 'accountant'::text, 'technician'::text]);

-- ===== triggers =====

CREATE TRIGGER audit AFTER INSERT OR DELETE OR UPDATE ON public.account_transfers FOR EACH ROW EXECUTE FUNCTION write_audit();
CREATE TRIGGER audit AFTER INSERT OR DELETE OR UPDATE ON public.accounts FOR EACH ROW EXECUTE FUNCTION write_audit();
CREATE TRIGGER audit AFTER INSERT OR DELETE OR UPDATE ON public.capital_movements FOR EACH ROW EXECUTE FUNCTION write_audit();
CREATE TRIGGER audit AFTER INSERT OR DELETE OR UPDATE ON public.cash_counts FOR EACH ROW EXECUTE FUNCTION write_audit();
CREATE TRIGGER activity_advances_stage AFTER INSERT ON public.customer_activities FOR EACH ROW EXECUTE FUNCTION activity_advances_stage();
CREATE TRIGGER audit AFTER INSERT OR DELETE OR UPDATE ON public.customer_activities FOR EACH ROW EXECUTE FUNCTION write_audit();
CREATE TRIGGER assign_customer_no BEFORE INSERT ON public.customers FOR EACH ROW EXECUTE FUNCTION assign_customer_no();
CREATE TRIGGER audit AFTER INSERT OR DELETE OR UPDATE ON public.customers FOR EACH ROW EXECUTE FUNCTION write_audit();
CREATE TRIGGER guard_customer_assignment BEFORE UPDATE ON public.customers FOR EACH ROW EXECUTE FUNCTION guard_customer_assignment();
CREATE TRIGGER guard_customer_no BEFORE UPDATE ON public.customers FOR EACH ROW EXECUTE FUNCTION guard_customer_no();
CREATE TRIGGER stamp_customer_stage BEFORE UPDATE OF stage ON public.customers FOR EACH ROW EXECUTE FUNCTION stamp_customer_stage();
CREATE TRIGGER audit AFTER INSERT OR DELETE OR UPDATE ON public.employees FOR EACH ROW EXECUTE FUNCTION write_audit();
CREATE TRIGGER audit AFTER INSERT OR DELETE OR UPDATE ON public.expenses FOR EACH ROW EXECUTE FUNCTION write_audit();
CREATE TRIGGER audit AFTER INSERT OR DELETE OR UPDATE ON public.inventory_items FOR EACH ROW EXECUTE FUNCTION write_audit();
CREATE TRIGGER audit AFTER INSERT OR DELETE OR UPDATE ON public.order_materials FOR EACH ROW EXECUTE FUNCTION write_audit();
CREATE TRIGGER assign_order_number BEFORE INSERT ON public.orders FOR EACH ROW EXECUTE FUNCTION assign_order_number();
CREATE TRIGGER audit AFTER INSERT OR DELETE OR UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION write_audit();
CREATE TRIGGER guard_order_delete BEFORE DELETE ON public.orders FOR EACH ROW EXECUTE FUNCTION guard_order_delete();
CREATE TRIGGER order_advances_customer_stage AFTER INSERT OR UPDATE OF status ON public.orders FOR EACH ROW EXECUTE FUNCTION order_advances_customer_stage();
CREATE TRIGGER assign_receipt_no BEFORE INSERT OR UPDATE OF status ON public.payments FOR EACH ROW EXECUTE FUNCTION assign_receipt_no();
CREATE TRIGGER audit AFTER INSERT OR DELETE OR UPDATE ON public.payments FOR EACH ROW EXECUTE FUNCTION write_audit();
CREATE TRIGGER guard_receipt_no BEFORE UPDATE ON public.payments FOR EACH ROW EXECUTE FUNCTION guard_receipt_no();
CREATE TRIGGER audit AFTER INSERT OR DELETE OR UPDATE ON public.payroll_entries FOR EACH ROW EXECUTE FUNCTION write_audit();
CREATE TRIGGER audit AFTER INSERT OR DELETE OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION write_audit();
CREATE TRIGGER guard_profile_update BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION guard_profile_update();
CREATE TRIGGER audit AFTER INSERT OR DELETE OR UPDATE ON public.purchase_items FOR EACH ROW EXECUTE FUNCTION write_audit();
CREATE TRIGGER audit AFTER INSERT OR DELETE OR UPDATE ON public.purchases FOR EACH ROW EXECUTE FUNCTION write_audit();
CREATE TRIGGER audit AFTER INSERT OR DELETE OR UPDATE ON public.stocktakes FOR EACH ROW EXECUTE FUNCTION write_audit();
CREATE TRIGGER audit AFTER INSERT OR DELETE OR UPDATE ON public.supplier_payments FOR EACH ROW EXECUTE FUNCTION write_audit();
