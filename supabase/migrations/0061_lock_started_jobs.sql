-- Once a job enters production it is frozen: its quotation, drawings, totals,
-- customer, notes and files cannot change any more. Only a partner may still
-- correct a mistake. The expected date stays open (delays), and payments,
-- materials and stage moves go on as before (they live elsewhere / use the
-- stage columns only).
create or replace function public.job_started(p_status text)
returns boolean
language sql
immutable
as $$
  select p_status in ('in_production', 'ready_for_installation', 'installing', 'completed', 'cancelled')
$$;

create or replace function public.guard_started_order()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- auth.uid() is null only for the database owner (maintenance), not for app users.
  if public.job_started(old.status) and auth.uid() is not null
     and public.current_role_of_user() is distinct from 'partner'
     and (new.number is distinct from old.number
       or new.customer_id is distinct from old.customer_id
       or new.date is distinct from old.date
       or new.total is distinct from old.total
       or new.items is distinct from old.items
       or new.item_count is distinct from old.item_count
       or new.total_area is distinct from old.total_area
       or new.quote is distinct from old.quote
       or new.material_budget is distinct from old.material_budget
       or new.notes is distinct from old.notes
       or new.opening_paid is distinct from old.opening_paid
       or new.opening_cost is distinct from old.opening_cost
       or new.pay_split is distinct from old.pay_split) then
    raise exception 'JOB_LOCKED' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists guard_started_order on public.orders;
create trigger guard_started_order before update on public.orders
  for each row execute function public.guard_started_order();

-- Files of a started job: no adding or removing (partners only).
create or replace function public.guard_started_order_files()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare st text;
begin
  select status into st from public.orders where id = coalesce(new.order_id, old.order_id);
  if public.job_started(st) and auth.uid() is not null
     and public.current_role_of_user() is distinct from 'partner' then
    raise exception 'JOB_LOCKED' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists guard_started_order_files on public.order_attachments;
create trigger guard_started_order_files before insert or update or delete on public.order_attachments
  for each row execute function public.guard_started_order_files();

-- Drawings (0059): sales until production, the accountant too; after that partners only.
create or replace function public.set_line_shapes(p_order uuid, p_shapes jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o record;
  e jsonb;
  i int;
  n int;
  q jsonb;
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  select id, status, customer_id, quote into o from public.orders where id = p_order for update;
  if not found then
    raise exception 'order not found';
  end if;
  if public.job_started(o.status) and public.current_role_of_user() is distinct from 'partner' then
    raise exception 'JOB_LOCKED' using errcode = '42501';
  end if;
  if not (public.is_money_user()
          or (public.is_sales_user() and public.owns_customer(o.customer_id)
              and o.status in ('quotation', 'approved'))) then
    raise exception 'drawings of this job can no longer be changed by you' using errcode = '42501';
  end if;
  if p_shapes is null or jsonb_typeof(p_shapes) <> 'array' or jsonb_array_length(p_shapes) = 0 then
    raise exception 'no shapes given';
  end if;
  if length(p_shapes::text) > 200000 then
    raise exception 'shapes too large';
  end if;
  q := o.quote;
  if q is null or jsonb_typeof(q -> 'lines') is distinct from 'array' then
    raise exception 'job has no quotation lines';
  end if;
  n := jsonb_array_length(q -> 'lines');
  for e in select value from jsonb_array_elements(p_shapes) loop
    if jsonb_typeof(e) <> 'object' or coalesce(e ->> 'i', '') !~ '^[0-9]{1,4}$' then
      raise exception 'bad shape entry';
    end if;
    i := (e ->> 'i')::int;
    if i >= n then
      raise exception 'line % does not exist', i + 1;
    end if;
    if jsonb_typeof(e -> 'shape') is null or jsonb_typeof(e -> 'shape') = 'null' then
      q := jsonb_set(q, array['lines', i::text], (q -> 'lines' -> i) - 'shape');
    elsif jsonb_typeof(e -> 'shape') = 'object' then
      q := jsonb_set(q, array['lines', i::text, 'shape'], e -> 'shape');
    else
      raise exception 'bad shape entry';
    end if;
  end loop;
  update public.orders set quote = q where id = p_order;
end $$;
