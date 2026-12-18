-- Job files: a materials file and a cutting file (the order card). "quotation"
-- stays for a quotation uploaded as a file; "drawing" stays for old rows.
alter table public.order_attachments drop constraint if exists order_attachments_kind_check;
alter table public.order_attachments add constraint order_attachments_kind_check
  check (kind = any (array['quotation', 'drawing', 'materials', 'cutting']));
