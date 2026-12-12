-- Stock units (0043). Each item says what its quantity counts: عود (a bar),
-- قطعة, كيلو, لوح, … For bars the existing `length` (mm) is the bar length
-- (profiles 6000, reinforcing steel 2500 / 3000): stock, reservations,
-- issues and stocktakes count whole bars; purchases may be entered as bars
-- × length × price per metre (a 6.5 m bar simply costs more).
-- '' = not set (older items): quantities show without a unit.

alter table public.inventory_items add column if not exists unit text not null default '';
