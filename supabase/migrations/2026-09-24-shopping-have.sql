-- "Already have": takes an item off the to-buy list without deleting it, so
-- rebuilding the list from the week (which recreates every recipe item)
-- doesn't bring it back. Cleared by "Start new week". Schema.sql carries the
-- same column for fresh installs.
alter table shopping_list_items add column if not exists have boolean not null default false;
