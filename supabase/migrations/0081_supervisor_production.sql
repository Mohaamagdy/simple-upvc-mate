-- 0081: the technicians' supervisor runs production from his phone.
--
-- * profiles.production_only: a technician who is the supervisor. Same role and
--   the same limits everywhere (no money), and also no installation page, no
--   customer phones, addresses or contract notes.
-- * floor_jobs() / floor_stock() / floor_company(): all the production page
--   needs (sizes, drawings, the cutting file, the materials file's items), with
--   every price left out by the database, not hidden by the page.
-- * finish_production(): a technician ends production only with a photo of the
--   materials paper and a confirmed quantity for every item, all in one step.
-- * used_materials: what he confirmed. It moves NOTHING until the office
--   approves it with approve_used_materials(), which issues it to the job.
--
-- Partners and the accountant end production as before.
-- Safe to run twice; no existing row is touched.

begin;

-- ---------- the supervisor ----------
alter table public.profiles add column if not exists production_only boolean not null default false;
comment on column public.profiles.production_only is
  'A technician who only runs production (the supervisor): no installation, no customer phones. Partner-only to change (0081).';

create or replace function public.guard_profile_update()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  -- Applies to everyone, the service role included: never lock the business out.
  if old.role = 'partner' and old.active
     and (new.role is distinct from 'partner' or not new.active)
     and not exists (select 1 from public.profiles
                      where role = 'partner' and active and id <> old.id) then
    raise exception 'LAST_PARTNER';
  end if;

  if auth.uid() is null then
    return new;
  end if;
  if new.id is distinct from old.id then
    raise exception 'Profile id cannot change';
  end if;
  if public.current_role_of_user() is distinct from 'partner'
     and (new.role is distinct from old.role
          or new.email is distinct from old.email
          or new.created_at is distinct from old.created_at
          or new.active is distinct from old.active
          or new.ai_enabled is distinct from old.ai_enabled
          or new.production_only is distinct from old.production_only) then
    raise exception 'Only a partner can change roles';
  end if;
  if new.id = auth.uid() and not new.active then
    raise exception 'CANNOT_DEACTIVATE_SELF';
  end if;
  return new;
end $function$;

create or replace function public.is_production_only()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.profiles
                  where id = auth.uid() and active and role = 'technician' and production_only)
$$;
revoke all on function public.is_production_only() from public, anon;
grant execute on function public.is_production_only() to authenticated;

-- The jobs a technician sees: the supervisor gets no phone, address or notes.
create or replace function private.production_jobs_rows()
returns table (
  id uuid, number text, customer_id uuid, customer_name text, customer_mobile text,
  date date, item_count integer, total_area numeric, status text, notes text,
  created_at timestamptz, production_started_at timestamptz, production_ended_at timestamptz,
  installation_started_at timestamptz, installed_at timestamptz, customer_address text, customer_no bigint
)
language sql
stable
security definer
set search_path = public
as $$
  select o.id, o.number, o.customer_id, c.name,
         case when po.yes then '' else c.mobile end, o.date, o.item_count,
         o.total_area, o.status, case when po.yes then '' else o.notes end, o.created_at, o.production_started_at,
         o.production_ended_at, o.installation_started_at, o.installed_at,
         case when po.yes then '' else c.address end, c.customer_no
    from public.orders o
    join public.customers c on c.id = o.customer_id
    cross join (select public.is_production_only() as yes) po
   where public.current_role_of_user() in ('partner', 'accountant', 'technician')
$$;

-- The company's row holds the price lists: a technician no longer reads it.
-- floor_company() gives him the name and what the drawings need.
drop policy if exists "read any user" on public.company_settings;
create policy "read any user" on public.company_settings for select to authenticated
  using (public.current_role_of_user() in ('partner', 'accountant', 'sales'));

create or replace function public.floor_company()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
           'name', c.name,
           'config', jsonb_strip_nulls(jsonb_build_object(
             'drawClearanceMm', c.quote_config -> 'drawClearanceMm',
             'profileLogos', c.quote_config -> 'profileLogos')))
    from public.company_settings c
   where public.current_role_of_user() in ('partner', 'accountant', 'technician')
   limit 1
