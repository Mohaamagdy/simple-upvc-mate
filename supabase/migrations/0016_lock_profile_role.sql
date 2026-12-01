-- Close a privilege escalation: the "profiles self-update name only via app"
-- policy let ANY user update ANY column of their own row, including `role`.
-- A technician or sales user could promote themselves to partner with one
-- API call. RLS cannot restrict columns, so a trigger does it:
--   * only a partner may change role or email (anyone's, including their own);
--   * everyone else may change only their own name (RLS already limits them
--     to their own row).
-- The service role (edge functions) has no auth.uid() and is allowed through.

create or replace function public.guard_profile_update()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    return new; -- service role / migrations
  end if;
  if new.id is distinct from old.id then
    raise exception 'Profile id cannot change';
  end if;
  if public.current_role_of_user() is distinct from 'partner'
     and (new.role is distinct from old.role
          or new.email is distinct from old.email
          or new.created_at is distinct from old.created_at) then
    raise exception 'Only a partner can change roles';
  end if;
  return new;
end $$;

drop trigger if exists guard_profile_update on public.profiles;
create trigger guard_profile_update
  before update on public.profiles
  for each row execute function public.guard_profile_update();

-- Nobody signed out should be able to call any of our functions.
revoke execute on function public.advance_order_stage(uuid, text) from public, anon;
revoke execute on function public.current_role_of_user() from public, anon;
revoke execute on function public.is_money_user() from public, anon;
revoke execute on function public.is_sales_user() from public, anon;
revoke execute on function public.owns_customer(uuid) from public, anon;
revoke execute on function public.owns_order(uuid) from public, anon;
revoke execute on function public.can_access_attachment(text) from public, anon;
revoke execute on function public.guard_profile_update() from public, anon, authenticated;

grant execute on function public.advance_order_stage(uuid, text) to authenticated;
grant execute on function public.current_role_of_user() to authenticated;
grant execute on function public.is_money_user() to authenticated;
grant execute on function public.is_sales_user() to authenticated;
grant execute on function public.owns_customer(uuid) to authenticated;
grant execute on function public.owns_order(uuid) to authenticated;
grant execute on function public.can_access_attachment(text) to authenticated;
