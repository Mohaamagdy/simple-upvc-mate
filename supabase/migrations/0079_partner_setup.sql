-- 0079: the partners' profit split: each partner's percentage, the month the
-- split counts from and what he was owed (or owed) on that day.
--
-- It lives in a table of its own because company_settings is read by every
-- login. Here only partners read or write: the accountant gets the partners'
-- names alone (for the list on a drawing), through partner_names().
--
-- Drawings stay in capital_movements as they are: a name typed another way
-- before this is linked to its partner in `partners[].aliases`, so no old row
-- is changed.
--
-- Safe to run twice; no existing row is touched.

begin;

create table if not exists public.partner_setup (
  id integer primary key default 1 check (id = 1),
  -- The split counts from the first day of this month.
  start_month text not null check (start_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  -- [{ id, name, share (percent), opening (+ owed to him, − he owes), aliases[] }]
  partners jsonb not null check (jsonb_typeof(partners) = 'array'),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid() references public.profiles (id) on delete set null
);
create index if not exists partner_setup_updated_by_idx on public.partner_setup (updated_by);

alter table public.partner_setup enable row level security;
drop policy if exists "partners only" on public.partner_setup;
create policy "partners only" on public.partner_setup for all to authenticated
  using (public.current_role_of_user() = 'partner')
  with check (public.current_role_of_user() = 'partner');
revoke all on public.partner_setup from public, anon;
grant select, insert, update, delete on public.partner_setup to authenticated;

-- write_audit() reads the row id as a uuid; this table has one row with id = 1
-- (as in 0055). The audit log itself is read by partners only.
create or replace function public.audit_partner_setup()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  o jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  n jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
begin
  if tg_op <> 'UPDATE' or o -> 'partners' is distinct from n -> 'partners' or o -> 'start_month' is distinct from n -> 'start_month' then
    insert into public.audit_log (actor, actor_role, table_name, row_id, action, old_row, new_row)
    values (auth.uid(), public.current_role_of_user(), tg_table_name, null, lower(tg_op), o, n);
  end if;
  return coalesce(new, old);
end $$;
revoke execute on function public.audit_partner_setup() from public, anon, authenticated;

drop trigger if exists audit on public.partner_setup;
create trigger audit after insert or update or delete on public.partner_setup
  for each row execute function public.audit_partner_setup();

-- The names alone, for whoever records a drawing.
create or replace function public.partner_names()
returns setof text
language sql
stable
security definer
set search_path = public
as $$
  select p ->> 'name'
    from public.partner_setup x, jsonb_array_elements(x.partners) p
   where public.is_money_user()
$$;
revoke all on function public.partner_names() from public, anon;
grant execute on function public.partner_names() to authenticated;

notify pgrst, 'reload schema';

commit;
