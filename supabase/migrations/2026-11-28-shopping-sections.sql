-- Shopping list by store section, with buy-size amounts and weekly regulars.
-- Schema.sql carries the same changes for fresh installs.

-- Which Trader Joe's section an ingredient lives in (see SHOPPING_SECTIONS
-- in lib/constants.ts), and what one purchase holds: buy_label "box" holds
-- buy_size 3 of buy_size_unit "count". All optional.
alter table ingredients add column if not exists section text;
alter table ingredients add column if not exists buy_label text;
alter table ingredients add column if not exists buy_size numeric;
alter table ingredients add column if not exists buy_size_unit text;

-- Weekly regulars: added to the list by "Start new week" (or on demand).
create table if not exists shopping_regulars (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);
alter table shopping_regulars enable row level security;
grant all on public.shopping_regulars to service_role;

-- List items that came from the regulars.
alter table shopping_list_items drop constraint if exists shopping_list_items_source_check;
alter table shopping_list_items add constraint shopping_list_items_source_check check (source in ('recipe', 'manual', 'regular'));
