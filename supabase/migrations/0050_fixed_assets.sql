-- Fixed assets (الأصول الثابتة): machines, vehicles, tools, furniture.
-- A thing worth keeping for years is not an expense the month it is bought:
-- it is an asset that loses part of its value every month (depreciation,
-- straight line from the purchase month).
--
-- How it was paid:
--   account     — paid in full from an account (money leaves it that day)
--   installment — a down payment from an account, the rest by the linked
--                 fixed obligation; its paid installments repay the loan
--                 instead of counting as an expense (the interest part is a cost)
--   opening     — owned before the system: no money moved
-- Selling or scrapping it records the date and what came in.

create table if not exists public.fixed_assets (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  category text not null default 'machines'
    check (category in ('machines', 'vehicles', 'tools', 'furniture')),
  purchase_date date not null,
  cost numeric(14,2) not null check (cost > 0),
  salvage numeric(14,2) not null default 0 check (salvage >= 0),
  life_months int not null check (life_months between 1 and 600),
  funding text not null check (funding in ('account', 'installment', 'opening')),
  account_id uuid references public.accounts (id),
  obligation_id uuid unique references public.fixed_obligations (id),
  down_payment numeric(14,2) not null default 0 check (down_payment >= 0),
  disposed_at date,
  disposal_amount numeric(14,2) check (disposal_amount >= 0),
  disposal_account_id uuid references public.accounts (id),
  notes text not null default '',
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references public.profiles (id),
  constraint fixed_assets_salvage_below_cost check (salvage < cost),
  constraint fixed_assets_down_below_cost check (down_payment <= cost),
  constraint fixed_assets_funding_fields check (
    case funding
      when 'account' then account_id is not null and obligation_id is null and down_payment = 0
      when 'installment' then obligation_id is not null and (down_payment = 0 or account_id is not null)
      else account_id is null and obligation_id is null and down_payment = 0
    end),
  constraint fixed_assets_disposal_fields check (
    (disposed_at is null) = (disposal_amount is null)
    and (disposed_at is null or disposed_at >= purchase_date)
    and (coalesce(disposal_amount, 0) = 0 or disposal_account_id is not null))
);

create index if not exists fixed_assets_account_idx on public.fixed_assets (account_id);
create index if not exists fixed_assets_disposal_account_idx on public.fixed_assets (disposal_account_id);
create index if not exists fixed_assets_created_by_idx on public.fixed_assets (created_by);

alter table public.fixed_assets enable row level security;
drop policy if exists "read money users" on public.fixed_assets;
create policy "read money users" on public.fixed_assets for select to authenticated using (public.is_money_user());
drop policy if exists "insert money users" on public.fixed_assets;
create policy "insert money users" on public.fixed_assets for insert to authenticated with check (public.is_money_user());
drop policy if exists "update money users" on public.fixed_assets;
create policy "update money users" on public.fixed_assets for update to authenticated
  using (public.is_money_user()) with check (public.is_money_user());
drop policy if exists "delete partners only" on public.fixed_assets;
create policy "delete partners only" on public.fixed_assets for delete to authenticated
  using (public.current_role_of_user() = 'partner');
grant select, insert, update, delete on public.fixed_assets to authenticated;

drop trigger if exists audit on public.fixed_assets;
create trigger audit after insert or update or delete on public.fixed_assets
  for each row execute function public.write_audit();

-- Closed months (0049): the purchase sits in its purchase month, a sale in its
-- sale month. Renaming or re-noting an asset is always allowed.
create or replace function public.guard_closed_asset()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public.raise_if_closed(new.purchase_date);
    perform public.raise_if_closed(new.disposed_at);
  elsif tg_op = 'DELETE' then
    perform public.raise_if_closed(old.purchase_date);
    perform public.raise_if_closed(old.disposed_at);
  else
    if (to_jsonb(new) - 'name' - 'notes' - 'category' - 'disposed_at' - 'disposal_amount' - 'disposal_account_id')
       is distinct from (to_jsonb(old) - 'name' - 'notes' - 'category' - 'disposed_at' - 'disposal_amount' - 'disposal_account_id') then
      perform public.raise_if_closed(old.purchase_date);
      perform public.raise_if_closed(new.purchase_date);
    end if;
    if new.disposed_at is distinct from old.disposed_at
       or new.disposal_amount is distinct from old.disposal_amount
       or new.disposal_account_id is distinct from old.disposal_account_id then
      perform public.raise_if_closed(old.disposed_at);
      perform public.raise_if_closed(new.disposed_at);
    end if;
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists guard_closed_period on public.fixed_assets;
create trigger guard_closed_period before insert or update or delete on public.fixed_assets
  for each row execute function public.guard_closed_asset();
revoke execute on function public.guard_closed_asset() from public, anon, authenticated;
