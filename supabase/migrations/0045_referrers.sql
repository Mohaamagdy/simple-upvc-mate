-- Engineers and design offices who bring us customers (0045). They take no
-- commission (they are quoted a lower price and resell); we only need to know,
-- for every customer, whose customer it is.
create table if not exists public.referrers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  kind text not null default 'engineer' check (kind in ('engineer', 'office')),
  phone text not null default '',
  notes text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists referrers_name_uq on public.referrers (lower(btrim(name)));

alter table public.referrers enable row level security;
drop policy if exists "read staff" on public.referrers;
drop policy if exists "insert staff" on public.referrers;
drop policy if exists "update money users" on public.referrers;
drop policy if exists "delete partners only" on public.referrers;
-- Sales pick them on their customers, so they read and add them too.
create policy "read staff" on public.referrers for select to authenticated
  using (public.is_money_user() or public.is_sales_user());
create policy "insert staff" on public.referrers for insert to authenticated
  with check (public.is_money_user() or public.is_sales_user());
create policy "update money users" on public.referrers for update to authenticated
  using (public.is_money_user()) with check (public.is_money_user());
create policy "delete partners only" on public.referrers for delete to authenticated
  using (public.current_role_of_user() = 'partner');
grant select, insert, update, delete on public.referrers to authenticated;
drop trigger if exists audit on public.referrers;
create trigger audit after insert or update or delete on public.referrers
  for each row execute function public.write_audit();

-- Deleting an engineer keeps the customers, they just lose the tag.
alter table public.customers
  add column if not exists referrer_id uuid references public.referrers (id) on delete set null;
create index if not exists customers_referrer_idx on public.customers (referrer_id);
