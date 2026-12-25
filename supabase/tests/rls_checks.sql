-- Permission checks for every role, run against the real database.
--
-- How to run: paste the whole file into the Supabase SQL editor (or run it via
-- the Supabase MCP execute_sql). It ALWAYS ends with an error whose message is
-- the report — that error is what rolls every test row back, so nothing it
-- creates survives. Look for "FAIL" in the report; "ALL PASS" means good.
--
-- It needs one partner and one sales login to exist. It creates its own test
-- customer / order / account / item and acts as each user in turn. The
-- technician and accountant checks reuse the sales login with its role
-- switched inside the transaction (rolled back too).
--
-- The two number counters (receipt numbers, customer numbers) are not undone
-- by a rollback, so the script saves them first and puts them back at the end.

do $$
declare
  p uuid; s uuid;
  acc uuid; sup uuid; item uuid;
  c_own uuid; c_other uuid; o_quote uuid; o_appr uuid; o_other uuid;
  pay uuid; pur uuid; mat uuid;
  n int; q numeric; st text; num bigint;
  rec_last bigint; rec_called boolean; cust_last bigint; cust_called boolean;
  ok int := 0; bad text := '';

begin
  select id into p from public.profiles where role = 'partner' limit 1;
  select id into s from public.profiles where role = 'sales' limit 1;
  if p is null or s is null then raise exception 'Needs one partner and one sales user'; end if;

  select last_value, is_called into rec_last, rec_called from public.payment_receipt_seq;
  select last_value, is_called into cust_last, cust_called from public.customer_no_seq;

  -- ---------- fixtures (as superuser) ----------
  insert into public.accounts (name, kind) values ('RLS-TEST-ACC', 'cash') returning id into acc;
  insert into public.suppliers (name) values ('RLS-TEST-SUP') returning id into sup;
  insert into public.inventory_items (name, category, quantity, purchase_price, min_stock)
    values ('RLS-TEST-ITEM', 'x', 0, 0, 0) returning id into item;
  insert into public.customers (name, address, assigned_to) values ('RLS-OWN', 'عنوان', s) returning id into c_own;
  insert into public.customers (name, assigned_to) values ('RLS-OTHER', p) returning id into c_other;
  insert into public.orders (customer_id, date, status, total) values (c_own, current_date, 'quotation', 1000) returning id into o_quote;
  insert into public.orders (customer_id, date, status, total) values (c_own, current_date, 'approved', 1000) returning id into o_appr;
  insert into public.orders (customer_id, date, status, total) values (c_other, current_date, 'approved', 1000) returning id into o_other;

  -- The partners' split (0079): kept as it is where one is entered, a test one otherwise.
  insert into public.partner_setup (id, start_month, partners) values (1, '2026-01', '[{"id":"x","name":"RLS","share":100,"opening":0,"aliases":[]}]') on conflict (id) do nothing;

  -- ===================== SALES =====================
  perform set_config('request.jwt.claims', json_build_object('sub', s, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  begin update public.profiles set role = 'partner' where id = s; bad := bad || 'FAIL sales self-promote; ';
  exception when others then ok := ok + 1; end;

  select count(*) into n from public.profiles; if n = 1 then ok := ok + 1; else bad := bad || 'FAIL sales sees ' || n || ' profiles; '; end if;
  select count(*) into n from public.customers where id = c_other; if n = 0 then ok := ok + 1; else bad := bad || 'FAIL sales sees other customer; '; end if;
  select count(*) into n from public.orders where id = o_other; if n = 0 then ok := ok + 1; else bad := bad || 'FAIL sales sees other order; '; end if;

  select count(*) into n from public.accounts; if n = 0 then ok := ok + 1; else bad := bad || 'FAIL sales sees accounts; '; end if;
  select count(*) into n from public.expenses; if n = 0 then ok := ok + 1; else bad := bad || 'FAIL sales sees expenses; '; end if;
  select count(*) into n from public.audit_log; if n = 0 then ok := ok + 1; else bad := bad || 'FAIL sales sees audit log; '; end if;
  select (select count(*) from public.partner_setup) + (select count(*) from public.partner_names()) into n; if n = 0 then ok := ok + 1; else bad := bad || 'FAIL sales sees the partners split; '; end if;
  select count(*) into n from public.cash_counts; if n = 0 then ok := ok + 1; else bad := bad || 'FAIL sales sees cash counts; '; end if;

  insert into public.customers (name, customer_no) values ('RLS-SALES-NEW', 1) returning customer_no into num;
  if num >= 3000 then ok := ok + 1; else bad := bad || 'FAIL sales forged customer_no ' || num || '; '; end if;
  begin insert into public.customers (name, assigned_to) values ('X', p); bad := bad || 'FAIL sales created customer for partner; ';
  exception when others then ok := ok + 1; end;
  begin update public.customers set assigned_to = p where id = c_own; bad := bad || 'FAIL sales reassigned customer; ';
  exception when others then ok := ok + 1; end;

  update public.orders set notes = 'x' where id = o_quote; get diagnostics n = row_count;
  if n = 1 then ok := ok + 1; else bad := bad || 'FAIL sales cannot edit own quotation; '; end if;
  update public.orders set notes = 'x' where id = o_appr; get diagnostics n = row_count;
  if n = 0 then ok := ok + 1; else bad := bad || 'FAIL sales edited approved order; '; end if;
  begin perform public.advance_order_stage(o_quote, 'approved'); bad := bad || 'FAIL sales approved order; ';
  exception when others then ok := ok + 1; end;
  -- rejecting a quotation (0030): reason required, own customers only
  begin perform public.reject_quotation(o_quote, '  '); bad := bad || 'FAIL rejected without reason; ';
  exception when others then ok := ok + 1; end;
  begin perform public.reject_quotation(o_other, 'x'); bad := bad || 'FAIL sales rejected other customer quote; ';
  exception when others then ok := ok + 1; end;

  insert into public.payments (order_id, amount, date, status) values (o_appr, 100, current_date, 'pending') returning id into pay;
  ok := ok + 1;
  begin insert into public.payments (order_id, amount, date) values (o_appr, 100, current_date); bad := bad || 'FAIL sales recorded confirmed payment; ';
  exception when others then ok := ok + 1; end;
  begin insert into public.payments (order_id, amount, date, status) values (o_other, 100, current_date, 'pending'); bad := bad || 'FAIL sales paid on other order; ';
  exception when others then ok := ok + 1; end;
  begin perform public.review_payment(pay, true, acc); bad := bad || 'FAIL sales confirmed payment; ';
  exception when others then ok := ok + 1; end;
  begin perform public.issue_material(o_appr, item, 1); bad := bad || 'FAIL sales issued material; ';
  exception when others then ok := ok + 1; end;

  if not public.can_access_attachment('purchases/00000000-0000-0000-0000-000000000000/x.pdf') then ok := ok + 1; else bad := bad || 'FAIL sales can open purchase files; '; end if;
  if public.can_access_attachment('orders/' || o_appr || '/x.pdf') then ok := ok + 1; else bad := bad || 'FAIL sales cannot open own order files; '; end if;
  if not public.can_access_attachment('orders/' || o_other || '/x.pdf') then ok := ok + 1; else bad := bad || 'FAIL sales can open other order files; '; end if;
  execute 'reset role';

  -- ===================== PARTNER =====================
  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  begin perform public.review_payment(pay, true, null); bad := bad || 'FAIL confirm without account; ';
  exception when others then ok := ok + 1; end;
  perform public.review_payment(pay, true, acc);
  select receipt_no into num from public.payments where id = pay;
  if num is not null then ok := ok + 1; else bad := bad || 'FAIL confirmed payment has no receipt no; '; end if;
  begin update public.payments set receipt_no = 999999 where id = pay; bad := bad || 'FAIL receipt no changed; ';
  exception when others then ok := ok + 1; end;

  pur := public.add_purchase(sup, current_date, 1000, 'mixed', jsonb_build_array(
    jsonb_build_object('item_id', item, 'quantity', 10, 'price', 50),
    jsonb_build_object('order_id', o_appr, 'description', 'زجاج', 'quantity', 2, 'price', 250)));
  select quantity into q from public.inventory_items where id = item;
  if q = 10 then ok := ok + 1; else bad := bad || 'FAIL mixed purchase stock=' || q || '; '; end if;

  mat := public.issue_material(o_appr, item, 4);
  begin perform public.issue_material(o_appr, item, 100); bad := bad || 'FAIL over-issue allowed; ';
  exception when others then ok := ok + 1; end;
  begin perform public.delete_purchase(pur); bad := bad || 'FAIL deleted purchase whose stock was used; ';
  exception when others then ok := ok + 1; end;
  begin delete from public.orders where id = o_appr; bad := bad || 'FAIL deleted order with materials; ';
  exception when others then ok := ok + 1; end;
  perform public.return_material(mat);
  select quantity into q from public.inventory_items where id = item;
  if q = 10 then ok := ok + 1; else bad := bad || 'FAIL return material stock=' || q || '; '; end if;

  begin insert into public.cash_counts (account_id, counted, system_balance, counted_by) values (acc, 50, 100, p);
        bad := bad || 'FAIL cash count difference without reason; ';
  exception when others then ok := ok + 1; end;

  begin delete from public.audit_log; bad := bad || 'FAIL partner deleted audit log; ';
  exception when others then ok := ok + 1; end;
  select count(*) into n from public.audit_log where row_id = pay;
  if n > 0 then ok := ok + 1; else bad := bad || 'FAIL payment not in audit log; '; end if;

  update public.customers set assigned_to = p where id = c_own; get diagnostics n = row_count;
  if n = 1 then ok := ok + 1; else bad := bad || 'FAIL partner cannot reassign; '; end if;
  execute 'reset role';

  -- sales after losing the customer
  perform set_config('request.jwt.claims', json_build_object('sub', s, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.orders where customer_id = c_own;
  if n = 0 then ok := ok + 1; else bad := bad || 'FAIL old salesperson still sees reassigned orders; '; end if;
  execute 'reset role';

  -- ===================== TECHNICIAN (sales login, role switched) =====================
  perform set_config('request.jwt.claims', '', true);  -- act as the system, not as a user
  update public.profiles set role = 'technician' where id = s;
  update public.orders set status = 'ready_for_installation' where id = o_other;
  perform set_config('request.jwt.claims', json_build_object('sub', s, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.orders; if n = 0 then ok := ok + 1; else bad := bad || 'FAIL technician reads orders table; '; end if;
  select count(*) into n from public.payments; if n = 0 then ok := ok + 1; else bad := bad || 'FAIL technician reads payments; '; end if;
  perform public.advance_order_stage(o_other, 'installing');
  perform public.advance_order_stage(o_other, 'completed');
  select status into st from public.production_jobs where id = o_other;
  if st = 'completed' then ok := ok + 1; else bad := bad || 'FAIL technician cannot finish installation; '; end if;
  begin perform public.advance_order_stage(o_quote, 'approved'); bad := bad || 'FAIL technician approved order; ';
  exception when others then ok := ok + 1; end;
  begin perform public.reject_quotation(o_quote, 'x'); bad := bad || 'FAIL technician rejected quote; ';
  exception when others then ok := ok + 1; end;
  if not public.can_access_attachment('orders/' || o_other || '/x.pdf') then ok := ok + 1; else bad := bad || 'FAIL technician opens files; '; end if;
  execute 'reset role';

  -- ===================== ACCOUNTANT (sales login, role switched) =====================
  perform set_config('request.jwt.claims', '', true);  -- act as the system, not as a user
  update public.profiles set role = 'accountant' where id = s;
  perform set_config('request.jwt.claims', json_build_object('sub', s, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from public.accounts where id = acc; if n = 1 then ok := ok + 1; else bad := bad || 'FAIL accountant cannot see accounts; '; end if;
  begin update public.profiles set role = 'partner' where id = s; bad := bad || 'FAIL accountant self-promote; ';
  exception when others then ok := ok + 1; end;
  delete from public.payments where id = pay; get diagnostics n = row_count;
  if n = 0 then ok := ok + 1; else bad := bad || 'FAIL accountant deleted a payment; '; end if;
  select count(*) into n from public.audit_log; if n = 0 then ok := ok + 1; else bad := bad || 'FAIL accountant reads audit log; '; end if;
  select count(*) into n from public.partner_setup; if n = 0 then ok := ok + 1; else bad := bad || 'FAIL accountant reads the partners split; '; end if;
  select count(*) into n from public.partner_names(); if n > 0 then ok := ok + 1; else bad := bad || 'FAIL accountant gets no partner names; '; end if;
  update public.partner_setup set start_month = '2025-01'; get diagnostics n = row_count;
  if n = 0 then ok := ok + 1; else bad := bad || 'FAIL accountant changed the partners split; '; end if;
  execute 'reset role';

  -- ---------- put the counters back ----------
  perform setval('public.payment_receipt_seq', rec_last, rec_called);
  perform setval('public.customer_no_seq', cust_last, cust_called);

  if bad = '' then
    raise exception 'RLS CHECKS: ALL PASS (% checks). Everything above was rolled back.', ok;
  else
    raise exception 'RLS CHECKS: % passed — %', ok, bad;
  end if;
end $$;
