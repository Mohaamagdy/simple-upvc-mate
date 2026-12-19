-- Phone numbers (0070).
-- 1. An engineer or a design office can have several numbers: referrers.phones.
--    referrers.phone stays, always the first number, so older readers still work.
-- 2. A customer may have no mobile (a customer who came through an office, or
--    one who would not give a number). The drawings approval link then goes to
--    the customer's engineer or office: the person who opens it types the last
--    4 digits of any of that engineer's or office's numbers. A customer with a
--    mobile is checked against their own mobile only, as before.

alter table public.referrers
  add column if not exists phones text[] not null default '{}';

update public.referrers
   set phones = array[btrim(phone)]
 where cardinality(phones) = 0 and btrim(phone) <> '';

-- Numbers are trimmed, empty ones and repeats dropped; phone follows the first.
create or replace function public.referrers_phones_tidy()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.phones is not distinct from old.phones and new.phone is distinct from old.phone then
    -- An older writer changed phone only: it becomes the first number.
    new.phones := array[new.phone] || coalesce(new.phones[2:], '{}');
  elsif tg_op = 'INSERT' and cardinality(coalesce(new.phones, '{}')) = 0 and btrim(coalesce(new.phone, '')) <> '' then
    new.phones := array[new.phone];
  end if;
  select coalesce(array_agg(p order by n), '{}') into new.phones
    from (
      select distinct on (p) p, n
        from unnest(coalesce(new.phones, '{}')) with ordinality as x(raw, n),
             lateral (select btrim(raw) as p) y
       where p <> ''
       order by p, n
    ) z;
  new.phone := coalesce(new.phones[1], '');
  return new;
end $$;

drop trigger if exists phones_tidy on public.referrers;
create trigger phones_tidy before insert or update on public.referrers
  for each row execute function public.referrers_phones_tidy();

-- The last 4 digits that may open a customer's approval link: their own
-- mobile, or, when they have none, every number of their engineer or office.
create or replace function public.approval_last4s(p_customer uuid)
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select case
    when length(public.mobile_last4(c.mobile)) = 4 then array[public.mobile_last4(c.mobile)]
    else coalesce((
      select array_agg(distinct public.mobile_last4(p))
        from public.referrers r, unnest(r.phones) as p
       where r.id = c.referrer_id and length(public.mobile_last4(p)) = 4
    ), '{}')
  end
  from public.customers c
  where c.id = p_customer
$$;

revoke all on function public.approval_last4s(uuid) from public, anon, authenticated;

create or replace function public.create_drawing_share(p_order uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  o record;
  tok text;
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  select id, status, customer_id, quote, drawings_confirmed_at into o
    from public.orders where id = p_order for update;
  if not found then
    raise exception 'order not found';
  end if;
  if not public.quote_has_lines(o.quote) then
    raise exception 'job has no quotation lines';
  end if;
  if o.status not in ('quotation', 'approved') then
    raise exception 'JOB_LOCKED' using errcode = '42501';
  end if;
  if not (public.is_money_user()
          or (public.is_sales_user() and public.owns_customer(o.customer_id))) then
    raise exception 'drawings of this job can no longer be confirmed by you' using errcode = '42501';
  end if;
  if o.drawings_confirmed_at is not null then
    raise exception 'DRAWINGS_ALREADY_CONFIRMED';
  end if;
  if cardinality(public.approval_last4s(o.customer_id)) = 0 then
    raise exception 'NO_CUSTOMER_MOBILE';
  end if;
  delete from public.drawing_shares
   where created_at < now() - interval '30 days'
     and (status in ('revoked', 'locked') or (status = 'open' and expires_at < now()));
  update public.drawing_shares set status = 'revoked' where order_id = p_order and status = 'open';
  tok := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.drawing_shares (token, order_id, created_by, drawings_key)
  values (tok, p_order, auth.uid(), public.drawings_key(o.quote));
  return tok;
end $$;

revoke all on function public.create_drawing_share(uuid) from public, anon;
grant execute on function public.create_drawing_share(uuid) to authenticated;

-- ---------- the customer's (or their office's) answer ----------
create or replace function public.respond_drawing_share(
  p_token text, p_last4 text, p_action text, p_name text, p_note text, p_user_agent text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  sh record;
  o record;
  v_ip text;
begin
  select * into sh from public.drawing_shares where token = p_token for update;
  if not found or p_token is null or length(p_token) < 32 then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if sh.status <> 'open' then
    return jsonb_build_object('ok', false, 'error', sh.status);
  end if;
  if sh.expires_at < now() then
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;
  select o2.id, o2.status, o2.quote, o2.customer_id, o2.drawings_confirmed_at into o
    from public.orders o2 where o2.id = sh.order_id for update;
  if o.drawings_confirmed_at is not null or o.status not in ('quotation', 'approved') then
    return jsonb_build_object('ok', false, 'error', 'revoked');
  end if;
  if public.drawings_key(o.quote) <> sh.drawings_key then
    return jsonb_build_object('ok', false, 'error', 'stale');
  end if;
  if p_action not in ('approve', 'changes') then
    return jsonb_build_object('ok', false, 'error', 'bad_action');
  end if;

  if length(public.mobile_last4(p_last4)) <> 4
     or not (public.mobile_last4(p_last4) = any (public.approval_last4s(o.customer_id))) then
    update public.drawing_shares
       set attempts = attempts + 1,
           status = case when attempts + 1 >= 5 then 'locked' else status end
     where id = sh.id;
    return jsonb_build_object('ok', false, 'error', case when sh.attempts + 1 >= 5 then 'locked' else 'wrong_digits' end,
                              'attemptsLeft', greatest(0, 5 - (sh.attempts + 1)));
  end if;

  if p_action = 'approve' and length(btrim(coalesce(p_name, ''))) < 2 then
    return jsonb_build_object('ok', false, 'error', 'name_required');
  end if;
  if p_action = 'changes' and length(btrim(coalesce(p_note, ''))) < 2 then
    return jsonb_build_object('ok', false, 'error', 'note_required');
  end if;

  begin
    v_ip := split_part(coalesce(current_setting('request.headers', true)::jsonb ->> 'x-forwarded-for', ''), ',', 1);
  exception when others then
    v_ip := null;
  end;

  update public.drawing_shares
     set status = case when p_action = 'approve' then 'approved' else 'changes' end,
         responded_at = now(),
         customer_name = nullif(left(btrim(coalesce(p_name, '')), 80), ''),
         change_note = case when p_action = 'changes' then left(btrim(p_note), 1000) end,
         user_agent = left(coalesce(p_user_agent, ''), 300),
         ip = nullif(btrim(v_ip), ''),
         staff_user = auth.uid()
   where id = sh.id;

  if p_action = 'approve' then
    perform set_config('app.drawings_confirm', '1', true);
    update public.orders
       set drawings_confirmed_at = now(), drawings_confirmed_by = auth.uid(),
           drawings_confirmed_via = 'customer', drawings_customer_name = left(btrim(p_name), 80)
     where id = o.id;
    perform set_config('app.drawings_confirm', '', true);
  end if;

  return jsonb_build_object('ok', true, 'status', case when p_action = 'approve' then 'approved' else 'changes' end);
end $$;

revoke all on function public.respond_drawing_share(text, text, text, text, text, text) from public;
grant execute on function public.respond_drawing_share(text, text, text, text, text, text) to anon, authenticated;
