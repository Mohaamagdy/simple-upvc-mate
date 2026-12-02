-- 0030: quotations can be rejected (and reopened), with a reason.
--
-- A rejected quotation is kept — it is the record of why we lose work. It is
-- never revenue, never a receivable, never part of the forecast (only the
-- statuses from 'approved' onwards count as sold).
--
-- Sales may reject / reopen quotations of their own customers; partners and
-- accountants may do it for any. Both go through SECURITY DEFINER functions
-- because the sales update policy only allows rows that stay 'quotation'.

alter table public.orders drop constraint orders_status_check;
alter table public.orders add constraint orders_status_check check (status = any (array[
  'quotation', 'rejected', 'approved', 'in_production', 'ready_for_installation',
  'installing', 'completed', 'cancelled']));

alter table public.orders add column if not exists rejection_reason text not null default '';

create or replace function public.reject_quotation(p_order uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  r text := public.current_role_of_user();
  o public.orders%rowtype;
begin
  if r is null or r = 'technician' then raise exception 'Not authorised'; end if;
  if r = 'sales' and not public.owns_order(p_order) then raise exception 'Not authorised'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'REJECTION_REASON_REQUIRED'; end if;

  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  if o.status <> 'quotation' then raise exception 'ONLY_OPEN_QUOTATION'; end if;
  if exists (select 1 from public.payments where order_id = p_order and status in ('pending', 'confirmed')) then
    raise exception 'QUOTATION_HAS_PAYMENTS';
  end if;

  update public.orders set status = 'rejected', rejection_reason = trim(p_reason) where id = p_order;
  insert into public.order_status_history (order_id, status, changed_by) values (p_order, 'rejected', auth.uid());

  -- The customer is lost too, unless something else of theirs is still alive.
  update public.customers c set stage = 'lost', lost_reason = trim(p_reason)
   where c.id = o.customer_id
     and c.stage not in ('won', 'lost')
     and not exists (select 1 from public.orders x
                      where x.customer_id = c.id and x.id <> p_order
                        and x.status not in ('rejected', 'cancelled'));
end $$;

create or replace function public.reopen_quotation(p_order uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  r text := public.current_role_of_user();
  o public.orders%rowtype;
begin
  if r is null or r = 'technician' then raise exception 'Not authorised'; end if;
  if r = 'sales' and not public.owns_order(p_order) then raise exception 'Not authorised'; end if;

  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  if o.status <> 'rejected' then raise exception 'ONLY_REJECTED_QUOTATION'; end if;

  update public.orders set status = 'quotation', rejection_reason = '' where id = p_order;
  insert into public.order_status_history (order_id, status, changed_by) values (p_order, 'quotation', auth.uid());

  update public.customers set stage = 'negotiating', lost_reason = ''
   where id = o.customer_id and stage = 'lost';
end $$;

revoke all on function public.reject_quotation(uuid, text) from public, anon;
revoke all on function public.reopen_quotation(uuid) from public, anon;
grant execute on function public.reject_quotation(uuid, text) to authenticated;
grant execute on function public.reopen_quotation(uuid) to authenticated;

-- Stages only move a live quotation forward: a rejected one must be reopened first.
create or replace function public.advance_order_stage(p_order uuid, p_status text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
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
