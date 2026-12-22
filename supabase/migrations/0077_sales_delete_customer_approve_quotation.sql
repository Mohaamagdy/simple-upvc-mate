-- 0077: two things sales may now do, each only for their own customers.
--
-- 1. Delete a customer that has nothing on it: no order or quotation in any status
--    (rejected and cancelled count) and no payment (advances included). Notes and
--    follow-ups (customer_activities) go with it, as they do for a partner; the
--    delete is written to the audit log by the existing trigger.
-- 2. Approve a quotation: quotation -> approved, through advance_order_stage, which
--    stamps who and when. Every other stage is still refused to sales. Once approved,
--    the existing rules lock the quotation and sales can no longer edit the order.
--
-- Partners keep every right they had; accountants are unchanged (still no deletes).

-- ---------- 1. deleting an empty customer ----------
create or replace function public.customer_is_empty(p_customer uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (select 1 from public.orders where customer_id = p_customer)
     and not exists (select 1 from public.payments where customer_id = p_customer)
$$;

revoke execute on function public.customer_is_empty(uuid) from public, anon;
grant execute on function public.customer_is_empty(uuid) to authenticated;

drop policy if exists "delete own empty customer sales" on public.customers;
create policy "delete own empty customer sales" on public.customers
  for delete to authenticated
  using (
    public.is_sales_user()
    and assigned_to = (select auth.uid())
    and public.customer_is_empty(id)
  );

-- ---------- 2. sales approve their own quotation ----------
create or replace function public.advance_order_stage(p_order uuid, p_status text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  r text := public.current_role_of_user();
begin
  if r is null then
    raise exception 'Not authorised';
  end if;
  if r = 'sales' then
    -- Sales: only quotation -> approved, only on an order of their own customer.
    if p_status <> 'approved' or not exists (
         select 1 from public.orders o join public.customers c on c.id = o.customer_id
          where o.id = p_order and o.status = 'quotation' and c.assigned_to = auth.uid()) then
      raise exception 'Not authorised';
    end if;
  end if;
  if r = 'technician'
     and p_status not in ('in_production', 'ready_for_installation', 'installing', 'completed') then
    raise exception 'Technicians may only run production and installation';
  end if;
  if p_status in ('rejected', 'quotation') then
    raise exception 'Use reject_quotation / reopen_quotation';
  end if;
  if exists (select 1 from public.orders where id = p_order and status = 'rejected') then
    raise exception 'ONLY_OPEN_QUOTATION';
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
end $function$;
