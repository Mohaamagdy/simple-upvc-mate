-- production_logs was created in 0006 but never used by the app, and the live
-- database doesn't have it. Dropping it here makes a database rebuilt from these
-- migrations match production. On production this is a no-op.
drop table if exists public.production_logs;
