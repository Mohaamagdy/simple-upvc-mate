-- Phase 4 (operations): map fingerprint-device records to employees. The
-- device's AC-No is stored once per employee so every monthly attendance
-- import lines up without relying on name spelling.
alter table public.employees
  add column if not exists attendance_id text;

comment on column public.employees.attendance_id is
  'Fingerprint device AC-No. Used to map attendance imports to this employee.';
