-- 0053: fixes to 0052.
-- 1. Every bill line must go somewhere (stock, a job, a job note or an expense
--    category: purchase_items_one_destination), so the asset's bill has no
--    lines: its total is what is owed. The app leaves it out of "bills without lines".
-- 2. guard_asset_bill named old.purchase_id on purchases rows, which have no
--    such field: read the id through jsonb instead.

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
  else
    if coalesce(v_paid, 0) > 0 and (new.supplier_id is distinct from old.supplier_id or new.cost < v_paid) then
      raise exception 'ASSET_BILL_PAID';
    end if;
    update public.purchases
       set supplier_id = new.supplier_id, date = new.purchase_date, total = new.cost, notes = v_note
     where id = new.purchase_id
       and (supplier_id, date, total, notes) is distinct from (new.supplier_id, new.purchase_date, new.cost, v_note);
  end if;
  perform set_config('app.asset_bill', '', true);
  return new;
end $$;

create or replace function public.guard_asset_bill()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_purchase uuid := ((case when tg_op = 'INSERT' then to_jsonb(new) else to_jsonb(old) end)
                       ->> case when tg_table_name = 'purchases' then 'id' else 'purchase_id' end)::uuid;
begin
  if coalesce(current_setting('app.asset_bill', true), '') <> '1'
     and exists (select 1 from public.fixed_assets where purchase_id = v_purchase) then
    raise exception 'ASSET_BILL_LINKED';
  end if;
  return coalesce(new, old);
end $$;

-- Adding lines to the asset's bill is refused too.
drop trigger if exists guard_asset_bill on public.purchase_items;
create trigger guard_asset_bill before insert or update or delete on public.purchase_items
  for each row execute function public.guard_asset_bill();

revoke execute on function public.sync_asset_bill() from public, anon, authenticated;
revoke execute on function public.guard_asset_bill() from public, anon, authenticated;
