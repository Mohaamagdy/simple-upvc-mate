-- The admin-users edge function runs as service_role, but public.profiles was
-- created granting DML to 'authenticated' only. service_role bypasses RLS but
-- NOT table-level grants, so it hit "permission denied for table profiles" when
-- creating users. Grant it the same access authenticated already has.
grant select, insert, update, delete on public.profiles to service_role;
