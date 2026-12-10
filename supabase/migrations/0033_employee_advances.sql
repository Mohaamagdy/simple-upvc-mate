-- Employee advances (سلف الموظفين).
--
-- An advance is money handed to an employee from a treasury account (or, for
-- one taken before go-live, an opening balance with no account). It comes back
-- one of two ways:
--   * salary  — an installment is deducted on the payroll row. The amount sits
--               in payroll_entries.advance_deduction; the employee's salary
--               advances are settled oldest first from those deductions.
--   * cash    — the employee pays back into an account (advance_repayments).
-- Partial cash repayments are allowed. No caps (business decision).
--
-- Money users (partner/accountant) only. Partners alone delete.

create sequence if not exists public.employee_advance_seq;

create table if not exists public.employee_advances (
  id uuid primary key default gen_random_uuid(),
  advance_no bigint not null unique default nextval('public.employee_advance_seq'),
  date date not null default current_date,
  employee_id uuid not null references public.employees (id) on delete restrict,
  amount numeric(14, 2) not null check (amount > 0),
  reason text not null default '',
  repay_method text not null check (repay_method in ('salary', 'cash')),
  installment numeric(14, 2) check (installment is null or installment > 0),
  start_month text check (start_month is null or start_month ~ '^\d{4}-\d{2}$'),
  account_id uuid references public.accounts (id) on delete restrict,
  -- Taken before the system: no money leaves a treasury account today.
  is_opening boolean not null default false,
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint employee_advances_salary_plan
    check (repay_method = 'cash' or (installment is not null and start_month is not null)),
  constraint employee_advances_source
    check ((is_opening and account_id is null) or (not is_opening and account_id is not null))
);

alter sequence public.employee_advance_seq owned by public.employee_advances.advance_no;

create index if not exists employee_advances_employee_idx on public.employee_advances (employee_id, date);
create index if not exists employee_advances_account_idx on public.employee_advances (account_id);
create index if not exists employee_advances_created_by_idx on public.employee_advances (created_by);

create table if not exists public.advance_repayments (
  id uuid primary key default gen_random_uuid(),
  advance_id uuid not null references public.employee_advances (id) on delete restrict,
  date date not null default current_date,
  amount numeric(14, 2) not null check (amount > 0),
  account_id uuid not null references public.accounts (id) on delete restrict,
  note text not null default '',
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists advance_repayments_advance_idx on public.advance_repayments (advance_id);
create index if not exists advance_repayments_account_idx on public.advance_repayments (account_id);
create index if not exists advance_repayments_created_by_idx on public.advance_repayments (created_by);

-- The installment taken from this month's salary toward the employee's advances.
alter table public.payroll_entries
  add column if not exists advance_deduction numeric(14, 2) not null default 0
  check (advance_deduction >= 0);

-- ---------- RLS ----------
do $$
declare t text;
begin
  foreach t in array array['employee_advances', 'advance_repayments']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "read money users" on public.%I', t);
    execute format('drop policy if exists "insert money users" on public.%I', t);
    execute format('drop policy if exists "update money users" on public.%I', t);
    execute format('drop policy if exists "delete partners only" on public.%I', t);
    execute format('create policy "read money users" on public.%I for select to authenticated
      using (public.is_money_user())', t);
    execute format('create policy "insert money users" on public.%I for insert to authenticated
      with check (public.is_money_user())', t);
    execute format('create policy "update money users" on public.%I for update to authenticated
      using (public.is_money_user()) with check (public.is_money_user())', t);
    execute format('create policy "delete partners only" on public.%I for delete to authenticated
      using (public.current_role_of_user() = ''partner'')', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop trigger if exists audit on public.%I', t);
    execute format('create trigger audit after insert or update or delete on public.%I
      for each row execute function public.write_audit()', t);
  end loop;
end $$;

grant usage on sequence public.employee_advance_seq to authenticated;

-- Nobody renumbers an advance.
create or replace function public.guard_advance_no()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.advance_no is distinct from old.advance_no then
    raise exception 'Advance numbers cannot be changed';
  end if;
  return new;
end $$;

revoke execute on function public.guard_advance_no() from public, anon, authenticated;

drop trigger if exists guard_advance_no on public.employee_advances;
create trigger guard_advance_no
  before update on public.employee_advances
  for each row execute function public.guard_advance_no();
