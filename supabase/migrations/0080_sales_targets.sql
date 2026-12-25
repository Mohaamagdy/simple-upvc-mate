-- 0080: the quarter's target: the profit the partners want, the share of a sale
-- left after its materials (typed until enough delivered jobs give a real one),
-- and what each salesperson should sell.
--
-- Partners only, in a table of its own as in 0079: the accountant and the sales
-- team read none of it. A salesperson gets his own amount alone, through
-- my_sales_targets(): not the profit, not the share, not a colleague's amount.
--
-- Safe to run twice; no existing row is touched.

begin;

create table if not exists public.sales_targets (
  -- A calendar quarter, 2027-Q1.
  quarter text primary key check (quarter ~ '^\d{4}-Q[1-4]$'),
  profit numeric(14,2) not null check (profit >= 0),
  -- Percent of a sale left after the materials and what is spent on the job itself; null = not typed.
  margin numeric(5,2) check (margin > 0 and margin < 100),
  -- The day-to-day expenses, at their average, are covered too.
  with_running boolean not null default true,
  -- [{ id (profiles.id), amount }]
  people jsonb not null default '[]'::jsonb check (jsonb_typeof(people) = 'array'),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid() references public.profiles (id) on delete set null
);
create index if not exists sales_targets_updated_by_idx on public.sales_targets (updated_by);

alter table public.sales_targets enable row level security;
drop policy if exists "partners only" on public.sales_targets;
create policy "partners only" on public.sales_targets for all to authenticated
  using (public.current_role_of_user() = 'partner')
  with check (public.current_role_of_user() = 'partner');
revoke all on public.sales_targets from public, anon;
grant select, insert, update, delete on public.sales_targets to authenticated;

-- write_audit() reads the row id as a uuid; here it is the quarter (as in 0079).
-- The audit log itself is read by partners only.
create or replace function public.audit_sales_target()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  o jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) - 'updated_at' - 'updated_by' end;
  n jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) - 'updated_at' - 'updated_by' end;
begin
  if o is distinct from n then
    insert into public.audit_log (actor, actor_role, table_name, row_id, action, old_row, new_row)
    values (auth.uid(), public.current_role_of_user(), tg_table_name, null, lower(tg_op), o, n);
  end if;
  return coalesce(new, old);
end $$;
revoke execute on function public.audit_sales_target() from public, anon, authenticated;

drop trigger if exists audit on public.sales_targets;
create trigger audit after insert or update or delete on public.sales_targets
  for each row execute function public.audit_sales_target();

-- A salesperson's own amounts, and nobody else's.
create or replace function public.my_sales_targets()
returns table (quarter text, amount numeric)
language sql
stable
security definer
set search_path = public
as $$
  select x.quarter, (p ->> 'amount')::numeric
    from public.sales_targets x, jsonb_array_elements(x.people) p
   where public.is_sales_user() and p ->> 'id' = auth.uid()::text
   order by x.quarter
$$;
revoke all on function public.my_sales_targets() from public, anon;
grant execute on function public.my_sales_targets() to authenticated;

notify pgrst, 'reload schema';

commit;
