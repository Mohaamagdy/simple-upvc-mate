-- When did a customer reach its current stage? Needed to count deals won and
-- lost per month on the partner dashboard. Set automatically on every stage
-- change; existing customers start from when they were created.

alter table public.customers
  add column if not exists stage_changed_at timestamptz not null default now();

update public.customers set stage_changed_at = created_at;

create or replace function public.stamp_customer_stage()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.stage is distinct from old.stage then
    new.stage_changed_at := now();
  end if;
  return new;
end $$;

revoke execute on function public.stamp_customer_stage() from public, anon, authenticated;

drop trigger if exists stamp_customer_stage on public.customers;
create trigger stamp_customer_stage
  before update of stage on public.customers
  for each row execute function public.stamp_customer_stage();
