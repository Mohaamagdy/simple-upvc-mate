-- 0078: a third kind of other income, "تصنيع للغير": windows the workshop makes
-- for someone else, with no installation. The money stays an other income
-- (treasury and net profit, not sales). The m² and the number of windows count
-- in the productivity of the month they were MADE in, which may differ from the
-- month the money came in.
--
-- Safe to run twice; existing rows are not touched.

begin;

alter table public.other_income drop constraint if exists other_income_kind_check;
alter table public.other_income
  add constraint other_income_kind_check check (kind in ('scrap', 'other', 'for_others'));

alter table public.other_income add column if not exists made_on date;
alter table public.other_income add column if not exists area_m2 numeric(12, 3);
alter table public.other_income add column if not exists window_count integer;

-- The three go together, on this kind only; all empty on a later instalment.
alter table public.other_income drop constraint if exists other_income_for_others_check;
alter table public.other_income
  add constraint other_income_for_others_check check (
    (made_on is null and area_m2 is null and window_count is null)
    or (kind = 'for_others' and made_on is not null
        and area_m2 is not null and area_m2 > 0
        and window_count is not null and window_count > 0)
  );

-- Technicians cannot read other_income (0056). Their production page needs the
-- metres, so this gives them the date, m² and windows, and no money.
create or replace function public.made_for_others()
returns table (id uuid, made_on date, area_m2 numeric, window_count integer)
language sql
stable
security definer
set search_path = public
as $$
  select x.id, x.made_on, x.area_m2, x.window_count
    from public.other_income x
   where x.made_on is not null
     and public.current_role_of_user() in ('partner', 'accountant', 'technician')
$$;

revoke all on function public.made_for_others() from public, anon;
grant execute on function public.made_for_others() to authenticated;

notify pgrst, 'reload schema';

commit;