$$;
revoke all on function public.floor_company() from public, anon;
grant execute on function public.floor_company() to authenticated;

-- ---------- the jobs' details, no prices ----------
-- Only the listed keys leave the database: a price added to a line later stays
-- out until someone adds its name here.
create or replace function public.pick_keys(p jsonb, p_keys text[])
returns jsonb
language sql
immutable
set search_path = public
as $$
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
    from jsonb_each(case when jsonb_typeof(p) = 'object' then p else '{}'::jsonb end) e
   where e.key = any (p_keys)
$$;
revoke all on function public.pick_keys(jsonb, text[]) from public, anon;
grant execute on function public.pick_keys(jsonb, text[]) to authenticated;

create or replace function public.floor_jobs()
returns table (
  id uuid, expected_date date, drawings_ready boolean,
  lines jsonb, extras jsonb, plan jsonb, files jsonb
)
language sql
stable
security definer
set search_path = public
as $$
  select o.id, o.expected_date,
         (o.drawings_confirmed_at is not null or not public.quote_has_lines(o.quote)),
         (select coalesce(jsonb_agg(public.pick_keys(l.x, array[
                   'poz', 'location', 'group', 'profile', 'type', 'width', 'height', 'count',
                   'glass', 'glassColor', 'profileColor', 'georgian', 'georgianDecor', 'decorCount', 'decorTyped',
                   'mesh', 'turn', 'handle', 'handleCount', 'notes', 'shape']) order by l.n), '[]'::jsonb)
            from jsonb_array_elements(case when jsonb_typeof(o.quote -> 'lines') = 'array' then o.quote -> 'lines' else '[]'::jsonb end)
                 with ordinality l(x, n)),
         (select coalesce(jsonb_agg(public.pick_keys(e.x, array[
                   'kind', 'qty', 'width', 'height', 'count', 'location', 'notes']) order by e.n), '[]'::jsonb)
            from jsonb_array_elements(case when jsonb_typeof(o.quote -> 'extraItems') = 'array' then o.quote -> 'extraItems' else '[]'::jsonb end)
                 with ordinality e(x, n)),
         (select coalesce(jsonb_agg(public.pick_keys(m.x, array[
                   'section', 'code', 'name', 'color', 'qty', 'unit', 'lengthMm', 'itemId']) order by m.n), '[]'::jsonb)
            from jsonb_array_elements(case when jsonb_typeof(o.material_list -> 'lines') = 'array' then o.material_list -> 'lines' else '[]'::jsonb end)
                 with ordinality m(x, n)),
         (select coalesce(jsonb_agg(jsonb_build_object(
                   'id', a.id, 'name', a.name, 'storage_path', a.storage_path, 'size', a.size,
                   'mime_type', a.mime_type, 'kind', a.kind, 'uploaded_at', a.uploaded_at) order by a.uploaded_at), '[]'::jsonb)
            from public.order_attachments a
           where a.order_id = o.id and a.kind in ('cutting', 'used_materials'))
    from public.orders o
   where public.current_role_of_user() in ('partner', 'accountant', 'technician')
     and (o.status in ('approved', 'in_production')
          or (o.status = 'ready_for_installation' and o.production_ended_at > now() - interval '7 days'))
$$;
revoke all on function public.floor_jobs() from public, anon;
grant execute on function public.floor_jobs() to authenticated;

-- The warehouse's items by name, to match what the paper says: no price, no balance.
create or replace function public.floor_stock()
returns table (id uuid, name text, code text, unit text)
language sql
stable
security definer
set search_path = public
as $$
  select i.id, i.name, coalesce(i.item_code, ''), coalesce(i.unit, '')
    from public.inventory_items i
   where not i.per_job
     and public.current_role_of_user() in ('partner', 'accountant', 'technician')
   order by i.name
$$;
revoke all on function public.floor_stock() from public, anon;
grant execute on function public.floor_stock() to authenticated;

