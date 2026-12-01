-- Sales can record a payment; money users confirm or reject it.
-- Sales can edit their own order while it is still a quotation.
--
-- Payment states:
--   pending   : recorded by sales. No account yet. Counts nowhere.
--   confirmed : the money really arrived; carries the account it landed in.
--   rejected  : never arrived / wrong amount. Kept, with a reason, as a trail.
-- Every existing payment was entered by a partner/accountant -> confirmed.

alter table public.payments
  add column if not exists status text not null default 'confirmed',
  add column if not exists created_by uuid default auth.uid() references public.profiles (id),
  add column if not exists reviewed_by uuid references public.profiles (id),
  add column if not exists reviewed_at timestamptz,
  add column if not exists rejection_reason text not null default '';

alter table public.payments drop constraint if exists payments_status_check;
alter table public.payments
  add constraint payments_status_check
  check (status in ('pending', 'confirmed', 'rejected'));

create index if not exists payments_status_idx on public.payments (status)
  where status <> 'confirmed';
create index if not exists payments_created_by_idx on public.payments (created_by);
create index if not exists payments_reviewed_by_idx on public.payments (reviewed_by);

-- ---------- payments RLS ----------
drop policy if exists "read money users" on public.payments;
drop policy if exists "insert money users" on public.payments;

create policy "read payments" on public.payments
  for select to authenticated
  using (public.is_money_user()
         or (public.is_sales_user() and public.owns_order(order_id)));

-- Sales may only ever create a PENDING payment, with no account, on an order
-- of their own customer. Money users insert as before (default: confirmed).
create policy "insert payments" on public.payments
  for insert to authenticated
  with check (
    public.is_money_user()
    or (public.is_sales_user()
        and public.owns_order(order_id)
        and status = 'pending'
        and account_id is null
        and reviewed_by is null
        and created_by = auth.uid())
  );
-- "update money users" and "delete partners only" stay as they are.

-- ---------- confirm / reject ----------
create or replace function public.review_payment(
  p_payment uuid,
  p_approve boolean,
  p_account uuid default null,
  p_reason text default ''
) returns void language plpgsql security definer set search_path = public as $$
declare
  cur text;
begin
  if not public.is_money_user() then
    raise exception 'Only a partner or accountant can review payments';
  end if;

  select status into cur from public.payments where id = p_payment for update;
  if cur is null then
    raise exception 'Payment not found';
  end if;
  if cur <> 'pending' then
    raise exception 'This payment was already reviewed';
  end if;

  if p_approve then
    if p_account is null then
      raise exception 'Choose the account the money landed in';
    end if;
    update public.payments
       set status = 'confirmed', account_id = p_account,
           reviewed_by = auth.uid(), reviewed_at = now()
     where id = p_payment;
  else
    if coalesce(btrim(p_reason), '') = '' then
      raise exception 'A rejection needs a reason';
    end if;
    update public.payments
       set status = 'rejected', rejection_reason = btrim(p_reason),
           reviewed_by = auth.uid(), reviewed_at = now()
     where id = p_payment;
  end if;
end $$;

revoke execute on function public.review_payment(uuid, boolean, uuid, text) from public, anon;
grant execute on function public.review_payment(uuid, boolean, uuid, text) to authenticated;

-- ---------- sales edits their own quotation ----------
drop policy if exists "update money users" on public.orders;
create policy "update orders" on public.orders
  for update to authenticated
  using (public.is_money_user()
         or (public.is_sales_user()
             and public.owns_customer(customer_id)
             and status = 'quotation'))
  with check (public.is_money_user()
              or (public.is_sales_user()
                  and public.owns_customer(customer_id)
                  and status = 'quotation'));
