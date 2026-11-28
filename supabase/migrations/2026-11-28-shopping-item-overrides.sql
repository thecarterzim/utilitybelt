-- Per-item edits made on the shopping list ("just this list"): a section and
-- buy size that override the ingredient library's for that row only.
-- Schema.sql carries the same columns for fresh installs.
alter table shopping_list_items add column if not exists section text;
alter table shopping_list_items add column if not exists buy_label text;
alter table shopping_list_items add column if not exists buy_size numeric;
alter table shopping_list_items add column if not exists buy_size_unit text;