-- ---------- the photo of the paper ----------
alter table public.order_attachments drop constraint if exists order_attachments_kind_check;
alter table public.order_attachments add constraint order_attachments_kind_check
  check (kind = any (array['quotation', 'drawing', 'materials', 'cutting', 'glass', 'used_materials']));

-- Sales see their customers' files, not this one.
drop policy if exists "read attachments" on public.order_attachments;
create policy "read attachments" on public.order_attachments for select to authenticated
  using (public.is_money_user() or (public.is_sales_user() and kind <> 'used_materials' and public.owns_order(order_id)));
drop policy if exists "insert attachments" on public.order_attachments;
create policy "insert attachments" on public.order_attachments for insert to authenticated
  with check (public.is_money_user() or (public.is_sales_user() and kind <> 'used_materials' and public.owns_order(order_id)));

-- A technician stores photos named orders/<job>/used-… while the job is in
-- production, and opens those and the cutting file: nothing else.
create or replace function public.can_access_attachment(p_name text)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select case
    when public.is_money_user() then true
    when public.is_sales_user()
         and (storage.foldername(p_name))[1] = 'orders'
         and (storage.foldername(p_name))[2]
             ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then split_part(p_name, '/', 3) not like 'used-%'
           and public.owns_order(((storage.foldername(p_name))[2])::uuid)
    when public.is_sales_user()
         and (storage.foldername(p_name))[1] = 'payments'
         and (storage.foldername(p_name))[2]
             ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then exists (
        select 1 from public.payments p
         where p.id = ((storage.foldername(p_name))[2])::uuid
           and p.order_id is not null and public.owns_order(p.order_id))
    when public.current_role_of_user() = 'technician'
         and p_name ~ '^orders/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/[^/]+$'
      then (split_part(p_name, '/', 3) like 'used-%'
            and exists (select 1 from public.orders o
                         where o.id = split_part(p_name, '/', 2)::uuid and o.status = 'in_production'))
           or exists (select 1 from public.order_attachments a
                       where a.storage_path = p_name and a.kind in ('cutting', 'used_materials'))
    else false
  end
$function$;

create or replace function public.attachment_in_use(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.order_attachments where storage_path = p_name)
$$;
revoke all on function public.attachment_in_use(text) from public, anon;
grant execute on function public.attachment_in_use(text) to authenticated;

-- A photo he took again before finishing does not stay behind.
drop policy if exists "attachments delete unused paper photo" on storage.objects;
create policy "attachments delete unused paper photo" on storage.objects for delete to authenticated
  using (bucket_id = 'attachments' and public.current_role_of_user() = 'technician'
         and split_part(name, '/', 1) = 'orders' and split_part(name, '/', 3) like 'used-%'
         and public.can_access_attachment(name)
         and not public.attachment_in_use(name));

-- A started job's files are frozen for all but a partner (0061); the paper's
-- photo is the exception, and only through finish_production().
create or replace function public.guard_started_order_files()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare st text;
begin
  if tg_op = 'INSERT' and new.kind = 'used_materials'
     and coalesce(current_setting('app.finish_production', true), '') = '1' then
    return new;
  end if;
  select status into st from public.orders where id = coalesce(new.order_id, old.order_id);
  if public.job_started(st) and auth.uid() is not null
     and public.current_role_of_user() is distinct from 'partner' then
    raise exception 'JOB_LOCKED' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;

-- ---------- what the supervisor confirmed ----------
create table if not exists public.used_materials (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  -- pending: waits for the office. approved: issued to the job. dismissed: nothing issued.
  status text not null default 'pending' check (status in ('pending', 'approved', 'dismissed')),
  -- [{ name, code, color, section, lengthMm, unit, qty, plan, itemId, source }]
  lines jsonb not null check (jsonb_typeof(lines) = 'array'),
  confirmed_at timestamptz not null default now(),
  confirmed_by uuid references public.profiles (id) on delete set null,
  settled_at timestamptz,
  settled_by uuid references public.profiles (id) on delete set null,
  -- What the office issued, as sent: [{ item_id, quantity, unit_cost }]
  issued jsonb
);
create unique index if not exists used_materials_one_pending on public.used_materials (order_id) where status = 'pending';
create index if not exists used_materials_order_idx on public.used_materials (order_id);
create index if not exists used_materials_confirmed_by_idx on public.used_materials (confirmed_by);
create index if not exists used_materials_settled_by_idx on public.used_materials (settled_by);

