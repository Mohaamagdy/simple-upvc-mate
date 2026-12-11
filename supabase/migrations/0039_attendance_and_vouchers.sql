-- 0039: keep the fingerprint data, split salaries, number every voucher.
--
-- 1. attendance_days: the fingerprint sheet as the accountant saved it (after
--    adding the times sent over WhatsApp), one row per employee per day. A
--    month can be reopened, reprinted and analysed without the device file.
--    Re-saving a month replaces that employee's days for it.
-- 2. payroll_entries gets the breakdown behind bonus/deduction: overtime and
--    lateness (minutes and money), the accountant's own deduction and the
--    days present. bonus/deduction keep their meaning (net = salary + bonus -
--    deduction - advance_deduction), so nothing that reads them changes.
-- 3. A serial number per kind of paper (not one for everything):
--      expenses           -> expense voucher   (إذن صرف)
--      supplier_payments  -> supplier voucher  (إذن صرف مورد); the parts of one
--                            payment spread over several invoices share it
--                            through batch_id
--      payroll_entries    -> salary receipt    (إيصال مرتب), once paid
--      account_transfers  -> custody receipt   (إيصال عهدة), only to/from a
--                            custody account
--    Customer receipts and advance forms keep their existing numbers. Existing
--    rows are numbered by date, so a reprint always shows the same number.
--
-- Money users (partner/accountant) only, like the rest of the money tables.

-- ---------- 1. attendance days ----------

create table if not exists public.attendance_days (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete cascade,
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  date date not null,
  day_type text not null default 'work' check (day_type in ('work', 'weekend', 'holiday')),
  in_min integer check (in_min is null or in_min between 0 and 1439),
  out_min integer check (out_min is null or out_min between 0 and 1439),
  late_min integer not null default 0 check (late_min >= 0),
  ot_min integer not null default 0 check (ot_min >= 0),
  status text not null default 'ok' check (status in ('ok', 'absent', 'needsInfo', 'off')),
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (employee_id, date)
);

create index if not exists attendance_days_month_idx on public.attendance_days (month);
create index if not exists attendance_days_created_by_idx on public.attendance_days (created_by);

alter table public.attendance_days enable row level security;
drop policy if exists "read money users" on public.attendance_days;
drop policy if exists "insert money users" on public.attendance_days;
drop policy if exists "update money users" on public.attendance_days;
drop policy if exists "delete money users" on public.attendance_days;
create policy "read money users" on public.attendance_days for select to authenticated
  using (public.is_money_user());
create policy "insert money users" on public.attendance_days for insert to authenticated
  with check (public.is_money_user());
create policy "update money users" on public.attendance_days for update to authenticated
  using (public.is_money_user()) with check (public.is_money_user());
-- Re-saving a month replaces its days, so the accountant may delete them too.
create policy "delete money users" on public.attendance_days for delete to authenticated
  using (public.is_money_user());
grant select, insert, update, delete on public.attendance_days to authenticated;

-- ---------- 2. salary breakdown ----------

alter table public.payroll_entries
  add column if not exists from_attendance boolean not null default false,
  add column if not exists days_present integer,
  add column if not exists ot_min integer not null default 0,
  add column if not exists ot_amount numeric(14, 2) not null default 0,
  add column if not exists late_min integer not null default 0,
  add column if not exists late_amount numeric(14, 2) not null default 0,
  add column if not exists other_deduction numeric(14, 2) not null default 0;

-- ---------- 3. voucher numbers ----------

create sequence if not exists public.expense_voucher_seq;
create sequence if not exists public.supplier_voucher_seq;
create sequence if not exists public.salary_voucher_seq;
create sequence if not exists public.custody_voucher_seq;
grant usage on sequence public.expense_voucher_seq, public.supplier_voucher_seq,
  public.salary_voucher_seq, public.custody_voucher_seq to authenticated;

alter table public.expenses add column if not exists voucher_no bigint;
alter table public.supplier_payments
  add column if not exists voucher_no bigint,
  add column if not exists batch_id uuid;
