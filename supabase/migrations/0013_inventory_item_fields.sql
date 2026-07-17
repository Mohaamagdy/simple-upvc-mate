-- Inventory items: add optional descriptive/dimension fields so profiles and
-- accessories can carry a code, brand and physical size. All nullable — existing
-- items stay valid and none of these are required when creating an item.
-- length/width are stored in centimetres (cm).
alter table public.inventory_items
  add column if not exists item_code text,
  add column if not exists brand text,
  add column if not exists length numeric,
  add column if not exists width numeric;

comment on column public.inventory_items.item_code is
  'Optional manual item/SKU code entered by the operator.';
comment on column public.inventory_items.brand is
  'Optional brand / manufacturer name.';
comment on column public.inventory_items.length is
  'Optional length in centimetres (cm).';
comment on column public.inventory_items.width is
  'Optional width in centimetres (cm).';
