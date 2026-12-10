-- Dimensions are millimetres across the app.
--
-- inventory_items.length / width were entered in centimetres; they are now
-- entered and shown in millimetres, so existing values are multiplied by 10.
-- Run once. (Quotation line sizes live in orders.quote JSON and were metres;
-- the app converts those itself when it reads them, so no update is needed.)

update public.inventory_items set length = length * 10 where length is not null;
update public.inventory_items set width  = width  * 10 where width  is not null;

comment on column public.inventory_items.length is 'Length in millimetres.';
comment on column public.inventory_items.width  is 'Width in millimetres.';
