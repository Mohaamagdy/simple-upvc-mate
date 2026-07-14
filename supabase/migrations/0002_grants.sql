-- Grants required on newer Supabase projects (no default privileges on public).
-- Logged-in users get table access; row-level policies still decide what rows
-- they may touch. The anonymous role gets nothing: login is required for all.

grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on all functions in schema public to authenticated;

alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public
  grant execute on functions to authenticated;
