-- A simple CRM on top of customers.
--
-- * Every customer has ONE owner (assigned_to). New customers belong to whoever
--   created them; only a partner can hand a customer to someone else. When that
--   happens the previous salesperson loses sight of the customer AND of its
--   orders, payments and files — everything follows assigned_to.
-- * A pipeline stage: lead -> inspection -> quoted -> negotiating -> won | lost
--   (lost needs a reason). Creating an order moves an early lead to "quoted";
--   approving an order marks the customer "won".
-- * A next action (call / visit / inspection / whatsapp) with a date, which
--   drives the follow-up alerts.
-- * An activity log per customer. Activities are never edited; only a partner
--   may delete one, and that is recorded in audit_log.

-- ---------- customers: CRM columns ----------
alter table public.customers
  add column if not exists assigned_to uuid default auth.uid()
    references public.profiles (id) on delete set null,
  add column if not exists stage text not null default 'lead',
  add column if not exists lost_reason text not null default '',
  add column if not exists next_action_type text,
  add column if not exists next_action_date date;

alter table public.customers drop constraint if exists customers_stage_check;
alter table public.customers add constraint customers_stage_check
  check (stage in ('lead', 'inspection', 'quoted', 'negotiating', 'won', 'lost'));

alter table public.customers drop constraint if exists customers_lost_reason_check;
alter table public.customers add constraint customers_lost_reason_check
  check (stage <> 'lost' or btrim(lost_reason) <> '');

alter table public.customers drop constraint if exists customers_next_action_type_check;
alter table public.customers add constraint customers_next_action_type_check
  check (next_action_type is null or next_action_type in ('call', 'visit', 'inspection', 'whatsapp'));

create index if not exists customers_assigned_to_idx on public.customers (assigned_to);
create index if not exists customers_next_action_idx on public.customers (next_action_date)
  where next_action_date is not null;

-- Existing customers: the salesperson who created one owns it; the rest stay
-- unassigned (visible to partners and the accountant only).
update public.customers set assigned_to = created_by
 where assigned_to is null and created_by is not null;

-- Existing customers: a stage that matches their orders.
update public.customers c set stage = 'won'
 where exists (select 1 from public.orders o where o.customer_id = c.id
               and o.status in ('approved', 'in_production', 'ready_for_installation', 'installing', 'completed'));
update public.customers c set stage = 'quoted'
 where stage = 'lead'
   and exists (select 1 from public.orders o where o.customer_id = c.id and o.status = 'quotation');

-- ---------- ownership now means assigned_to ----------
create or replace function public.owns_customer(p_customer uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.customers where id = p_customer and assigned_to = auth.uid())
$$;

create or replace function public.owns_order(p_order uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.orders o join public.customers c on c.id = o.customer_id
                 where o.id = p_order and c.assigned_to = auth.uid())
$$;

drop policy if exists "read customers" on public.customers;
drop policy if exists "update customers" on public.customers;
drop policy if exists "insert customers" on public.customers;

create policy "read customers" on public.customers for select to authenticated
  using (public.is_money_user() or (public.is_sales_user() and assigned_to = (select auth.uid())));
create policy "update customers" on public.customers for update to authenticated
  using (public.is_money_user() or (public.is_sales_user() and assigned_to = (select auth.uid())))
  with check (public.is_money_user() or (public.is_sales_user() and assigned_to = (select auth.uid())));
create policy "insert customers" on public.customers for insert to authenticated
  with check (public.is_money_user() or (public.is_sales_user() and assigned_to = (select auth.uid())));

-- Only a partner may change who owns a customer.
create or replace function public.guard_customer_assignment()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null
     and new.assigned_to is distinct from old.assigned_to
     and public.current_role_of_user() is distinct from 'partner' then
    raise exception 'ONLY_PARTNER_ASSIGNS';
  end if;
  return new;
end $$;

drop trigger if exists guard_customer_assignment on public.customers;
create trigger guard_customer_assignment
  before update on public.customers
  for each row execute function public.guard_customer_assignment();

-- ---------- activity log ----------
create table if not exists public.customer_activities (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  type text not null check (type in ('call', 'visit', 'inspection', 'whatsapp', 'note')),
  note text not null default '',
  at timestamptz not null default now(),
  created_by uuid default auth.uid() references public.profiles (id) on delete set null
);

create index if not exists customer_activities_customer_idx on public.customer_activities (customer_id, at desc);
create index if not exists customer_activities_created_by_idx on public.customer_activities (created_by);

alter table public.customer_activities enable row level security;

drop policy if exists "read activities" on public.customer_activities;
drop policy if exists "insert activities" on public.customer_activities;
drop policy if exists "delete activities partners" on public.customer_activities;

create policy "read activities" on public.customer_activities for select to authenticated
  using (public.is_money_user() or (public.is_sales_user() and public.owns_customer(customer_id)));
create policy "insert activities" on public.customer_activities for insert to authenticated
  with check (created_by = (select auth.uid())
              and (public.is_money_user() or (public.is_sales_user() and public.owns_customer(customer_id))));
create policy "delete activities partners" on public.customer_activities for delete to authenticated
  using (public.current_role_of_user() = 'partner');

grant select, insert, delete on public.customer_activities to authenticated;

-- An inspection logged on a fresh lead moves it to "inspection".
create or replace function public.activity_advances_stage()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.type = 'inspection' then
    update public.customers set stage = 'inspection'
     where id = new.customer_id and stage = 'lead';
  end if;
  return new;
end $$;

drop trigger if exists activity_advances_stage on public.customer_activities;
create trigger activity_advances_stage
  after insert on public.customer_activities
  for each row execute function public.activity_advances_stage();

-- ---------- orders move the customer along ----------
create or replace function public.order_advances_customer_stage()
returns trigger language plpgsql security definer set search_path = public as $$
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
end $$;

drop trigger if exists order_advances_customer_stage on public.orders;
create trigger order_advances_customer_stage
  after insert or update of status on public.orders
  for each row execute function public.order_advances_customer_stage();

-- ---------- audit ----------
drop trigger if exists audit on public.customers;
create trigger audit after insert or update or delete on public.customers
  for each row execute function public.write_audit();
drop trigger if exists audit on public.customer_activities;
create trigger audit after insert or update or delete on public.customer_activities
  for each row execute function public.write_audit();

-- ---------- grants ----------
revoke execute on function public.guard_customer_assignment() from public, anon, authenticated;
revoke execute on function public.activity_advances_stage() from public, anon, authenticated;
revoke execute on function public.order_advances_customer_stage() from public, anon, authenticated;
