-- Performance fixes from the Supabase advisor. No behaviour change.
--
-- 1. Index every foreign key that had none (joins and deletes on the parent
--    otherwise scan the whole child table).
-- 2. Policies call auth.uid() once per query, not once per row:
--    `(select auth.uid())` instead of `auth.uid()`.
-- 3. profiles had two permissive UPDATE policies (partner / self); merged into
--    one with the same meaning. Who may change `role` is still enforced by the
--    guard_profile_update trigger (0016), not by this policy.
--
-- Left as they are, on purpose:
--  * "unused" indexes — the tables hold a handful of rows, so Postgres prefers
--    a full read; they start being used as the data grows.
--  * production_jobs is SECURITY DEFINER by design: technicians cannot read
--    `orders` (prices), so the view reads it for them and returns only the
--    columns without money, and only to partner/accountant/technician.
--  * the SECURITY DEFINER functions are the role checks and guarded actions;
--    each one checks the caller's role itself.

-- ---------- 1. foreign-key indexes ----------
create index if not exists account_transfers_created_by_idx on public.account_transfers (created_by);
create index if not exists capital_movements_created_by_idx on public.capital_movements (created_by);
create index if not exists order_attachments_uploaded_by_idx on public.order_attachments (uploaded_by);
create index if not exists order_materials_issued_by_idx on public.order_materials (issued_by);
create index if not exists order_status_history_changed_by_idx on public.order_status_history (changed_by);
create index if not exists order_status_history_order_id_idx on public.order_status_history (order_id);
create index if not exists orders_installed_by_idx on public.orders (installed_by);
create index if not exists orders_production_ended_by_idx on public.orders (production_ended_by);
create index if not exists orders_production_started_by_idx on public.orders (production_started_by);
create index if not exists purchase_attachments_uploaded_by_idx on public.purchase_attachments (uploaded_by);
create index if not exists purchase_items_item_id_idx on public.purchase_items (item_id);
create index if not exists stocktakes_counted_by_idx on public.stocktakes (counted_by);

-- ---------- 2 + 3. profiles ----------
drop policy if exists "profiles read" on public.profiles;
create policy "profiles read" on public.profiles for select to authenticated
  using (public.is_money_user() or id = (select auth.uid()));

drop policy if exists "profiles partners manage" on public.profiles;
drop policy if exists "profiles self-update name only via app" on public.profiles;
drop policy if exists "profiles update" on public.profiles;
create policy "profiles update" on public.profiles for update to authenticated
  using (public.current_role_of_user() = 'partner' or id = (select auth.uid()))
  with check (public.current_role_of_user() = 'partner' or id = (select auth.uid()));

-- ---------- 2. payments insert ----------
drop policy if exists "insert payments" on public.payments;
create policy "insert payments" on public.payments for insert to authenticated
  with check (
    public.is_money_user()
    or (public.is_sales_user()
        and public.owns_order(order_id)
        and status = 'pending'
        and account_id is null
        and reviewed_by is null
        and created_by = (select auth.uid()))
  );
