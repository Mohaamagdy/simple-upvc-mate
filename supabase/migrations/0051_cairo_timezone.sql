-- 0051: the database's calendar is Cairo's.
-- current_date (column defaults, issue_material, the "can't close this month" rule)
-- and timestamptz::date were read in UTC, so between midnight and 2 am Cairo
-- they still said yesterday. Stored moments do not change, only how a day is read.
-- The closed-month guards already convert with "at time zone 'Africa/Cairo'".
alter database postgres set timezone to 'Africa/Cairo';
