-- Two more kinds of follow-up, for Art Bot's sales side and the customer page:
--   quote_sent  إرسال عرض سعر
--   measure     قياس نهائي (the final measurement before manufacturing,
--               apart from the first inspection / رفع مقاسات)
-- Both can be logged as what happened and planned as the next action.

alter table public.customer_activities drop constraint if exists customer_activities_type_check;
alter table public.customer_activities add constraint customer_activities_type_check
  check (type in ('call', 'visit', 'inspection', 'whatsapp', 'note', 'quote_sent', 'measure'));

alter table public.customers drop constraint if exists customers_next_action_type_check;
alter table public.customers add constraint customers_next_action_type_check
  check (next_action_type is null
         or next_action_type in ('call', 'visit', 'inspection', 'whatsapp', 'quote_sent', 'measure'));

-- A quotation sent moves an early customer to "quoted", as creating one does.
create or replace function public.activity_advances_stage()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.type = 'inspection' then
    update public.customers set stage = 'inspection'
     where id = new.customer_id and stage = 'lead';
  elsif new.type = 'quote_sent' then
    update public.customers set stage = 'quoted'
     where id = new.customer_id and stage in ('lead', 'inspection');
  end if;
  return new;
end $$;

revoke execute on function public.activity_advances_stage() from public, anon, authenticated;
