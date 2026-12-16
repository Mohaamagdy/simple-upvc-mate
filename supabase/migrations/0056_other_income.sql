-- 0056: other income (إيرادات أخرى) — money in that is not a sale: scrap sold
-- by the ton, or anything else. It raises the account's balance and the net
-- profit (below the operating profit), never the sales.
--
-- Same rules as expenses: partners and the accountant record and edit, only
-- partners delete; a voucher number on insert; nothing in a closed month; every
-- change in the audit log.

create sequence if not exists public.other_income_voucher_seq;
-- Users take the next number through the trigger (as the other voucher sequences).
grant usage on sequence public.other_income_voucher_seq to authenticated;

create table if not exists public.other_income (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  kind text not null default 'scrap' check (kind in ('scrap', 'other')),
  amount numeric(14, 2) not null check (amount > 0),
  -- Scrap: how many tons and the price per ton (optional; the app fills the amount from them).
  tons numeric(12, 3) check (tons is null or tons > 0),
  price_per_ton numeric(14, 2) check (price_per_ton is null or price_per_ton >= 0),
  account_id uuid not null references public.accounts (id),
  note text not null default '',
  voucher_no bigint,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create index if not exists other_income_date_idx on public.other_income (date);

create or replace function public.assign_other_income_voucher()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.voucher_no is null then
    new.voucher_no := nextval('public.other_income_voucher_seq');
  end if;
  return new;
end $$;

drop trigger if exists other_income_voucher on public.other_income;
create trigger other_income_voucher before insert on public.other_income
  for each row execute function public.assign_other_income_voucher();

drop trigger if exists guard_closed_period on public.other_income;
create trigger guard_closed_period before insert or update or delete on public.other_income
  for each row execute function public.guard_closed_period('date');

drop trigger if exists audit on public.other_income;
create trigger audit after insert or update or delete on public.other_income
  for each row execute function public.write_audit();

alter table public.other_income enable row level security;

drop policy if exists "read money users" on public.other_income;
create policy "read money users" on public.other_income
  for select to authenticated using (public.is_money_user());

drop policy if exists "insert money users" on public.other_income;
create policy "insert money users" on public.other_income
  for insert to authenticated with check (public.is_money_user());

drop policy if exists "update money users" on public.other_income;
create policy "update money users" on public.other_income
  for update to authenticated using (public.is_money_user()) with check (public.is_money_user());

drop policy if exists "delete partners only" on public.other_income;
create policy "delete partners only" on public.other_income
  for delete to authenticated using (public.current_role_of_user() = 'partner');
