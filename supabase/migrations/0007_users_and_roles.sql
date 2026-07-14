-- Users & roles management (partners only)
--
-- Applied via Supabase MCP. Two things:
--   1. profiles.email, so the Users screen can show who a login belongs to.
--   2. partners may change anyone's name/role; the accountant still cannot
--      (the existing self-update policy only lets them touch their own row).

alter table public.profiles add column if not exists email text not null default '';

update public.profiles p
   set email = u.email
  from auth.users u
 where u.id = p.id and p.email = '';

create policy "profiles partners manage"
  on public.profiles for update to authenticated
  using (public.current_role_of_user() = 'partner')
  with check (true);

create policy "profiles partners delete"
  on public.profiles for delete to authenticated
  using (public.current_role_of_user() = 'partner');

-- NOTE: creating an actual login needs the service-role key, which must never
-- reach the browser. That lives in the `admin-users` edge function
-- (supabase/functions/admin-users/index.ts), which checks the caller is a
-- partner before creating or deleting anyone.
