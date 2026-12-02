-- 0031: deactivate a login without deleting it.
--
-- A deactivated user keeps their name on everything they did (payments,
-- customers, audit log) but can do nothing: current_role_of_user() returns
-- NULL for them, so every RLS policy and every RPC treats them as nobody —
-- immediately, even while their old access token is still valid. The
-- admin-users edge function also bans the auth login so they cannot sign in
-- again.
--
-- Only a partner changes `active`, nobody deactivates themselves, and the
-- last active partner can be neither deactivated nor demoted.

alter table public.profiles add column if not exists active boolean not null default true;

create or replace function public.current_role_of_user()
 returns text
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select role from public.profiles where id = auth.uid() and active
$function$;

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
          or new.active is distinct from old.active) then
    raise exception 'Only a partner can change roles';
  end if;
  if new.id = auth.uid() and not new.active then
    raise exception 'CANNOT_DEACTIVATE_SELF';
  end if;
  return new;
end $function$;
