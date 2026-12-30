-- Twiggy Genie: Add nullable logical image_key columns to restaurants and dishes.
-- Safe to re-run (uses IF NOT EXISTS).
-- Stores relative object keys (e.g. 'dishes/street-food/vada-pav-5'),
-- never full CDN URLs or image blobs.

ALTER TABLE restaurants
    ADD COLUMN IF NOT EXISTS image_key TEXT;

ALTER TABLE dishes
    ADD COLUMN IF NOT EXISTS image_key TEXT;
