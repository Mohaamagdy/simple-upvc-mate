-- 0076: short customer links to the drawings, and the handle on the customer page.
--
-- * New approval links carry a 10-letter code (a-z without i/l/o, 2-9) instead of
--   64 hex characters: about 49 bits, still not guessable, and each link locks
--   after 5 wrong mobile digits. The app opens them at /a/<code>.
-- * get_drawing_share / respond_drawing_share take codes of 10 characters or more,
--   so links sent before this keep working.
-- * get_drawing_share also returns the handle (jumbo / super jumbo) of each line,
--   for the spec under each window on the customer's page.
--
-- The three functions are changed in place (their current text with only these
-- parts replaced); if a part is not found the migration stops, changing nothing.

create or replace function public.short_share_token()
returns text
language plpgsql
volatile
set search_path = public
as $$
declare
  alphabet constant text := 'abcdefghjkmnpqrstuvwxyz23456789';
  b bytea;
  tok text;
  i int;
begin
  loop
    -- 16 random bytes from two UUIDs; bytes 6 and 8 hold the UUID version bits, so skip them.
    b := decode(replace(gen_random_uuid()::text, '-', ''), 'hex') || decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    tok := '';
    i := 0;
    while length(tok) < 10 loop
      if i not in (6, 8, 22, 24) then
        tok := tok || substr(alphabet, 1 + (get_byte(b, i) % 31), 1);
      end if;
      i := i + 1;
    end loop;
    exit when not exists (select 1 from public.drawing_shares where token = tok);
  end loop;
  return tok;
end $$;

revoke all on function public.short_share_token() from public, anon, authenticated;

do $$
declare
  def text;
  fn regprocedure;
begin
  -- create_drawing_share: the short code.
  fn := 'public.create_drawing_share(uuid)'::regprocedure;
  def := pg_get_functiondef(fn);
  if position('public.short_share_token()' in def) > 0 then
    null; -- already applied
  elsif position($q$tok := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');$q$ in def) = 0 then
    raise exception '0076: create_drawing_share is not the expected version';
  else
    execute replace(def,
      $q$tok := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');$q$,
      $q$tok := public.short_share_token();$q$);
  end if;

  -- respond_drawing_share: accept short codes.
  fn := 'public.respond_drawing_share(text, text, text, text, text, text)'::regprocedure;
  def := pg_get_functiondef(fn);
  if position('length(p_token) < 10' in def) > 0 then
    null; -- already applied
  elsif position('length(p_token) < 32' in def) = 0 then
    raise exception '0076: respond_drawing_share is not the expected version';
  else
    execute replace(def, 'length(p_token) < 32', 'length(p_token) < 10');
  end if;

  -- get_drawing_share: accept short codes, and send the handle with each line.
  fn := 'public.get_drawing_share(text)'::regprocedure;
  def := pg_get_functiondef(fn);
  if position($q$'handle', l -> 'handle'$q$ in def) > 0 then
    null; -- already applied
  elsif position('length(p_token) < 32' in def) = 0 or position($q$'notes', l -> 'notes'$q$ in def) = 0 then
    raise exception '0076: get_drawing_share is not the expected version';
  else
    def := replace(def, 'length(p_token) < 32', 'length(p_token) < 10');
    def := replace(def, $q$'notes', l -> 'notes'$q$, $q$'notes', l -> 'notes', 'handle', l -> 'handle', 'handleCount', l -> 'handleCount'$q$);
    execute def;
  end if;
end $$;

-- create or replace keeps grants, but state them again so a rerun is safe.
revoke all on function public.create_drawing_share(uuid) from public, anon;
grant execute on function public.create_drawing_share(uuid) to authenticated;
revoke all on function public.get_drawing_share(text) from public;
grant execute on function public.get_drawing_share(text) to anon, authenticated;
