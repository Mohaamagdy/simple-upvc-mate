-- Inventory items know their profile system (Emapen, …) — the same names as
-- the price lists — so stock can be grouped by it and a job's materials can
-- be matched to the profile of its quotation. '' = general (any profile:
-- silicone, screws, …).
--
-- Item codes are suggested by the app (<profile>-<category>-<number>, e.g.
-- EMA-PR-001) and may be changed, but two items can't share a code.

alter table public.inventory_items add column if not exists profile text not null default '';

create unique index if not exists inventory_items_code_uq
  on public.inventory_items (lower(btrim(item_code)))
  where item_code is not null and btrim(item_code) <> '';

create index if not exists inventory_items_profile_idx on public.inventory_items (category, profile);
