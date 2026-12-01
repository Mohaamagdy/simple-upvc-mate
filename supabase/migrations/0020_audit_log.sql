-- An append-only record of every change to money, orders and stock.
--
-- The point of the app is that the partners can all see where the money went.
-- Until now an amount could be edited or a payment deleted with no trace.
-- From here, every INSERT / UPDATE / DELETE on the tables below writes one row:
-- who, when, which table and row, and the row before and after.
--
-- Nobody can write to audit_log directly, nor change or delete it — not even
-- a partner. Only the trigger (security definer) inserts. Partners can read.

create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor uuid,                -- auth.uid(); null = system / service role
  actor_role text,           -- the actor's role at that moment
  table_name text not null,
  row_id uuid,
  action text not null check (action in ('insert', 'update', 'delete')),
  old_row jsonb,
  new_row jsonb
);

create index if not exists audit_log_at_idx on public.audit_log (at desc);
create index if not exists audit_log_table_row_idx on public.audit_log (table_name, row_id);
create index if not exists audit_log_actor_idx on public.audit_log (actor);

alter table public.audit_log enable row level security;

drop policy if exists "audit partners read" on public.audit_log;
create policy "audit partners read" on public.audit_log
  for select to authenticated
  using (public.current_role_of_user() = 'partner');

-- Read only, for everyone. No insert/update/delete policy exists, and the
-- table privileges are taken away too, so it cannot be tampered with via API.
revoke all on public.audit_log from anon, authenticated;
grant select on public.audit_log to authenticated;

create or replace function public.write_audit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  o jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  n jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
begin
  -- An UPDATE that changed nothing is not worth a row.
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
end $$;

revoke execute on function public.write_audit() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array[
    'orders', 'payments', 'expenses', 'supplier_payments', 'payroll_entries',
    'accounts', 'account_transfers', 'capital_movements',
    'purchases', 'purchase_items', 'inventory_items', 'order_materials',
    'stocktakes', 'employees', 'profiles']
  loop
    execute format('drop trigger if exists audit on public.%I', t);
    execute format('create trigger audit after insert or update or delete on public.%I
      for each row execute function public.write_audit()', t);
  end loop;
end $$;

-- "Who recorded this?" on the money tables that didn't say yet.
-- Existing rows stay null (unknown); every new row gets its author.
alter table public.expenses
  add column if not exists created_by uuid default auth.uid() references public.profiles (id);
alter table public.supplier_payments
  add column if not exists created_by uuid default auth.uid() references public.profiles (id);
alter table public.payroll_entries
  add column if not exists created_by uuid default auth.uid() references public.profiles (id);
alter table public.purchases
  add column if not exists created_by uuid default auth.uid() references public.profiles (id);

create index if not exists expenses_created_by_idx on public.expenses (created_by);
create index if not exists supplier_payments_created_by_idx on public.supplier_payments (created_by);
create index if not exists payroll_entries_created_by_idx on public.payroll_entries (created_by);
create index if not exists purchases_created_by_idx on public.purchases (created_by);

-- Deleting a login must not be blocked by the records they authored: the
-- author link falls back to null there, while audit_log keeps their id.
do $$
declare r record;
begin
  for r in
    select c.conrelid::regclass as tbl, c.conname, a.attname
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f'
       and c.confrelid = 'public.profiles'::regclass
       and c.conrelid in ('public.payments'::regclass, 'public.expenses'::regclass,
                          'public.supplier_payments'::regclass, 'public.payroll_entries'::regclass,
                          'public.purchases'::regclass)
       and a.attname in ('created_by', 'reviewed_by')
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
    execute format('alter table %s add constraint %I foreign key (%I) references public.profiles (id) on delete set null',
                   r.tbl, r.conname, r.attname);
  end loop;
end $$;
