-- Recipe photos: a public URL in the "recipe-images" storage bucket, copied
-- there from the source page or uploaded in the editor. The bucket itself is
-- created by the app on first upload (lib/server/recipe-images.ts).
-- Schema.sql carries the same column for fresh installs.
alter table recipes add column if not exists image_url text;
