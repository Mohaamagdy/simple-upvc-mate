-- Window drawings: the shape of each quotation line (quote.lines[i].shape).
-- Sales may correct the drawings of their own customers' jobs until the job
-- enters production (quotation / approved); partners and the accountant at any
-- status. Only the shapes change: prices, totals and status are untouched.
-- p_shapes: [{"i": <line index>, "shape": {...} | null}, ...] (null = back to
-- the type's usual drawing / the notes).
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

revoke all on function public.set_line_shapes(uuid, jsonb) from public, anon;
grant execute on function public.set_line_shapes(uuid, jsonb) to authenticated;
