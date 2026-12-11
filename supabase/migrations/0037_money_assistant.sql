-- Money assistant, phase 2: fixed monthly obligations, custody accounts and
-- material reservations.
--
-- 1. fixed_obligations: rent, asset installments (the car), subscriptions...
--    one row per obligation with its monthly amount and due day. Paying one is
--    an ordinary expense that names the obligation and the month it settles,
--    so the "can our cash cover what is due?" check knows what is still unpaid.
--    Salaries are NOT listed here: the app takes them from the employees.
-- 2. accounts.kind 'custody' (عهدة): money handed to a person to spend for the
--    business. Giving custody is a transfer into the person's custody account,
--    spending from it is an expense from that account, returning is a transfer
--    back. Its balance is what the person still holds.
-- 3. material_reservations: stock set aside for one job, so a second job does
--    not count the same stock. `requested` is what the job needs, `reserved`
--    what was available for it; the difference is short (to buy). A
--    reservation becomes an issue to the job (issue_reserved) and is dropped
--    when the job is completed, cancelled or rejected.
--
-- Money users (partner/accountant) only. Partners alone delete obligations.

-- ---------- 1. fixed obligations ----------

create table if not exists public.fixed_obligations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  kind text not null default 'other' check (kind in ('rent', 'installment', 'subscription', 'other')),
  amount numeric(14, 2) not null check (amount > 0),
  due_day integer not null default 1 check (due_day between 1 and 31),
  start_month text not null check (start_month ~ '^\d{4}-\d{2}$'),
  -- Last month due (an installment's last one); null = open-ended.
  end_month text check (end_month is null or end_month ~ '^\d{4}-\d{2}$'),
  category text not null default '',
  account_id uuid references public.accounts (id) on delete set null,
  active boolean not null default true,
  notes text not null default '',
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint fixed_obligations_months check (end_month is null or end_month >= start_month)
);

create index if not exists fixed_obligations_account_idx on public.fixed_obligations (account_id);
create index if not exists fixed_obligations_created_by_idx on public.fixed_obligations (created_by);

alter table public.expenses
  add column if not exists obligation_id uuid references public.fixed_obligations (id) on delete set null,
  add column if not exists obligation_month text
    check (obligation_month is null or obligation_month ~ '^\d{4}-\d{2}$');

create index if not exists expenses_obligation_idx on public.expenses (obligation_id, obligation_month);

alter table public.fixed_obligations enable row level security;
drop policy if exists "read money users" on public.fixed_obligations;
drop policy if exists "insert money users" on public.fixed_obligations;
drop policy if exists "update money users" on public.fixed_obligations;
drop policy if exists "delete partners only" on public.fixed_obligations;
create policy "read money users" on public.fixed_obligations for select to authenticated
  using (public.is_money_user());
create policy "insert money users" on public.fixed_obligations for insert to authenticated
  with check (public.is_money_user());
create policy "update money users" on public.fixed_obligations for update to authenticated
  using (public.is_money_user()) with check (public.is_money_user());
create policy "delete partners only" on public.fixed_obligations for delete to authenticated
  using (public.current_role_of_user() = 'partner');
grant select, insert, update, delete on public.fixed_obligations to authenticated;
drop trigger if exists audit on public.fixed_obligations;
create trigger audit after insert or update or delete on public.fixed_obligations
  for each row execute function public.write_audit();

-- ---------- 2. custody accounts ----------

alter table public.accounts drop constraint if exists accounts_kind_check;
alter table public.accounts add constraint accounts_kind_check
  check (kind in ('cash', 'wallet', 'bank', 'other', 'custody'));

-- ---------- 3. material reservations ----------

create table if not exists public.material_reservations (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  item_id uuid not null references public.inventory_items (id) on delete cascade,
  requested numeric(14, 3) not null check (requested > 0),
  reserved numeric(14, 3) not null default 0 check (reserved >= 0),
  note text not null default '',
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint material_reservations_within check (reserved <= requested),
  constraint material_reservations_one unique (order_id, item_id)
);

create index if not exists material_reservations_item_idx on public.material_reservations (item_id);
create index if not exists material_reservations_created_by_idx on public.material_reservations (created_by);

