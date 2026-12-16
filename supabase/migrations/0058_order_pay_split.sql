-- The agreed payment split (advance / before installation / after) of a job
-- entered without a quotation (an existing job): the quotation keeps its own.
alter table public.orders add column if not exists pay_split jsonb;
alter table public.orders drop constraint if exists orders_pay_split_shape;
alter table public.orders add constraint orders_pay_split_shape check (
  pay_split is null or (jsonb_typeof(pay_split) = 'array' and jsonb_array_length(pay_split) = 3)
);
