-- Quotation page: its change log, confirmed drawings, and the rules around them.
--
-- 1. A quotation is edited freely while it is a quotation. Once it becomes an
--    order (or is rejected), its lines, total, count and area are frozen for
--    everyone. Drawings (quote.lines[i].shape) still follow rule 2.
-- 2. Drawings are drawn and changed freely until someone confirms them
--    (confirm_drawings). After that only a partner may change a drawing. If a
--    quotation's sizes or window types change after confirming (by anyone but
--    a partner), the confirmation is dropped and has to be given again.
-- 3. A job with quotation lines cannot enter production before its drawings
--    are confirmed.
-- 4. order_log: the audit trail (0020) of one quotation/order, readable by
--    everyone who may read that order (not only partners), with the names of
--    who did what.

alter table public.orders
  add column if not exists drawings_confirmed_at timestamptz,
  add column if not exists drawings_confirmed_by uuid references public.profiles (id);

-- ---------- helpers ----------

create or replace function public.quote_has_lines(q jsonb)
returns boolean
language sql
immutable
as $$
  select q is not null and jsonb_typeof(q -> 'lines') = 'array' and jsonb_array_length(q -> 'lines') > 0
$$;

-- Sizes in millimetres (old quotations hold metres: no real window is 10 mm wide).
create or replace function public.quote_mm(v jsonb)
returns numeric
language sql
immutable
as $$
  select case
    when x is null then 0
    when x > 0 and x <= 10 then round(x * 1000)
    else x
  end
  from (select case when (v #>> '{}') ~ '^-?[0-9]+(\.[0-9]+)?$' then (v #>> '{}')::numeric end as x) s
$$;

-- What a drawing is built from, besides its own shape: each line's size and type.
create or replace function public.quote_size_key(q jsonb)
returns jsonb
language sql
immutable
as $$
  select coalesce(jsonb_agg(jsonb_build_array(public.quote_mm(l -> 'width'), public.quote_mm(l -> 'height'), l ->> 'type') order by n), '[]'::jsonb)
  from jsonb_array_elements(case when public.quote_has_lines(q) then q -> 'lines' else '[]'::jsonb end) with ordinality as x(l, n)
$$;

create or replace function public.quote_shape_key(q jsonb)
returns jsonb
language sql
immutable
as $$
  select coalesce(jsonb_agg(coalesce(l -> 'shape', 'null'::jsonb) order by n), '[]'::jsonb)
  from jsonb_array_elements(case when public.quote_has_lines(q) then q -> 'lines' else '[]'::jsonb end) with ordinality as x(l, n)
$$;

-- The quotation without its drawings, in millimetres.
create or replace function public.quote_without_shapes(q jsonb)
returns jsonb
language sql
immutable
as $$
  select case when not public.quote_has_lines(q) then q else
    jsonb_set(q, '{lines}', (
      select coalesce(jsonb_agg(
               (l - 'shape') || jsonb_build_object('width', public.quote_mm(l -> 'width'), 'height', public.quote_mm(l -> 'height'))
               order by n), '[]'::jsonb)
      from jsonb_array_elements(q -> 'lines') with ordinality as x(l, n)))
  end
$$;

-- ---------- the rules, on every update ----------

create or replace function public.guard_quote_drawings()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  r text;
begin
  -- auth.uid() is null only for the database owner (maintenance), not for app users.
  if auth.uid() is null then
    return new;
  end if;
  r := public.current_role_of_user();

  -- The confirmation is given only through confirm_drawings.
  if (new.drawings_confirmed_at is distinct from old.drawings_confirmed_at
      or new.drawings_confirmed_by is distinct from old.drawings_confirmed_by)
     and coalesce(current_setting('app.drawings_confirm', true), '') <> '1' then
    raise exception 'DRAWINGS_CONFIRM_ONLY' using errcode = '42501';
  end if;

  -- 1. No longer a quotation: the quotation itself is frozen.
  if old.status <> 'quotation' and public.quote_has_lines(old.quote)
     and (public.quote_without_shapes(new.quote) is distinct from public.quote_without_shapes(old.quote)
       or new.total is distinct from old.total
       or new.item_count is distinct from old.item_count
       or new.total_area is distinct from old.total_area) then
    raise exception 'QUOTE_LOCKED' using errcode = '42501';
  end if;

  -- 2. Confirmed drawings: only a partner changes them.
  if old.drawings_confirmed_at is not null and r is distinct from 'partner' then
    if public.quote_size_key(new.quote) is distinct from public.quote_size_key(old.quote) then
      -- Only reachable while a quotation (rule 1 stops the rest): drawings must be confirmed again.
      new.drawings_confirmed_at := null;
      new.drawings_confirmed_by := null;
    elsif public.quote_shape_key(new.quote) is distinct from public.quote_shape_key(old.quote) then
      raise exception 'DRAWINGS_LOCKED' using errcode = '42501';
    end if;
  end if;

  -- 3. Production only with confirmed drawings.
  if new.status = 'in_production' and old.status is distinct from 'in_production'
     and public.quote_has_lines(new.quote) and new.drawings_confirmed_at is null then
    raise exception 'DRAWINGS_NOT_CONFIRMED' using errcode = '42501';
  end if;

  return new;
end $$;

drop trigger if exists guard_quote_drawings on public.orders;
create trigger guard_quote_drawings before update on public.orders
  for each row execute function public.guard_quote_drawings();

-- ---------- confirming the drawings ----------

-- Whoever may change the drawings now (0059/0061) may confirm them.
create or replace function public.confirm_drawings(p_order uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o record;
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  select id, status, customer_id, quote, drawings_confirmed_at into o
    from public.orders where id = p_order for update;
  if not found then
    raise exception 'order not found';
  end if;
  if not public.quote_has_lines(o.quote) then
    raise exception 'job has no quotation lines';
  end if;
  if o.status in ('rejected', 'cancelled') then
    raise exception 'ONLY_OPEN_QUOTATION';
  end if;
  if public.job_started(o.status) and public.current_role_of_user() is distinct from 'partner' then
    raise exception 'JOB_LOCKED' using errcode = '42501';
  end if;
  if not (public.is_money_user()
          or (public.is_sales_user() and public.owns_customer(o.customer_id)
              and o.status in ('quotation', 'approved'))) then
    raise exception 'drawings of this job can no longer be confirmed by you' using errcode = '42501';
  end if;
  if o.drawings_confirmed_at is not null then
    return;
  end if;
  perform set_config('app.drawings_confirm', '1', true);
  update public.orders set drawings_confirmed_at = now(), drawings_confirmed_by = auth.uid() where id = p_order;
  perform set_config('app.drawings_confirm', '', true);
end $$;

revoke all on function public.confirm_drawings(uuid) from public, anon;
grant execute on function public.confirm_drawings(uuid) to authenticated;

-- ---------- the log of one quotation / order ----------

create or replace function public.order_log(p_order uuid)
returns table (
  id bigint,
  at timestamptz,
  actor uuid,
  actor_name text,
  actor_role text,
  action text,
  old_row jsonb,
  new_row jsonb
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  -- The same people who may read the order (its RLS policy "read orders").
  if not exists (
    select 1 from public.orders o
     where o.id = p_order
       and (public.is_money_user() or (public.is_sales_user() and public.owns_customer(o.customer_id)))
  ) then
    raise exception 'Not authorised' using errcode = '42501';
  end if;
  return query
    select a.id, a.at, a.actor, p.name, a.actor_role, a.action, a.old_row, a.new_row
      from public.audit_log a
      left join public.profiles p on p.id = a.actor
     where a.table_name = 'orders' and a.row_id = p_order
     order by a.at, a.id;
end $$;

revoke all on function public.order_log(uuid) from public, anon;
grant execute on function public.order_log(uuid) to authenticated;
