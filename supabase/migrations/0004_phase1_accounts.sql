-- uPVC Workshop Hub — Phase 1: Money visibility (treasury)
--
-- The core pain: Amir holds all the money across cash, his Vodafone wallet and
-- bank accounts, and the other partners cannot see any of it. This migration
-- gives every money movement a HOME (an account), so the app can answer:
--   "how much is in each pot right now, and where did it go?"
--
-- Rule of the system: no money moves without same-day logging.

-- ============ ACCOUNTS (the money pots) ============
create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null default 'cash'
    check (kind in ('cash', 'wallet', 'bank', 'other')),
  holder text not null default '',          -- who physically holds it (e.g. أمير)
  opening_balance numeric(14,2) not null default 0,
  opening_date date not null default current_date,
  active boolean not null default true,
  notes text not null default '',
  created_at timestamptz not null default now()
);

-- ============ EVERY MOVEMENT GETS AN ACCOUNT ============
-- Nullable on purpose: rows entered before Phase 1 have no account yet.
-- The treasury screen surfaces them as "unassigned" so they can be fixed.
alter table public.payments
  add column account_id uuid references public.accounts (id);
alter table public.supplier_payments
  add column account_id uuid references public.accounts (id);
alter table public.expenses
  add column account_id uuid references public.accounts (id);
alter table public.payroll_entries
  add column account_id uuid references public.accounts (id);

-- ============ TRANSFERS BETWEEN ACCOUNTS ============
-- Cash deposited into the bank, wallet cashed out, etc. `fee` is what the
-- transfer itself costs (wallet/bank charges) and leaves the SOURCE account.
create table public.account_transfers (
  id uuid primary key default gen_random_uuid(),
  from_account_id uuid not null references public.accounts (id),
  to_account_id uuid not null references public.accounts (id),
  amount numeric(14,2) not null check (amount > 0),
  fee numeric(14,2) not null default 0 check (fee >= 0),
  date date not null,
  note text not null default '',
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id),
  check (from_account_id <> to_account_id)
);

-- ============ PARTNER CAPITAL IN / DRAWINGS OUT ============
-- Money a partner puts INTO the business ('in') or takes OUT of it ('out').
-- Keeping this separate from expenses is what makes profit honest later.
create table public.capital_movements (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id),
  partner_name text not null default '',
  direction text not null check (direction in ('in', 'out')),
  amount numeric(14,2) not null check (amount > 0),
  date date not null,
  note text not null default '',
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id)
);

-- ============ ROW LEVEL SECURITY (same rules as Phase 0) ============
-- Everyone logged in reads everything; partners and the accountant can add and
-- edit; only partners can delete.
do $$
declare t text;
begin
  foreach t in array array['accounts', 'account_transfers', 'capital_movements']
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

-- Explicit grants (harmless if the default privileges from 0002 already cover them)
grant select, insert, update, delete
  on public.accounts, public.account_transfers, public.capital_movements
  to authenticated;

-- ============ INDEXES ============
create index on public.payments (account_id);
create index on public.supplier_payments (account_id);
create index on public.expenses (account_id);
create index on public.payroll_entries (account_id);
create index on public.account_transfers (from_account_id);
create index on public.account_transfers (to_account_id);
create index on public.capital_movements (account_id);

-- ============ STARTING ACCOUNTS ============
-- The three pots we already know about. Opening balances are 0 until the real
-- figures are counted — edit them from Treasury → Accounts once known.
insert into public.accounts (name, kind, holder, notes) values
  ('نقدية — أمير',            'cash',   'أمير', 'الكاش اللي في إيد أمير'),
  ('محفظة فودافون — أمير',    'wallet', 'أمير', 'محفظة فودافون كاش'),
  ('حساب بنكي #1',            'bank',   'أمير', 'يتم تحديث الاسم والرصيد الافتتاحي عند معرفتهما');
