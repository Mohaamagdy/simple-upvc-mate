-- 0073: proof of payment (an InstaPay screenshot, a bank slip, a supplier's
-- receipt) attached to the payment itself. Files live in the shared private
-- 'attachments' bucket under payments/<id>/ or supplier-payments/<id>/.

create table if not exists public.payment_attachments (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid references public.payments(id) on delete cascade,
  supplier_payment_id uuid references public.supplier_payments(id) on delete cascade,
  name text not null,
  storage_path text not null,
  size bigint not null default 0,
  mime_type text,
  uploaded_at timestamptz not null default now(),
  uploaded_by uuid default auth.uid(),
  constraint payment_attachments_one_payment
    check ((payment_id is null) <> (supplier_payment_id is null))
);

create index if not exists payment_attachments_payment_idx
  on public.payment_attachments (payment_id) where payment_id is not null;
create index if not exists payment_attachments_supplier_payment_idx
  on public.payment_attachments (supplier_payment_id) where supplier_payment_id is not null;

-- Who attached or removed what shows in the audit log, like the money itself.
drop trigger if exists audit on public.payment_attachments;
create trigger audit after insert or delete or update on public.payment_attachments
  for each row execute function public.write_audit();

-- ---------- who can do what ----------
-- Money users: everything but delete (partners only, like the payment and the
-- stored file). Sales: see the proof on payments of their own jobs, and attach
-- it to a payment they recorded that still waits for review.
alter table public.payment_attachments enable row level security;

drop policy if exists "read payment attachments" on public.payment_attachments;
create policy "read payment attachments" on public.payment_attachments for select to authenticated
  using (
    public.is_money_user()
    or (public.is_sales_user() and supplier_payment_id is null and exists (
          select 1 from public.payments p
           where p.id = payment_id and p.order_id is not null and public.owns_order(p.order_id)))
  );

drop policy if exists "insert payment attachments" on public.payment_attachments;
create policy "insert payment attachments" on public.payment_attachments for insert to authenticated
  with check (
    public.is_money_user()
    or (public.is_sales_user() and supplier_payment_id is null and exists (
          select 1 from public.payments p
           where p.id = payment_id and p.status = 'pending'
             and p.created_by = (select auth.uid())
             and p.order_id is not null and public.owns_order(p.order_id)))
  );

drop policy if exists "delete partners only" on public.payment_attachments;
create policy "delete partners only" on public.payment_attachments for delete to authenticated
  using (public.current_role_of_user() = 'partner');

revoke all on public.payment_attachments from anon;
grant select, insert, delete on public.payment_attachments to authenticated;

-- ---------- the stored files ----------
-- Sales may read and upload under payments/<id>/ for a payment of their own job.
-- Everything else stays as it was (money users: all; sales: their jobs' files).
create or replace function public.can_access_attachment(p_name text)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select case
    when public.is_money_user() then true
    when public.is_sales_user()
         and (storage.foldername(p_name))[1] = 'orders'
         and (storage.foldername(p_name))[2]
             ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then public.owns_order(((storage.foldername(p_name))[2])::uuid)
    when public.is_sales_user()
         and (storage.foldername(p_name))[1] = 'payments'
         and (storage.foldername(p_name))[2]
             ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then exists (
        select 1 from public.payments p
         where p.id = ((storage.foldername(p_name))[2])::uuid
           and p.order_id is not null and public.owns_order(p.order_id))
    else false
  end
$function$;

-- A cap on any one stored file. The app shrinks photos to about 200 KB and keeps
-- bill and payment files to 2 MB; job files (materials, cutting) keep their 10 MB.
update storage.buckets set file_size_limit = 10485760 where id = 'attachments';