alter table public.material_reservations enable row level security;
drop policy if exists "read money users" on public.material_reservations;
drop policy if exists "insert money users" on public.material_reservations;
drop policy if exists "update money users" on public.material_reservations;
drop policy if exists "delete money users" on public.material_reservations;
create policy "read money users" on public.material_reservations for select to authenticated
  using (public.is_money_user());
create policy "insert money users" on public.material_reservations for insert to authenticated
  with check (public.is_money_user());
create policy "update money users" on public.material_reservations for update to authenticated
  using (public.is_money_user()) with check (public.is_money_user());
create policy "delete money users" on public.material_reservations for delete to authenticated
  using (public.is_money_user());
grant select, insert, update, delete on public.material_reservations to authenticated;
drop trigger if exists audit on public.material_reservations;
create trigger audit after insert or update or delete on public.material_reservations
  for each row execute function public.write_audit();

/**
 * Set what a job needs of one item and reserve as much of it as is free
 * (on hand minus what other jobs hold). Calling it again tops the
 * reservation up from stock that has arrived since. Returns the reserved
 * quantity. The item row is locked so two jobs cannot take the same stock.
 */
create or replace function public.reserve_material(p_order uuid, p_item uuid, p_requested numeric, p_note text default '')
returns numeric language plpgsql security invoker set search_path = public as $$
declare
  on_hand numeric;
  held numeric;
  got numeric;
begin
  if not public.is_money_user() then raise exception 'Not authorised'; end if;
  if p_requested is null or p_requested <= 0 then raise exception 'Quantity must be positive'; end if;
  select quantity into on_hand from public.inventory_items where id = p_item for update;
  if not found then raise exception 'Item not found'; end if;
  select coalesce(sum(reserved), 0) into held from public.material_reservations
    where item_id = p_item and order_id <> p_order;
  got := least(p_requested, greatest(0, on_hand - held));
  insert into public.material_reservations (order_id, item_id, requested, reserved, note)
  values (p_order, p_item, p_requested, got, coalesce(p_note, ''))
  on conflict (order_id, item_id) do update
    set requested = excluded.requested, reserved = excluded.reserved,
        note = case when excluded.note <> '' then excluded.note else material_reservations.note end,
        updated_at = now();
  return got;
end $$;

/**
 * Issue everything reserved for a job to it (stock leaves the shelf, cost
 * lands on the job) in one transaction. What was short stays as a
 * reservation with nothing reserved, so the job still shows as waiting.
 * Returns the number of items issued.
 */
create or replace function public.issue_reserved(p_order uuid, p_date date default current_date)
returns integer language plpgsql security invoker set search_path = public as $$
declare
  r record;
  n integer := 0;
begin
  if not public.is_money_user() then raise exception 'Not authorised'; end if;
  for r in select * from public.material_reservations where order_id = p_order and reserved > 0 for update loop
    perform public.issue_material(p_order, r.item_id, r.reserved, null, coalesce(p_date, current_date), 'من الحجز');
    if r.requested - r.reserved > 0 then
      update public.material_reservations
        set requested = r.requested - r.reserved, reserved = 0, updated_at = now() where id = r.id;
    else
      delete from public.material_reservations where id = r.id;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

revoke execute on function public.reserve_material(uuid, uuid, numeric, text) from public, anon;
revoke execute on function public.issue_reserved(uuid, date) from public, anon;
grant execute on function public.reserve_material(uuid, uuid, numeric, text) to authenticated;
grant execute on function public.issue_reserved(uuid, date) to authenticated;

-- A finished, cancelled or rejected job holds no stock.
create or replace function public.release_reservations_on_close()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('completed', 'cancelled', 'rejected') and new.status is distinct from old.status then
    delete from public.material_reservations where order_id = new.id;
  end if;
  return new;
end $$;
revoke execute on function public.release_reservations_on_close() from public, anon, authenticated;

drop trigger if exists release_reservations on public.orders;
create trigger release_reservations after update of status on public.orders
  for each row execute function public.release_reservations_on_close();
