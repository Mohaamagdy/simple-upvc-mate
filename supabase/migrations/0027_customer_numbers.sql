-- Every customer gets a number, starting at 3000, so two people with the same
-- name are never confused. Assigned by the database (sales users can't see
-- other customers, so the browser could not pick a safe number), never reused,
-- never changed.

create sequence if not exists public.customer_no_seq start 3000 minvalue 3000;

alter table public.customers
  add column if not exists customer_no bigint unique;

-- Existing customers, oldest first.
update public.customers c set customer_no = nextval('public.customer_no_seq')
  from (select id from public.customers where customer_no is null order by created_at, id) o
 where c.id = o.id;

alter table public.customers
  alter column customer_no set default nextval('public.customer_no_seq'),
  alter column customer_no set not null;

create or replace function public.guard_customer_no()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.customer_no is distinct from old.customer_no then
    raise exception 'Customer numbers cannot be changed';
  end if;
  return new;
end $$;

revoke execute on function public.guard_customer_no() from public, anon, authenticated;

drop trigger if exists guard_customer_no on public.customers;
create trigger guard_customer_no
  before update on public.customers
  for each row execute function public.guard_customer_no();

-- The technician's job view carries the number too (installers ask for it).
create or replace view public.production_jobs as
 select o.id,
    o.number,
    o.customer_id,
    c.name as customer_name,
    c.mobile as customer_mobile,
    o.date,
    o.item_count,
    o.total_area,
    o.status,
    o.notes,
    o.created_at,
    o.production_started_at,
    o.production_ended_at,
    o.installation_started_at,
    o.installed_at,
    c.address as customer_address,
    c.customer_no
   from orders o
     join customers c on c.id = o.customer_id
  where current_role_of_user() = any (array['partner'::text, 'accountant'::text, 'technician'::text]);

-- (fix) A column default runs as the inserting user, who has no right to the
-- sequence. Assign the number in a SECURITY DEFINER trigger instead — which
-- also ignores any number the client tries to send.
alter table public.customers alter column customer_no drop default;

create or replace function public.assign_customer_no()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.customer_no := nextval('public.customer_no_seq');
  return new;
end $$;

revoke execute on function public.assign_customer_no() from public, anon, authenticated;

drop trigger if exists assign_customer_no on public.customers;
create trigger assign_customer_no
  before insert on public.customers
  for each row execute function public.assign_customer_no();
