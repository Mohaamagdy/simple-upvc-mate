-- Measuring an opening from a photo (Art Bot, phase A): the accuracy trials.
--
-- A photo of an opening with a reference beside it (red bricks before the
-- plaster, an A4 sheet folded like a tent or an ID card standing on the sill)
-- gives an approximate size. Photos are NOT kept: only an opening the sales
-- person marks as a trial is saved here, to be compared with the tape
-- measurement taken at the site visit.
--
-- * At most 5 trials per customer and per Art Bot session.
-- * A trial keeps a small thumbnail (~40 KB, boxes drawn on it) in the private
--   "measure-trials" bucket, only until the real size is entered or 30 days
--   pass (removed by the app / the opening-from-photo function).
-- * The price per m² of the line at the time is kept, so the error can be
--   shown in money: same specs, estimated area vs real area.
-- * The creator and the partners see a trial; others do not.

create table if not exists public.measure_trials (
  id uuid primary key default gen_random_uuid(),
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  customer_id uuid references public.customers (id) on delete set null,
  batch text not null default '',
  reference text not null check (reference in ('a4', 'card', 'brick')),
  brick_kind text not null default '',
  est_width_mm integer not null check (est_width_mm > 0),
  est_height_mm integer not null check (est_height_mm > 0),
  confidence text not null default 'medium' check (confidence in ('high', 'medium', 'low')),
  price_m2 numeric not null default 0 check (price_m2 >= 0),
  model text not null default '',
  actual_width_mm integer check (actual_width_mm is null or actual_width_mm > 0),
  actual_height_mm integer check (actual_height_mm is null or actual_height_mm > 0),
  actual_at timestamptz,
  photo_path text,
  created_at timestamptz not null default now()
);

create index if not exists measure_trials_created_by_idx on public.measure_trials (created_by, created_at desc);
create index if not exists measure_trials_customer_idx on public.measure_trials (customer_id);
create index if not exists measure_trials_photo_idx on public.measure_trials (created_at) where photo_path is not null;

alter table public.measure_trials enable row level security;

drop policy if exists "read own or partner" on public.measure_trials;
drop policy if exists "insert own" on public.measure_trials;
drop policy if exists "update own or partner" on public.measure_trials;
drop policy if exists "delete own or partner" on public.measure_trials;

create policy "read own or partner" on public.measure_trials for select to authenticated
  using (created_by = (select auth.uid()) or public.current_role_of_user() = 'partner');
create policy "insert own" on public.measure_trials for insert to authenticated
  with check (created_by = (select auth.uid())
              and public.current_role_of_user() in ('partner', 'accountant', 'sales'));
create policy "update own or partner" on public.measure_trials for update to authenticated
  using (created_by = (select auth.uid()) or public.current_role_of_user() = 'partner')
  with check (created_by = (select auth.uid()) or public.current_role_of_user() = 'partner');
create policy "delete own or partner" on public.measure_trials for delete to authenticated
  using (created_by = (select auth.uid()) or public.current_role_of_user() = 'partner');

-- Only the real size, the link to the customer and the photo may change later.
revoke all on public.measure_trials from anon, authenticated;
grant select, insert, delete on public.measure_trials to authenticated;
grant update (actual_width_mm, actual_height_mm, actual_at, photo_path, customer_id) on public.measure_trials to authenticated;

-- At most 5 trials per customer and per Art Bot session.
create or replace function public.measure_trials_limit()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.customer_id is not null
     and (select count(*) from public.measure_trials where customer_id = new.customer_id and id <> new.id) >= 5 then
    raise exception 'measure_trials: at most 5 trials per customer';
  end if;
  if new.batch <> ''
     and (select count(*) from public.measure_trials where batch = new.batch and id <> new.id) >= 5 then
    raise exception 'measure_trials: at most 5 trials per session';
  end if;
  return new;
end $$;
revoke execute on function public.measure_trials_limit() from public, anon, authenticated;

drop trigger if exists measure_trials_limit on public.measure_trials;
create trigger measure_trials_limit before insert or update of customer_id on public.measure_trials
  for each row execute function public.measure_trials_limit();

-- ---------- the thumbnails: private, small, JPEG only ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('measure-trials', 'measure-trials', false, 150000, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = 150000, allowed_mime_types = array['image/jpeg'];

-- Path: <user id>/<trial id>.jpg
drop policy if exists "measure trials read" on storage.objects;
drop policy if exists "measure trials insert" on storage.objects;
drop policy if exists "measure trials delete" on storage.objects;

create policy "measure trials read" on storage.objects for select to authenticated
  using (bucket_id = 'measure-trials'
         and ((storage.foldername(name))[1] = (select auth.uid())::text
              or public.current_role_of_user() = 'partner'));
create policy "measure trials insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'measure-trials'
              and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "measure trials delete" on storage.objects for delete to authenticated
  using (bucket_id = 'measure-trials'
         and ((storage.foldername(name))[1] = (select auth.uid())::text
              or public.current_role_of_user() = 'partner'));
