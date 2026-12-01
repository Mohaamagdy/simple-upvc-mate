-- Close the policies the security scan flagged as "let everyone through".
--
-- 1. categories / company_settings: still on the 0001 "true" policies.
--    Read: any real user (the app loads them for every role).
--    Insert/update: partner + accountant only. Delete stays partners-only.
-- 2. profiles: money users see everyone; other roles see only their own row.
--    The partners-manage policy no longer ends in WITH CHECK (true).
-- 3. storage "attachments": files were readable/uploadable by any login,
--    which leaked quotation prices and supplier invoices to technician/sales.
--    Now: partner/accountant -> everything; sales -> orders/<their order>/ only;
--    technician -> nothing. Paths are orders/<uuid>/... and purchases/<uuid>/...

-- ---------- categories & company_settings ----------
do $$
declare t text;
begin
  foreach t in array array['categories', 'company_settings']
  loop
    execute format('drop policy if exists "read all" on public.%I', t);
    execute format('drop policy if exists "insert all" on public.%I', t);
    execute format('drop policy if exists "update all" on public.%I', t);
    execute format('create policy "read any user" on public.%I
      for select to authenticated
      using (public.current_role_of_user() is not null)', t);
    execute format('create policy "insert money users" on public.%I
      for insert to authenticated with check (public.is_money_user())', t);
    execute format('create policy "update money users" on public.%I
      for update to authenticated using (public.is_money_user())
      with check (public.is_money_user())', t);
  end loop;
end $$;

-- ---------- profiles ----------
drop policy if exists "profiles readable by authenticated" on public.profiles;
create policy "profiles read" on public.profiles
  for select to authenticated
  using (public.is_money_user() or id = auth.uid());

drop policy if exists "profiles partners manage" on public.profiles;
create policy "profiles partners manage" on public.profiles
  for update to authenticated
  using (public.current_role_of_user() = 'partner')
  with check (public.current_role_of_user() = 'partner');

-- ---------- storage: attachments bucket ----------
create or replace function public.can_access_attachment(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when public.is_money_user() then true
    when public.is_sales_user()
         and (storage.foldername(p_name))[1] = 'orders'
         and (storage.foldername(p_name))[2]
             ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then public.owns_order(((storage.foldername(p_name))[2])::uuid)
    else false
  end
$$;

revoke execute on function public.can_access_attachment(text) from public, anon;
grant execute on function public.can_access_attachment(text) to authenticated;

drop policy if exists "attachments read" on storage.objects;
create policy "attachments read" on storage.objects
  for select to authenticated
  using (bucket_id = 'attachments' and public.can_access_attachment(name));

drop policy if exists "attachments insert" on storage.objects;
create policy "attachments insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'attachments' and public.can_access_attachment(name));
