-- 0067: the customer approves the drawings through a link.
--
-- Whoever may confirm the drawings (0062) can send the customer a link instead.
-- The link opens a page with no sign-in that shows the drawings (sizes, types,
-- colours; no prices). The customer types the last 4 digits of the mobile saved
-- on them and either approves (the drawings are confirmed exactly as
-- confirm_drawings does: locked, only a partner changes them, production may
-- start) or asks for a change with a note that shows on the job.
--
-- * A link lasts 14 days, works once, and stops when the drawings change after
--   it was sent (sizes, types or shapes), or when a newer link is sent.
-- * 5 wrong digit tries lock the link; sales send a new one.
-- * Every answer keeps the time, the browser and the internet address. When the
--   answering browser is signed in to the app (a staff member), that staff
--   member is kept too, and the job shows it in red.

-- ---------- the links ----------
create table if not exists public.drawing_shares (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  order_id uuid not null references public.orders (id) on delete cascade,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  -- What the drawings looked like when sent: a change after that stops the link.
  drawings_key text not null,
  status text not null default 'open'
    check (status in ('open', 'approved', 'changes', 'revoked', 'locked')),
  attempts int not null default 0,
  responded_at timestamptz,
  customer_name text,
  change_note text,
  user_agent text,
  ip text,
  -- Answered from a browser signed in to the app: whose.
  staff_user uuid references public.profiles (id)
);

create index if not exists drawing_shares_order_idx on public.drawing_shares (order_id, created_at desc);

alter table public.drawing_shares enable row level security;

-- Read: whoever can read the job. Written only through the functions below.
drop policy if exists "read with the job" on public.drawing_shares;
create policy "read with the job" on public.drawing_shares for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id));

-- ---------- who confirmed the drawings ----------
alter table public.orders
  add column if not exists drawings_confirmed_via text check (drawings_confirmed_via in ('staff', 'customer')),
  add column if not exists drawings_customer_name text;

comment on column public.orders.drawings_confirmed_via is
  'Who confirmed the drawings (0067): staff (confirm_drawings) or customer (the approval link).';

-- These two follow the confirmation: set only with it, cleared with it.
create or replace function public.zz_drawings_confirm_meta()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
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

drop trigger if exists zz_drawings_confirm_meta on public.orders;
create trigger zz_drawings_confirm_meta before update on public.orders
  for each row execute function public.zz_drawings_confirm_meta();

-- What a link checks the drawings against.
create or replace function public.drawings_key(q jsonb)
returns text
language sql
immutable
as $$
  select md5(public.quote_size_key(q)::text || public.quote_shape_key(q)::text)
$$;

-- The digits of a mobile.
create or replace function public.mobile_last4(p text)
returns text
language sql
immutable
as $$
  select right(regexp_replace(coalesce(p, ''), '\D', '', 'g'), 4)
$$;

-- ---------- staff: confirming by hand keeps "staff" ----------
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
  update public.orders
     set drawings_confirmed_at = now(), drawings_confirmed_by = auth.uid(),
         drawings_confirmed_via = 'staff', drawings_customer_name = null
   where id = p_order;
  perform set_config('app.drawings_confirm', '', true);
  -- An open link has nothing left to approve.
  update public.drawing_shares set status = 'revoked' where order_id = p_order and status = 'open';
end $$;

revoke all on function public.confirm_drawings(uuid) from public, anon;
grant execute on function public.confirm_drawings(uuid) to authenticated;

-- ---------- staff: send a link ----------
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
  update public.drawing_shares set status = 'revoked' where order_id = p_order and status = 'open';
  tok := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.drawing_shares (token, order_id, created_by, drawings_key)
  values (tok, p_order, auth.uid(), public.drawings_key(o.quote));
  return tok;
end $$;

revoke all on function public.create_drawing_share(uuid) from public, anon;
grant execute on function public.create_drawing_share(uuid) to authenticated;

