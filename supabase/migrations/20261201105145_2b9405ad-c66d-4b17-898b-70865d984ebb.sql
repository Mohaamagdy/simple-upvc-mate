ALTER TABLE public.profiles DROP CONSTRAINT profiles_role_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_check CHECK (role IN ('partner','accountant','technician','sales'));

ALTER TABLE public.customers ADD COLUMN created_by uuid DEFAULT auth.uid();
ALTER TABLE public.orders ADD COLUMN created_by uuid DEFAULT auth.uid();
CREATE INDEX IF NOT EXISTS customers_created_by_idx ON public.customers(created_by);
CREATE INDEX IF NOT EXISTS orders_customer_id_idx ON public.orders(customer_id);

CREATE OR REPLACE FUNCTION public.is_sales_user() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  select public.current_role_of_user() = 'sales'
$$;

CREATE OR REPLACE FUNCTION public.owns_customer(p_customer uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  select exists (select 1 from public.customers where id = p_customer and created_by = auth.uid())
$$;

CREATE OR REPLACE FUNCTION public.owns_order(p_order uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  select exists (select 1 from public.orders o join public.customers c on c.id = o.customer_id
                 where o.id = p_order and c.created_by = auth.uid())
$$;

REVOKE EXECUTE ON FUNCTION public.is_sales_user(), public.owns_customer(uuid), public.owns_order(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.is_sales_user(), public.owns_customer(uuid), public.owns_order(uuid) TO authenticated;

-- customers
DROP POLICY "read all" ON public.customers;
DROP POLICY "update all" ON public.customers;
DROP POLICY "insert all" ON public.customers;
CREATE POLICY "read customers" ON public.customers FOR SELECT TO authenticated
  USING (NOT public.is_sales_user() OR created_by = auth.uid());
CREATE POLICY "update customers" ON public.customers FOR UPDATE TO authenticated
  USING (NOT public.is_sales_user() OR created_by = auth.uid())
  WITH CHECK (NOT public.is_sales_user() OR created_by = auth.uid());
CREATE POLICY "insert customers" ON public.customers FOR INSERT TO authenticated
  WITH CHECK (NOT public.is_sales_user() OR created_by = auth.uid());

-- orders
DROP POLICY "read money users" ON public.orders;
DROP POLICY "insert money users" ON public.orders;
CREATE POLICY "read orders" ON public.orders FOR SELECT TO authenticated
  USING (public.is_money_user() OR (public.is_sales_user() AND public.owns_customer(customer_id)));
CREATE POLICY "insert orders" ON public.orders FOR INSERT TO authenticated
  WITH CHECK (public.is_money_user() OR (public.is_sales_user() AND public.owns_customer(customer_id) AND status = 'quotation'));

-- history
DROP POLICY "read money users" ON public.order_status_history;
DROP POLICY "insert money users" ON public.order_status_history;
CREATE POLICY "read history" ON public.order_status_history FOR SELECT TO authenticated
  USING (public.is_money_user() OR (public.is_sales_user() AND public.owns_order(order_id)));
CREATE POLICY "insert history" ON public.order_status_history FOR INSERT TO authenticated
  WITH CHECK (public.is_money_user() OR (public.is_sales_user() AND public.owns_order(order_id) AND status = 'quotation'));

-- attachments
DROP POLICY "read money users" ON public.order_attachments;
DROP POLICY "insert money users" ON public.order_attachments;
CREATE POLICY "read attachments" ON public.order_attachments FOR SELECT TO authenticated
  USING (public.is_money_user() OR (public.is_sales_user() AND public.owns_order(order_id)));
CREATE POLICY "insert attachments" ON public.order_attachments FOR INSERT TO authenticated
  WITH CHECK (public.is_money_user() OR (public.is_sales_user() AND public.owns_order(order_id)));

-- sales cannot move production stages
CREATE OR REPLACE FUNCTION public.advance_order_stage(p_order uuid, p_status text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare
  r text := public.current_role_of_user();
begin
  if r is null or r = 'sales' then
    raise exception 'Not authorised';
  end if;
  if r = 'technician' and p_status not in ('in_production', 'ready_for_installation') then
    raise exception 'Technicians may only start and end production';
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