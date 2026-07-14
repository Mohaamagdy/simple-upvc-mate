-- An employee who has ever been paid cannot be deleted: the foreign key from
-- payroll_entries refuses it, and rightly so — salary history is the last thing
-- that should quietly disappear.
--
-- So people LEAVE rather than get erased: `active = false` takes them out of
-- the payroll dropdown while every salary they were ever paid stays on record.
alter table public.employees
  add column if not exists active boolean not null default true;
