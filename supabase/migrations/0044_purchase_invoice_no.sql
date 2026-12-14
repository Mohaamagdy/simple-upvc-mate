-- The supplier's own invoice number, so a statement line can be matched to
-- the paper invoice. Free text ("F-1023"), empty when unknown.
alter table public.purchases add column if not exists invoice_no text not null default '';
