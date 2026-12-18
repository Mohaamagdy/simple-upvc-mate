-- 0063: a job's glass order file, and payments an engineer / design office
-- makes for its customers.
--
-- * order_attachments: a third job file kind, "glass" (the glass order),
--   beside the materials and cutting files.
-- * payments.paid_by_referrer: the engineer or office that paid this payment
--   for its customer. The money still lands on the customer's order (so the
--   customer's statement stays right); the office's statement shows who paid.
-- * add_referrer_payment: one office payment split over several of its
--   customers' orders, all rows in one transaction (each row still goes
--   through the payments table's own rules and triggers: who may insert,
--   closed months, receipt numbers).

alter table public.order_attachments drop constraint if exists order_attachments_kind_check;
alter table public.order_attachments add constraint order_attachments_kind_check
  check (kind = any (array['quotation', 'drawing', 'materials', 'cutting', 'glass']));

alter table public.payments
  add column if not exists paid_by_referrer uuid references public.referrers (id) on delete set null;
create index if not exists payments_paid_by_referrer_idx on public.payments (paid_by_referrer);

create or replace function public.add_referrer_payment(
  p_referrer uuid,
  p_date date,
  p_account uuid,
  p_note text,
  p_splits jsonb
) returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  sp jsonb;
  n integer := 0;
  ord record;
begin
  if not public.is_money_user() then
    raise exception 'Only partners and accountants record an office payment';
  end if;
  if not exists (select 1 from public.referrers where id = p_referrer) then
    raise exception 'Referrer not found';
  end if;
  if p_splits is null or jsonb_typeof(p_splits) <> 'array' or jsonb_array_length(p_splits) = 0 then
    raise exception 'Nothing to pay';
  end if;
  for sp in select * from jsonb_array_elements(p_splits) loop
    if coalesce((sp->>'amount')::numeric, 0) <= 0 then
      continue;
    end if;
    select o.id, c.referrer_id into ord
      from public.orders o join public.customers c on c.id = o.customer_id
     where o.id = (sp->>'order_id')::uuid;
    if not found then
      raise exception 'Order not found';
    end if;
    if ord.referrer_id is distinct from p_referrer then
      raise exception 'REFERRER_NOT_CUSTOMER';
    end if;
    insert into public.payments (order_id, amount, date, note, account_id, paid_by_referrer)
    values (ord.id, (sp->>'amount')::numeric, p_date, coalesce(p_note, ''), p_account, p_referrer);
    n := n + 1;
  end loop;
  if n = 0 then
    raise exception 'Nothing to pay';
  end if;
  return n;
end $$;

grant execute on function public.add_referrer_payment(uuid, date, uuid, text, jsonb) to authenticated;
