-- Production and installation are STAMPED, not typed.
--
-- Supersedes the m²/pieces production log from 0006. The technician presses
-- Start and End on the shop floor; the accountant marks the installation done.
-- Each press records who did it and exactly when, so duration falls out of the
-- data instead of being estimated by anyone.
--
-- A job's "produced area" is now the area of a job whose production actually
-- ended — a fact, rather than a number somebody typed in.

alter table public.orders
  add column production_started_at   timestamptz,
  add column production_ended_at     timestamptz,
  add column installation_started_at timestamptz,
  add column installed_at            timestamptz,
  add column production_started_by   uuid references public.profiles (id),
  add column production_ended_by     uuid references public.profiles (id),
  add column installed_by            uuid references public.profiles (id);

drop table if exists public.production_logs;

create index on public.orders (production_ended_at);
create index on public.orders (installed_at);
