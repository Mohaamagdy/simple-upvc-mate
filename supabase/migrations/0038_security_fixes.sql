-- 0038: security advisor fixes.
--
-- 1. production_jobs was a SECURITY DEFINER view (it ran with its owner's
--    rights, bypassing RLS). Technicians need it: they cannot read orders or
--    customers, only these price-free columns. The rows now come from a
--    SECURITY DEFINER function in a `private` schema, which the API does not
--    expose (nobody can call it over REST), and the view itself runs with the
--    caller's rights (security_invoker). Same columns, same rows, same role
--    check; the app keeps reading `production_jobs` unchanged.
-- 2. The view only ever needs SELECT: the extra write grants are dropped.
-- 3. guard_order_opening_paid is a trigger function; nobody should be able to
--    call it over /rest/v1/rpc. Triggers fire whatever EXECUTE says.

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.production_jobs_rows()
returns table (
  id uuid,
  number text,
  customer_id uuid,
  customer_name text,
  customer_mobile text,
  date date,
  item_count integer,
  total_area numeric,
  status text,
  notes text,
  created_at timestamptz,
  production_started_at timestamptz,
  production_ended_at timestamptz,
  installation_started_at timestamptz,
  installed_at timestamptz,
  customer_address text,
  customer_no bigint
)
language sql
stable
security definer
set search_path = public
as $$
  select o.id, o.number, o.customer_id, c.name, c.mobile, o.date, o.item_count,
         o.total_area, o.status, o.notes, o.created_at, o.production_started_at,
         o.production_ended_at, o.installation_started_at, o.installed_at,
         c.address, c.customer_no
    from public.orders o
    join public.customers c on c.id = o.customer_id
   where public.current_role_of_user() in ('partner', 'accountant', 'technician')
$$;

revoke all on function private.production_jobs_rows() from public, anon;
grant execute on function private.production_jobs_rows() to authenticated;

drop view public.production_jobs;
create view public.production_jobs
with (security_invoker = true)
as select * from private.production_jobs_rows();

revoke all on public.production_jobs from public, anon, authenticated;
grant select on public.production_jobs to authenticated;

revoke execute on function public.guard_order_opening_paid() from public, anon, authenticated;
