-- A third role: the shop-floor technician.
--
-- Can press Start/End on production. Cannot see money — not cash, not salaries,
-- not supplier prices, not what a job is worth. This is enforced HERE, in the
-- database. Hiding menu items in the UI would only be a suggestion: anyone with
-- a login and the browser console could read the tables directly.

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check
  check (role in ('partner', 'accountant', 'technician'));

create or replace function public.is_money_user()
returns boolean language sql stable security definer set search_path = public as $$
  select public.current_role_of_user() in ('partner', 'accountant')
$$;

-- Lock every money/HR/supplier table to partners + accountants.
do $$
declare t text;
begin
  foreach t in array array[
    'orders','order_status_history','order_attachments','order_materials',
    'payments','supplier_payments','expenses','employees','payroll_entries',
    'accounts','account_transfers','capital_movements',
    'purchases','purchase_items','purchase_attachments','suppliers',
    'inventory_items','stocktakes','stocktake_lines']
  loop
    execute format('drop policy if exists "read all" on public.%I', t);
    execute format('drop policy if exists "insert all" on public.%I', t);
    execute format('drop policy if exists "update all" on public.%I', t);
    execute format('create policy "read money users" on public.%I
      for select to authenticated using (public.is_money_user())', t);
    execute format('create policy "insert money users" on public.%I
      for insert to authenticated with check (public.is_money_user())', t);
    execute format('create policy "update money users" on public.%I
      for update to authenticated using (public.is_money_user())
      with check (public.is_money_user())', t);
  end loop;
end $$;

-- What the technician IS allowed to see: the job, minus every number that is
-- about money. No total, no paid, no material cost.
create or replace view public.production_jobs as
  select
    o.id,
    o.number,
    o.customer_id,
    c.name  as customer_name,
    c.mobile as customer_mobile,
    o.date,
    o.item_count,
    o.total_area,
    o.status,
    o.notes,
    o.created_at,
    o.production_started_at,
    o.production_ended_at,
    o.installation_started_at,
    o.installed_at
  from public.orders o
  join public.customers c on c.id = o.customer_id
  where public.current_role_of_user() in ('partner', 'accountant', 'technician');

grant select on public.production_jobs to authenticated;

-- The only way anyone moves a job between stages.
-- SECURITY DEFINER, so the technician can advance a job without being able to
-- touch the orders table directly (and so cannot edit its price while there).
-- The timestamp is taken by the DATABASE clock: not the browser's, not typed.
create or replace function public.advance_order_stage(p_order uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare
  r text := public.current_role_of_user();
begin
  if r is null then
    raise exception 'Not authorised';
  end if;

  if r = 'technician'
     and p_status not in ('in_production', 'ready_for_installation') then
    raise exception 'Technicians may only start and end production';
  end if;

  update public.orders set
    status = p_status,
    production_started_at = case when p_status = 'in_production'
      then now() else production_started_at end,
    production_started_by = case when p_status = 'in_production'
      then auth.uid() else production_started_by end,
    production_ended_at = case when p_status = 'ready_for_installation'
      then now() else production_ended_at end,
    production_ended_by = case when p_status = 'ready_for_installation'
      then auth.uid() else production_ended_by end,
    installation_started_at = case when p_status = 'installing'
      then now() else installation_started_at end,
    installed_at = case when p_status = 'completed'
      then now() else installed_at end,
    installed_by = case when p_status = 'completed'
      then auth.uid() else installed_by end
  where id = p_order;

  insert into public.order_status_history (order_id, status, changed_by)
  values (p_order, p_status, auth.uid());
end $$;

grant execute on function public.advance_order_stage(uuid, text) to authenticated;
