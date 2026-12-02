-- Cash count: is the money really there?
--
-- The treasury shows the RECORDED balance of each account. A count is someone
-- physically counting the cash (or reading the bank / wallet balance) and
-- writing the number down. The counted amount wins — like a stocktake — and
-- the difference from what the app expected is kept beside it, so a shortage
-- is never absorbed in silence: it shows in the account's ledger and in P&L.
--
-- Counts are never edited. Only a partner can delete one (logged in audit_log).

create table if not exists public.cash_counts (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id) on delete restrict,
  date date not null default current_date,
  counted numeric(14, 2) not null check (counted >= 0),
  -- What the app said the balance was at the moment of counting.
  system_balance numeric(14, 2) not null,
  note text not null default '',
  counted_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  -- A difference must be explained.
  constraint cash_counts_explain_difference
    check (counted = system_balance or btrim(note) <> '')
);

create index if not exists cash_counts_account_idx on public.cash_counts (account_id, date desc);
create index if not exists cash_counts_counted_by_idx on public.cash_counts (counted_by);

alter table public.cash_counts enable row level security;

drop policy if exists "read money users" on public.cash_counts;
drop policy if exists "insert money users" on public.cash_counts;
drop policy if exists "delete partners only" on public.cash_counts;

create policy "read money users" on public.cash_counts for select to authenticated
  using (public.is_money_user());
create policy "insert money users" on public.cash_counts for insert to authenticated
  with check (public.is_money_user() and counted_by = (select auth.uid()));
create policy "delete partners only" on public.cash_counts for delete to authenticated
  using (public.current_role_of_user() = 'partner');

grant select, insert, delete on public.cash_counts to authenticated;

drop trigger if exists audit on public.cash_counts;
create trigger audit after insert or update or delete on public.cash_counts
  for each row execute function public.write_audit();
