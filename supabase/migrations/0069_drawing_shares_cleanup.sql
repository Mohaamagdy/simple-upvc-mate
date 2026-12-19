-- 0069: approval links of closed jobs are deleted; the approval stays on the job.
--
-- When a job is installed (completed) or cancelled, or its quotation is
-- rejected, its approval links (0067) are deleted. Before that, when the
-- customer confirmed the drawings, the approval's trace (name, time, browser,
-- internet address, and a staff member when it came from a browser signed in
-- to the app) is copied onto the job in drawings_approval. Who confirmed and
-- the customer's name already live on the job (0067).
-- Links that ran out, were locked or replaced and are older than 30 days are
-- deleted whenever a new link is made.

alter table public.orders add column if not exists drawings_approval jsonb;

comment on column public.orders.drawings_approval is
  'The customer''s drawings approval trace (0069), kept when the job''s links are deleted: {name, at, userAgent, ip, staffUser}.';

-- The trace is written only by the system.
create or replace function public.zz_drawings_confirm_meta()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.drawings_approval is distinct from old.drawings_approval
     and auth.uid() is not null
     and coalesce(current_setting('app.drawings_confirm', true), '') <> '1' then
    raise exception 'DRAWINGS_CONFIRM_ONLY' using errcode = '42501';
  end if;
  if new.drawings_confirmed_at is null then
    new.drawings_confirmed_via := null;
    new.drawings_customer_name := null;
    return new;
  end if;
  if (new.drawings_confirmed_via is distinct from old.drawings_confirmed_via
      or new.drawings_customer_name is distinct from old.drawings_customer_name)
     and coalesce(current_setting('app.drawings_confirm', true), '') <> '1' then
    raise exception 'DRAWINGS_CONFIRM_ONLY' using errcode = '42501';
  end if;
  return new;
end $$;

-- The approval trace of a job's latest customer approval, or null.
create or replace function public.drawing_approval_trace(p_order uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('name', s.customer_name, 'at', s.responded_at, 'userAgent', s.user_agent,
                            'ip', s.ip, 'staffUser', s.staff_user)
    from public.drawing_shares s
   where s.order_id = p_order and s.status = 'approved'
   order by s.responded_at desc nulls last
   limit 1
$$;

-- Runs after the other guards (named so): on closing, keep the trace and delete the links.
create or replace function public.zzz_close_drawing_shares()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  trace jsonb;
begin
  if new.status in ('completed', 'cancelled', 'rejected')
     and old.status is distinct from new.status
     and exists (select 1 from public.drawing_shares where order_id = new.id) then
    if new.drawings_confirmed_via = 'customer' then
      trace := public.drawing_approval_trace(new.id);
      if trace is not null then
        new.drawings_approval := trace;
      end if;
    end if;
    delete from public.drawing_shares where order_id = new.id;
  end if;
  return new;
end $$;

drop trigger if exists zzz_close_drawing_shares on public.orders;
create trigger zzz_close_drawing_shares before update on public.orders
  for each row execute function public.zzz_close_drawing_shares();

-- Making a link also clears links that are over and older than 30 days.
create or replace function public.create_drawing_share(p_order uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  o record;
  m text;
  tok text;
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
  if o.status not in ('quotation', 'approved') then
    raise exception 'JOB_LOCKED' using errcode = '42501';
  end if;
  if not (public.is_money_user()
          or (public.is_sales_user() and public.owns_customer(o.customer_id))) then
    raise exception 'drawings of this job can no longer be confirmed by you' using errcode = '42501';
  end if;
  if o.drawings_confirmed_at is not null then
    raise exception 'DRAWINGS_ALREADY_CONFIRMED';
  end if;
  select mobile into m from public.customers where id = o.customer_id;
  if length(public.mobile_last4(m)) < 4 then
    raise exception 'NO_CUSTOMER_MOBILE';
  end if;
  delete from public.drawing_shares
   where created_at < now() - interval '30 days'
     and (status in ('revoked', 'locked') or (status = 'open' and expires_at < now()));
  update public.drawing_shares set status = 'revoked' where order_id = p_order and status = 'open';
  tok := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.drawing_shares (token, order_id, created_by, drawings_key)
  values (tok, p_order, auth.uid(), public.drawings_key(o.quote));
  return tok;
end $$;

revoke all on function public.create_drawing_share(uuid) from public, anon;
grant execute on function public.create_drawing_share(uuid) to authenticated;

-- Once: jobs already closed keep their trace and lose their links.
update public.orders o
   set drawings_approval = public.drawing_approval_trace(o.id)
 where o.status in ('completed', 'cancelled', 'rejected')
   and o.drawings_confirmed_via = 'customer'
   and o.drawings_approval is null
   and exists (select 1 from public.drawing_shares s where s.order_id = o.id and s.status = 'approved');

delete from public.drawing_shares s
 using public.orders o
 where o.id = s.order_id and o.status in ('completed', 'cancelled', 'rejected');
