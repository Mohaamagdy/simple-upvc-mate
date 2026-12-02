-- The technician who builds the job also installs it.
--
-- * advance_order_stage: technicians may now start and finish installation
--   (installing / completed), in addition to start/end production. They still
--   cannot approve, cancel, or move a job backwards to quotation.
-- * production_jobs (the technician's only window onto jobs): adds the
--   customer's address — the installer needs to know where to go. Still no
--   prices, totals or payments.

create or replace function public.advance_order_stage(p_order uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare
  r text := public.current_role_of_user();
begin
  if r is null or r = 'sales' then
    raise exception 'Not authorised';
  end if;
  if r = 'technician'
     and p_status not in ('in_production', 'ready_for_installation', 'installing', 'completed') then
    raise exception 'Technicians may only run production and installation';
  end if;
  update public.orders set
    status = p_status,
    production_started_at = case when p_status = 'in_production' then now() else production_started_at end,
    production_started_by = case when p_status = 'in_production' then auth.uid() else production_started_by end,
    production_ended_at = case when p_status = 'ready_for_installation' then now() else production_ended_at end,
    production_ended_by = case when p_status = 'ready_for_installation' then auth.uid() else production_ended_by end,
    installation_started_at = case when p_status = 'installing' then now() else installation_started_at end,
    installed_at = case when p_status = 'completed' then now() else installed_at end,
    installed_by = case when p_status = 'completed' then auth.uid() else installed_by end
  where id = p_order;
  insert into public.order_status_history (order_id, status, changed_by) values (p_order, p_status, auth.uid());
end $$;

create or replace view public.production_jobs as
 select o.id,
    o.number,
    o.customer_id,
    c.name as customer_name,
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
    o.installed_at,
    c.address as customer_address
   from orders o
     join customers c on c.id = o.customer_id
  where current_role_of_user() = any (array['partner'::text, 'accountant'::text, 'technician'::text]);
