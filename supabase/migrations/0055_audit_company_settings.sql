-- Price lists (company_settings.quote_config) can now be changed by the
-- partners and the accountant, from the price lists page or the money
-- assistant. Every change goes to the audit log: who, when, before and after.
--
-- write_audit() can't be reused: it reads the row id as a uuid, and
-- company_settings has a single row with id = 1. This one logs row_id null.

create or replace function public.audit_company_settings()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if to_jsonb(old) = to_jsonb(new) then
    return new;
  end if;
  insert into public.audit_log (actor, actor_role, table_name, row_id, action, old_row, new_row)
  values (auth.uid(), public.current_role_of_user(), tg_table_name, null, 'update', to_jsonb(old), to_jsonb(new));
  return new;
end $$;

revoke execute on function public.audit_company_settings() from public, anon, authenticated;

drop trigger if exists audit on public.company_settings;
create trigger audit after update on public.company_settings
  for each row execute function public.audit_company_settings();
