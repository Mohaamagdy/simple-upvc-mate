-- 0036: who may use Art Bot (reading quotation lines from a message/photo).
--
-- profiles.ai_enabled is on for everyone by default; a partner switches it
-- off per user in Settings → Users. Technicians never get it (the app and the
-- quote-from-text edge function both check the role as well), so the default
-- does not matter for them.
--
-- Like role and active, only a partner may change it: guard_profile_update
-- (0016/0031) gets ai_enabled added to its partner-only list. Everything else
-- in the trigger is unchanged.

alter table public.profiles add column if not exists ai_enabled boolean not null default true;
comment on column public.profiles.ai_enabled is 'May use Art Bot (AI reading of messages/photos). Partner-only to change.';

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
          or new.active is distinct from old.active
          or new.ai_enabled is distinct from old.ai_enabled) then
    raise exception 'Only a partner can change roles';
  end if;
  if new.id = auth.uid() and not new.active then
    raise exception 'CANNOT_DEACTIVATE_SELF';
  end if;
  return new;
end $function$;