alter table public.used_materials enable row level security;
drop policy if exists "read money users" on public.used_materials;
create policy "read money users" on public.used_materials for select to authenticated
  using (public.is_money_user());
-- Written only by the functions below.
revoke all on public.used_materials from public, anon, authenticated;
grant select on public.used_materials to authenticated;

create or replace function public.finish_production(p_order uuid, p_files jsonb, p_lines jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  st text;
  f jsonb;
  l jsonb;
  v_path text;
  v_qty numeric;
  v_plan numeric;
  v_item uuid;
  v_name text;
  clean jsonb := '[]'::jsonb;
  num constant text := '^[0-9]{1,6}([.][0-9]{1,4})?$';
begin
  if public.current_role_of_user() is null
     or public.current_role_of_user() not in ('technician', 'partner', 'accountant') then
    raise exception 'Not authorised';
  end if;
  select status into st from public.orders where id = p_order for update;
  if st is distinct from 'in_production' then
    raise exception 'NOT_IN_PRODUCTION';
  end if;
  if jsonb_typeof(p_files) is distinct from 'array' or jsonb_array_length(p_files) not between 1 and 4 then
    raise exception 'PAPER_PHOTO_REQUIRED';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 400 then
    raise exception 'QUANTITIES_REQUIRED';
  end if;

  for l in select * from jsonb_array_elements(p_lines) loop
    v_name := left(btrim(coalesce(l ->> 'name', '')), 200);
    -- Every item has a quantity; zero means it was not used.
    if v_name = '' or coalesce(l ->> 'qty', '') !~ num then
      raise exception 'QUANTITIES_REQUIRED';
    end if;
    v_qty := (l ->> 'qty')::numeric;
    v_plan := case when coalesce(l ->> 'plan', '') ~ num then (l ->> 'plan')::numeric end;
    v_item := null;
    if coalesce(l ->> 'itemId', '') ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' then
      select i.id into v_item from public.inventory_items i where i.id = (l ->> 'itemId')::uuid and not i.per_job;
    end if;
    clean := clean || jsonb_build_array(jsonb_build_object(
      'name', v_name,
      'code', left(coalesce(l ->> 'code', ''), 60),
      'color', left(coalesce(l ->> 'color', ''), 40),
      'section', left(coalesce(l ->> 'section', ''), 20),
      'lengthMm', case when coalesce(l ->> 'lengthMm', '') ~ num then (l ->> 'lengthMm')::numeric else 0 end,
      'unit', left(coalesce(l ->> 'unit', ''), 20),
      'qty', v_qty,
      'plan', v_plan,
      'itemId', v_item,
      'source', case when l ->> 'source' in ('file', 'paper', 'added') then l ->> 'source' else 'added' end));
  end loop;

  perform set_config('app.finish_production', '1', true);
  for f in select * from jsonb_array_elements(p_files) loop
    v_path := coalesce(f ->> 'path', '');
    if v_path not like 'orders/' || p_order::text || '/used-%'
       or not exists (select 1 from storage.objects o where o.bucket_id = 'attachments' and o.name = v_path) then
      raise exception 'PAPER_PHOTO_REQUIRED';
    end if;
    insert into public.order_attachments (order_id, name, storage_path, size, mime_type, kind, uploaded_by)
    values (p_order, left(coalesce(nullif(btrim(f ->> 'name'), ''), 'ورقة الخامات.jpg'), 200), v_path,
            case when coalesce(f ->> 'size', '') ~ '^[0-9]{1,8}$' then (f ->> 'size')::integer else 0 end,
            left(coalesce(f ->> 'mime', 'image/jpeg'), 60), 'used_materials', auth.uid());
  end loop;
  perform set_config('app.finish_production', '', true);

  -- Sent back to production and finished again: the newer count is the one that waits.
  delete from public.used_materials where order_id = p_order and status = 'pending';
  insert into public.used_materials (order_id, lines, confirmed_by) values (p_order, clean, auth.uid());

  update public.orders
     set status = 'ready_for_installation', production_ended_at = now(), production_ended_by = auth.uid()
   where id = p_order;
  insert into public.order_status_history (order_id, status, changed_by)
  values (p_order, 'ready_for_installation', auth.uid());
end $$;
revoke all on function public.finish_production(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.finish_production(uuid, jsonb, jsonb) to authenticated;

-- ---------- the office's one press ----------
-- p_lines: [{ item_id, quantity, unit_cost? }], as issue_material_list (0071).
create or replace function public.approve_used_materials(p_id uuid, p_lines jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  u record;
  n integer;
begin
  if not public.is_money_user() then
    raise exception 'Not authorised';
  end if;
  select * into u from public.used_materials where id = p_id for update;
  if not found or u.status <> 'pending' then
    raise exception 'USED_ALREADY_SETTLED';
  end if;
  if exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p_lines) = 'array' then p_lines else '[]'::jsonb end) x
               join public.inventory_items i on i.id::text = x ->> 'item_id' where i.per_job) then
    raise exception 'PER_JOB_ITEM_NOT_STOCK';
  end if;
  n := public.issue_material_list(u.order_id, current_date, 'أكدها مشرف الفنيين', p_lines);
  if n = 0 then
    raise exception 'NOTHING_TO_ISSUE';
  end if;
  update public.used_materials
     set status = 'approved', settled_at = now(), settled_by = auth.uid(), issued = p_lines
   where id = p_id;
  return n;
