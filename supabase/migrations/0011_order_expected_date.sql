-- Phase 4 (operations): give every order a promised/expected date so the app
-- can surface what is late and what is next. Nullable — existing orders and
-- quick quotations simply have no date yet.
alter table public.orders
  add column if not exists expected_date date;

comment on column public.orders.expected_date is
  'Promised delivery/installation date. Used to flag delayed jobs and sort by urgency.';