-- ---------- the customer's page: what the link shows ----------
-- No prices: each line keeps only what the drawing needs.
create or replace function public.get_drawing_share(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  sh record;
  o record;
  st text;
  company text;
begin
  select * into sh from public.drawing_shares where token = p_token;
  if not found or p_token is null or length(p_token) < 32 then
    return jsonb_build_object('status', 'not_found');
  end if;
  select o2.id, o2.number, o2.status, o2.quote, o2.drawings_confirmed_at, c.name as customer
    into o
    from public.orders o2 join public.customers c on c.id = o2.customer_id
   where o2.id = sh.order_id;
  select name into company from public.company_settings limit 1;
  st := sh.status;
  if st = 'open' then
    if sh.expires_at < now() then st := 'expired';
    elsif o.drawings_confirmed_at is not null then st := 'revoked';
    elsif o.status not in ('quotation', 'approved') then st := 'revoked';
    elsif public.drawings_key(o.quote) <> sh.drawings_key then st := 'stale';
    end if;
  end if;
  return jsonb_build_object(
    'status', st,
    'company', coalesce(company, ''),
    'number', o.number,
    'customer', o.customer,
    'expiresAt', sh.expires_at,
    'respondedAt', sh.responded_at,
    'customerName', sh.customer_name,
    'attemptsLeft', greatest(0, 5 - sh.attempts),
    'lines', case when st in ('open', 'approved', 'changes') then (
      select coalesce(jsonb_agg(
        jsonb_build_object(
          'poz', l -> 'poz', 'location', l -> 'location', 'profile', l -> 'profile', 'type', l -> 'type',
          'width', public.quote_mm(l -> 'width'), 'height', public.quote_mm(l -> 'height'), 'count', l -> 'count',
          'glass', l -> 'glass', 'glassColor', l -> 'glassColor', 'profileColor', l -> 'profileColor',
          'georgian', l -> 'georgian', 'mesh', l -> 'mesh', 'turn', l -> 'turn',
          'notes', l -> 'notes', 'shape', l -> 'shape')
        order by n), '[]'::jsonb)
      from jsonb_array_elements(o.quote -> 'lines') with ordinality as x(l, n)
    ) else '[]'::jsonb end
  );
end $$;

revoke all on function public.get_drawing_share(text) from public;
grant execute on function public.get_drawing_share(text) to anon, authenticated;

-- ---------- the customer's answer ----------
create or replace function public.respond_drawing_share(
  p_token text, p_last4 text, p_action text, p_name text, p_note text, p_user_agent text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  sh record;
  o record;
  m text;
  v_ip text;
begin
  select * into sh from public.drawing_shares where token = p_token for update;
  if not found or p_token is null or length(p_token) < 32 then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if sh.status <> 'open' then
    return jsonb_build_object('ok', false, 'error', sh.status);
  end if;
  if sh.expires_at < now() then
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;
  select o2.id, o2.status, o2.quote, o2.customer_id, o2.drawings_confirmed_at into o
    from public.orders o2 where o2.id = sh.order_id for update;
  if o.drawings_confirmed_at is not null or o.status not in ('quotation', 'approved') then
    return jsonb_build_object('ok', false, 'error', 'revoked');
  end if;
  if public.drawings_key(o.quote) <> sh.drawings_key then
    return jsonb_build_object('ok', false, 'error', 'stale');
  end if;
  if p_action not in ('approve', 'changes') then
    return jsonb_build_object('ok', false, 'error', 'bad_action');
  end if;

  select mobile into m from public.customers where id = o.customer_id;
  if public.mobile_last4(p_last4) <> public.mobile_last4(m) or length(public.mobile_last4(p_last4)) <> 4 then
    update public.drawing_shares
       set attempts = attempts + 1,
           status = case when attempts + 1 >= 5 then 'locked' else status end
     where id = sh.id;
    return jsonb_build_object('ok', false, 'error', case when sh.attempts + 1 >= 5 then 'locked' else 'wrong_digits' end,
                              'attemptsLeft', greatest(0, 5 - (sh.attempts + 1)));
  end if;

  if p_action = 'approve' and length(btrim(coalesce(p_name, ''))) < 2 then
    return jsonb_build_object('ok', false, 'error', 'name_required');
  end if;
  if p_action = 'changes' and length(btrim(coalesce(p_note, ''))) < 2 then
    return jsonb_build_object('ok', false, 'error', 'note_required');
  end if;

  begin
    v_ip := split_part(coalesce(current_setting('request.headers', true)::jsonb ->> 'x-forwarded-for', ''), ',', 1);
  exception when others then
    v_ip := null;
  end;

  update public.drawing_shares
     set status = case when p_action = 'approve' then 'approved' else 'changes' end,
         responded_at = now(),
         customer_name = nullif(left(btrim(coalesce(p_name, '')), 80), ''),
         change_note = case when p_action = 'changes' then left(btrim(p_note), 1000) end,
         user_agent = left(coalesce(p_user_agent, ''), 300),
         ip = nullif(btrim(v_ip), ''),
         staff_user = auth.uid()
   where id = sh.id;

  if p_action = 'approve' then
    perform set_config('app.drawings_confirm', '1', true);
    update public.orders
       set drawings_confirmed_at = now(), drawings_confirmed_by = auth.uid(),
           drawings_confirmed_via = 'customer', drawings_customer_name = left(btrim(p_name), 80)
     where id = o.id;
    perform set_config('app.drawings_confirm', '', true);
  end if;

  return jsonb_build_object('ok', true, 'status', case when p_action = 'approve' then 'approved' else 'changes' end);
end $$;

revoke all on function public.respond_drawing_share(text, text, text, text, text, text) from public;
grant execute on function public.respond_drawing_share(text, text, text, text, text, text) to anon, authenticated;