end $$;
revoke all on function public.approve_used_materials(uuid, jsonb) from public, anon;
grant execute on function public.approve_used_materials(uuid, jsonb) to authenticated;

-- Already issued by hand, or nothing to issue: it stops waiting, the count and the photo stay.
create or replace function public.dismiss_used_materials(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_money_user() then
    raise exception 'Not authorised';
  end if;
  update public.used_materials
     set status = 'dismissed', settled_at = now(), settled_by = auth.uid()
   where id = p_id and status = 'pending';
  if not found then
    raise exception 'USED_ALREADY_SETTLED';
  end if;
end $$;
revoke all on function public.dismiss_used_materials(uuid) from public, anon;
grant execute on function public.dismiss_used_materials(uuid) to authenticated;

-- ---------- the stages ----------
-- As 0077, plus for a technician: each stage only from the one before it, the
-- end of production only through finish_production(), and no installation for
-- the supervisor.
create or replace function public.advance_order_stage(p_order uuid, p_status text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  r text := public.current_role_of_user();
  st text;
begin
  if r is null then
    raise exception 'Not authorised';
  end if;
  if r = 'sales' then
    -- Sales: only quotation -> approved, only on an order of their own customer.
    if p_status <> 'approved' or not exists (
         select 1 from public.orders o join public.customers c on c.id = o.customer_id
          where o.id = p_order and o.status = 'quotation' and c.assigned_to = auth.uid()) then
      raise exception 'Not authorised';
    end if;
  end if;
  if r = 'technician' then
    if p_status = 'ready_for_installation' then
      raise exception 'PAPER_PHOTO_REQUIRED';
    end if;
    if p_status not in ('in_production', 'installing', 'completed')
       or (p_status <> 'in_production' and public.is_production_only()) then
      raise exception 'Technicians may only run production and installation';
    end if;
    select status into st from public.orders where id = p_order for update;
    if st is distinct from (case p_status when 'in_production' then 'approved'
                                          when 'installing' then 'ready_for_installation'
                                          else 'installing' end) then
      raise exception 'STAGE_CHANGED';
    end if;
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

notify pgrst, 'reload schema';

commit;
