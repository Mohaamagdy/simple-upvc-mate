-- 0052: a fixed asset bought on credit from a supplier.
-- funding = 'supplier': the asset carries the supplier, and the database keeps
-- one bill for it on that supplier (total = cost, one line with no stock item,
-- no job and no expense category: it is neither stock nor a cost — the asset
-- is costed through depreciation). The supplier is then paid like any bill.
-- The bill follows the asset: it is made, changed and removed only through it.

alter table public.fixed_assets
  add column if not exists supplier_id uuid references public.suppliers (id),
  add column if not exists purchase_id uuid unique references public.purchases (id);
create index if not exists fixed_assets_supplier_idx on public.fixed_assets (supplier_id);

alter table public.fixed_assets drop constraint if exists fixed_assets_funding_check;
alter table public.fixed_assets add constraint fixed_assets_funding_check
  check (funding in ('account', 'installment', 'opening', 'supplier'));

alter table public.fixed_assets drop constraint if exists fixed_assets_funding_fields;
alter table public.fixed_assets add constraint fixed_assets_funding_fields check (
  (case funding
    when 'account' then account_id is not null and obligation_id is null and down_payment = 0
    when 'installment' then obligation_id is not null and (down_payment = 0 or account_id is not null)
    when 'supplier' then supplier_id is not null and purchase_id is not null
      and account_id is null and obligation_id is null and down_payment = 0
    else account_id is null and obligation_id is null and down_payment = 0
  end)
  and (funding = 'supplier' or (supplier_id is null and purchase_id is null)));

-- Make, change or detach the bill before the asset row is written.
create or replace function public.sync_asset_bill()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_paid numeric;
  v_note text;
begin
  if tg_op <> 'INSERT' and old.purchase_id is not null then
    select coalesce(sum(amount), 0) into v_paid from public.supplier_payments where purchase_id = old.purchase_id;
  end if;

  if tg_op = 'DELETE' then
    if coalesce(v_paid, 0) > 0 then
      raise exception 'ASSET_BILL_PAID';
    end if;
    return old;
  end if;

  if new.funding <> 'supplier' then
    if tg_op = 'UPDATE' and old.purchase_id is not null then
      if v_paid > 0 then
        raise exception 'ASSET_BILL_PAID';
      end if;
      new.purchase_id := null; -- the old bill is removed after the row is written
    end if;
    new.supplier_id := null;
    return new;
  end if;

  v_note := 'أصل ثابت: ' || new.name;
  perform set_config('app.asset_bill', '1', true);
  if new.purchase_id is null then
    insert into public.purchases (supplier_id, date, total, notes)
      values (new.supplier_id, new.purchase_date, new.cost, v_note)
      returning id into new.purchase_id;
    insert into public.purchase_items (purchase_id, quantity, price, description)
      values (new.purchase_id, 1, new.cost, new.name);
  else
    if coalesce(v_paid, 0) > 0 and (new.supplier_id is distinct from old.supplier_id or new.cost < v_paid) then
      raise exception 'ASSET_BILL_PAID';
    end if;
    update public.purchases
       set supplier_id = new.supplier_id, date = new.purchase_date, total = new.cost, notes = v_note
     where id = new.purchase_id
       and (supplier_id, date, total, notes) is distinct from (new.supplier_id, new.purchase_date, new.cost, v_note);
    update public.purchase_items
       set price = new.cost, description = new.name
     where purchase_id = new.purchase_id
       and (price, description) is distinct from (new.cost, new.name);
  end if;
  perform set_config('app.asset_bill', '', true);
  return new;
end $$;

-- Remove a bill the asset no longer points at (asset deleted, or paid another way).
create or replace function public.drop_asset_bill()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.purchase_id is not null and (tg_op = 'DELETE' or new.purchase_id is distinct from old.purchase_id) then
    perform set_config('app.asset_bill', '1', true);
    delete from public.purchase_items where purchase_id = old.purchase_id;
    delete from public.purchases where id = old.purchase_id;
    perform set_config('app.asset_bill', '', true);
  end if;
  return null;
end $$;

drop trigger if exists sync_asset_bill on public.fixed_assets;
create trigger sync_asset_bill before insert or update or delete on public.fixed_assets
  for each row execute function public.sync_asset_bill();
drop trigger if exists drop_asset_bill on public.fixed_assets;
create trigger drop_asset_bill after update or delete on public.fixed_assets
  for each row execute function public.drop_asset_bill();

-- The asset's bill can't be edited or deleted from the bills side.
create or replace function public.guard_asset_bill()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_purchase uuid := case when tg_table_name = 'purchases' then old.id else old.purchase_id end;
begin
  if coalesce(current_setting('app.asset_bill', true), '') <> '1'
     and exists (select 1 from public.fixed_assets where purchase_id = v_purchase) then
    raise exception 'ASSET_BILL_LINKED';
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists guard_asset_bill on public.purchases;
create trigger guard_asset_bill before update or delete on public.purchases
  for each row execute function public.guard_asset_bill();
drop trigger if exists guard_asset_bill on public.purchase_items;
create trigger guard_asset_bill before update or delete on public.purchase_items
  for each row execute function public.guard_asset_bill();

revoke execute on function public.sync_asset_bill() from public, anon, authenticated;
revoke execute on function public.drop_asset_bill() from public, anon, authenticated;
revoke execute on function public.guard_asset_bill() from public, anon, authenticated;
