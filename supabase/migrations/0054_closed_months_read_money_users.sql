-- 0054: closed_months was readable by any signed-in account (USING true).
-- Only the reports page reads it, and that is for partners and accountants;
-- the closed-month guards are SECURITY DEFINER and don't depend on this policy.
drop policy if exists "read any user" on public.closed_months;
drop policy if exists "read money users" on public.closed_months;
create policy "read money users" on public.closed_months for select to authenticated
  using (public.is_money_user());
