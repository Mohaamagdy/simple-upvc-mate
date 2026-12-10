-- Quotations built in the app instead of Excel.
--
-- orders.quote holds the quotation itself: one entry per window/door (place,
-- type, width x height x count, glass, colours, lock, georgian, mesh, the
-- list price per m2 and the price actually offered), plus transport &
-- installation, validity date and the payment split. order.total, total_area
-- and item_count are written from it on save, so approving the quotation
-- needs no retyping. Null = an older quotation that lives in an Excel file.
--
-- company_settings.quote_config holds the price list, option lists, the
-- discount cap for sales, terms and notes. Empty = the app's defaults.
-- (Read by every user; written by money users — existing policies.)

alter table public.orders add column if not exists quote jsonb;
comment on column public.orders.quote is 'Quotation built in the app: lines (dimensions, specs, list and agreed price per m2), transport, validity, payment split. Null for Excel-only quotations.';

alter table public.company_settings add column if not exists quote_config jsonb not null default '{}'::jsonb;
comment on column public.company_settings.quote_config is 'Quotation price list, option lists, sales discount cap, terms and notes. Empty = app defaults.';
