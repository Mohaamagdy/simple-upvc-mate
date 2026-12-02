-- Every confirmed customer payment gets a receipt number: 1, 2, 3 ...
-- Assigned by the database the moment a payment becomes confirmed (entered
-- confirmed by a partner/accountant, or confirmed later from a sales request).
-- Pending and rejected payments have none: no money was acknowledged, so no
-- receipt may be printed. Numbers are never reused, even if a payment is
-- later deleted (the gap is visible, and the deletion is in audit_log).

create sequence if not exists public.payment_receipt_seq;

alter table public.payments
  add column if not exists receipt_no bigint unique;

create or replace function public.assign_receipt_no()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'confirmed' and new.receipt_no is null then
    new.receipt_no := nextval('public.payment_receipt_seq');
  end if;
  return new;
end $$;

revoke execute on function public.assign_receipt_no() from public, anon, authenticated;

drop trigger if exists assign_receipt_no on public.payments;
create trigger assign_receipt_no
  before insert or update of status on public.payments
  for each row execute function public.assign_receipt_no();

-- Nobody sets or changes a receipt number by hand.
create or replace function public.guard_receipt_no()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.receipt_no is not null and new.receipt_no is distinct from old.receipt_no then
    raise exception 'Receipt numbers cannot be changed';
  end if;
  return new;
end $$;

revoke execute on function public.guard_receipt_no() from public, anon, authenticated;

drop trigger if exists guard_receipt_no on public.payments;
create trigger guard_receipt_no
  before update on public.payments
  for each row execute function public.guard_receipt_no();

-- Existing confirmed payments, oldest first.
update public.payments p set receipt_no = nextval('public.payment_receipt_seq')
  from (select id from public.payments
         where status = 'confirmed' and receipt_no is null
         order by date, id) o
 where p.id = o.id;
