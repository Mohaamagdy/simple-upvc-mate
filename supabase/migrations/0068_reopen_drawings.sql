-- 0068: a partner reopens confirmed drawings for editing.
--
-- In the app, confirmed drawings are now locked for everyone, partners
-- included. To change them a partner presses "unlock editing": the
-- confirmation is cancelled (staff's or the customer's), any open approval link
-- stops, and the job needs a new confirmation (a new link, or by hand) before
-- it may enter production. The audit log keeps who reopened them and when; the
-- customer's earlier approval stays in drawing_shares.

create or replace function public.reopen_drawings(p_order uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o record;
begin
  if auth.uid() is null or public.current_role_of_user() is distinct from 'partner' then
    raise exception 'drawings can only be reopened by a partner' using errcode = '42501';
  end if;
  select id, drawings_confirmed_at into o from public.orders where id = p_order for update;
  if not found then
    raise exception 'order not found';
  end if;
  if o.drawings_confirmed_at is null then
    return;
  end if;
  perform set_config('app.drawings_confirm', '1', true);
  update public.orders
     set drawings_confirmed_at = null, drawings_confirmed_by = null,
         drawings_confirmed_via = null, drawings_customer_name = null
   where id = p_order;
  perform set_config('app.drawings_confirm', '', true);
  update public.drawing_shares set status = 'revoked' where order_id = p_order and status = 'open';
end $$;

revoke all on function public.reopen_drawings(uuid) from public, anon;
grant execute on function public.reopen_drawings(uuid) to authenticated;
