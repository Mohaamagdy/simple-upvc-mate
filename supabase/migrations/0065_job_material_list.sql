-- 0065: a job's materials file, read in the app.
--
-- The cutting program prints a Bill Of Materials (profiles in bars, steel,
-- accessories in pieces, gaskets in metres). The app reads that PDF in the
-- browser and keeps the result on the job:
--   { fileName, readAt, lines: [{ section, code, name, color, qty, unit,
--     lengthMm, itemId }] }
-- itemId is the warehouse item the line was matched to (by the program's code,
-- with the colour when it splits stock: "4274 WHITE"). The expected material
-- cost is this list at today's warehouse prices plus a glass estimate; with no
-- list, the hand-typed material_budget stays the expected cost.
-- Saving the list also reserves the stock (material_reservations, 0037), and
-- reservations are dropped when issued, so the list is kept here on its own.

alter table public.orders add column if not exists material_list jsonb;

comment on column public.orders.material_list is
  'Materials file read in the app (0065): {fileName, readAt, lines[]}; drives the expected material cost.';
