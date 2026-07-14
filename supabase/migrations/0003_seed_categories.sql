-- Seed the default expense & inventory categories so they can be
-- managed (added/removed) from the Settings screen.
insert into public.categories (kind, name) values
  ('expense','الإيجار'),
  ('expense','الرواتب'),
  ('expense','المواصلات'),
  ('expense','الكهرباء'),
  ('expense','الصيانة'),
  ('expense','الوقود'),
  ('expense','المكتب'),
  ('expense','أخرى'),
  ('inventory','بروفايلات'),
  ('inventory','حديد تسليح'),
  ('inventory','زجاج'),
  ('inventory','إكسسوارات'),
  ('inventory','مستهلكات')
on conflict (kind, name) do nothing;
