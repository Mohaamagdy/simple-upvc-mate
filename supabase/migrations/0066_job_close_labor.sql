-- 0066: closing a job, and the technicians' wages spread over jobs.
--
-- * employees.works_in_production: the people who make and install the
--   windows. Their month's payroll (salary + overtime + bonus − deductions, as
--   the P&L charges it) is divided by the m² that finished production that
--   month, and each job carries its m² × that rate as its labor. Everyone else
--   (office, sales) stays in the running cost. A management view only: the
--   P&L already counts the payroll in its month.
-- * orders.closed_at / closed_by / close_snapshot: a partner closes an
--   installed job. The snapshot keeps the figures that would otherwise drift
--   (expected cost at today's prices, the running-cost rate of the last three
--   months). Labor is the one figure that is not frozen: until that month's
--   payroll is in, it is an estimate at the last known rate.
-- * Once closed, nobody but a partner adds, changes or removes cost on it:
--   stock issued to it, bill lines charged to it, expenses charged to it.

alter table public.employees
  add column if not exists works_in_production boolean not null default false;

comment on column public.employees.works_in_production is
  'A production / installation technician (0066): their payroll is spread over jobs by m² produced.';

alter table public.orders
  add column if not exists closed_at timestamptz,
  add column if not exists closed_by uuid references public.profiles (id),
  add column if not exists close_snapshot jsonb;

comment on column public.orders.close_snapshot is
  'Job closed (0066): the cost figures frozen at closing; labor stays live until its month''s payroll is in.';

-- Only a partner closes or reopens a job.
create or replace function public.guard_order_close()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null
     and public.current_role_of_user() is distinct from 'partner'
     and (new.closed_at is distinct from old.closed_at
       or new.closed_by is distinct from old.closed_by
       or new.close_snapshot is distinct from old.close_snapshot) then
    raise exception 'JOB_CLOSED' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists guard_order_close on public.orders;
create trigger guard_order_close before update on public.orders
  for each row execute function public.guard_order_close();

-- A closed job's cost: partners only.
create or replace function public.order_is_closed(p_order uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_order is not null
     and exists (select 1 from public.orders where id = p_order and closed_at is not null)
$$;

create or replace function public.guard_closed_job_cost()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  o_new uuid;
  o_old uuid;
begin
  if auth.uid() is null or public.current_role_of_user() = 'partner' then
    return coalesce(new, old);
  end if;
  if tg_op <> 'DELETE' then o_new := new.order_id; end if;
  if tg_op <> 'INSERT' then o_old := old.order_id; end if;
  if public.order_is_closed(o_new) or public.order_is_closed(o_old) then
    raise exception 'JOB_CLOSED' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists guard_closed_job_cost on public.order_materials;
create trigger guard_closed_job_cost before insert or update or delete on public.order_materials
  for each row execute function public.guard_closed_job_cost();

drop trigger if exists guard_closed_job_cost on public.purchase_items;
create trigger guard_closed_job_cost before insert or update or delete on public.purchase_items
  for each row execute function public.guard_closed_job_cost();

drop trigger if exists guard_closed_job_cost on public.expenses;
create trigger guard_closed_job_cost before insert or update or delete on public.expenses
  for each row execute function public.guard_closed_job_cost();