alter table public.payroll_entries add column if not exists voucher_no bigint;
alter table public.account_transfers add column if not exists voucher_no bigint;

-- Existing rows, by date.
update public.expenses e set voucher_no = x.n
  from (select id, row_number() over (order by date, created_at, id) n from public.expenses) x
 where e.id = x.id and e.voucher_no is null;
update public.supplier_payments p set voucher_no = x.n
  from (select id, row_number() over (order by date, created_at, id) n from public.supplier_payments) x
 where p.id = x.id and p.voucher_no is null;
update public.payroll_entries p set voucher_no = x.n
  from (select id, row_number() over (order by paid_at, created_at, id) n
          from public.payroll_entries where paid_at is not null) x
 where p.id = x.id and p.voucher_no is null;
update public.account_transfers t set voucher_no = x.n
  from (select t2.id, row_number() over (order by t2.date, t2.created_at, t2.id) n
          from public.account_transfers t2
         where exists (select 1 from public.accounts a
                        where a.id in (t2.from_account_id, t2.to_account_id) and a.kind = 'custody')) x
 where t.id = x.id and t.voucher_no is null;

select setval('public.expense_voucher_seq', coalesce((select max(voucher_no) from public.expenses), 0) + 1, false);
select setval('public.supplier_voucher_seq', coalesce((select max(voucher_no) from public.supplier_payments), 0) + 1, false);
select setval('public.salary_voucher_seq', coalesce((select max(voucher_no) from public.payroll_entries), 0) + 1, false);
select setval('public.custody_voucher_seq', coalesce((select max(voucher_no) from public.account_transfers), 0) + 1, false);

create unique index if not exists expenses_voucher_no_key on public.expenses (voucher_no);
create index if not exists supplier_payments_voucher_no_idx on public.supplier_payments (voucher_no);
create index if not exists supplier_payments_batch_idx on public.supplier_payments (batch_id);
create unique index if not exists payroll_entries_voucher_no_key on public.payroll_entries (voucher_no);
create unique index if not exists account_transfers_voucher_no_key on public.account_transfers (voucher_no);

create or replace function public.assign_expense_voucher()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.voucher_no is null then
    new.voucher_no := nextval('public.expense_voucher_seq');
  end if;
  return new;
end $$;

create or replace function public.assign_supplier_voucher()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.voucher_no is null and new.batch_id is not null then
    select voucher_no into new.voucher_no
      from public.supplier_payments
     where batch_id = new.batch_id and voucher_no is not null
     limit 1;
  end if;
  if new.voucher_no is null then
    new.voucher_no := nextval('public.supplier_voucher_seq');
  end if;
  return new;
end $$;

create or replace function public.assign_salary_voucher()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.paid_at is not null and new.voucher_no is null then
    new.voucher_no := nextval('public.salary_voucher_seq');
  end if;
  return new;
end $$;

create or replace function public.assign_custody_voucher()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.voucher_no is null and exists (
       select 1 from public.accounts
        where id in (new.from_account_id, new.to_account_id) and kind = 'custody') then
    new.voucher_no := nextval('public.custody_voucher_seq');
  end if;
  return new;
end $$;

revoke execute on function public.assign_expense_voucher(), public.assign_supplier_voucher(),
  public.assign_salary_voucher(), public.assign_custody_voucher() from public, anon, authenticated;

drop trigger if exists expense_voucher on public.expenses;
create trigger expense_voucher before insert on public.expenses
  for each row execute function public.assign_expense_voucher();
drop trigger if exists supplier_voucher on public.supplier_payments;
create trigger supplier_voucher before insert on public.supplier_payments
  for each row execute function public.assign_supplier_voucher();
drop trigger if exists salary_voucher on public.payroll_entries;
create trigger salary_voucher before insert or update of paid_at on public.payroll_entries
  for each row execute function public.assign_salary_voucher();
drop trigger if exists custody_voucher on public.account_transfers;
create trigger custody_voucher before insert on public.account_transfers
  for each row execute function public.assign_custody_voucher();
