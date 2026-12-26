-- Twiggy Genie: Catalog Indexes (Phase 1)
-- Safe to re-run (uses IF NOT EXISTS).
-- Run this after 001_create_catalog_tables.sql.

-- Restaurant search & filtering indexes
CREATE INDEX IF NOT EXISTS idx_restaurants_city_open_cuisine
    ON restaurants (city, is_open, cuisine);

CREATE INDEX IF NOT EXISTS idx_restaurants_city_rating
    ON restaurants (city, rating DESC);

CREATE INDEX IF NOT EXISTS idx_restaurants_price_band
    ON restaurants (price_band);

-- Dish & menu lookup indexes
-- PostgreSQL does NOT automatically create indexes on foreign keys.
CREATE INDEX IF NOT EXISTS idx_dishes_restaurant_id
    ON dishes (restaurant_id);

CREATE INDEX IF NOT EXISTS idx_dishes_restaurant_price
    ON dishes (restaurant_id, price);

CREATE INDEX IF NOT EXISTS idx_dishes_veg_jain_price
    ON dishes (veg_type, jain_friendly, price);

CREATE INDEX IF NOT EXISTS idx_dishes_spice_level
    ON dishes (spice_level);

-- GIN index for fast allergen exclusion queries, e.g.:
--   WHERE NOT (allergens && ARRAY['peanut', 'dairy']::text[])
CREATE INDEX IF NOT EXISTS idx_dishes_allergens_gin
    ON dishes USING GIN (allergens);

-- Partial index for active menu queries ordered by rating
CREATE INDEX IF NOT EXISTS idx_dishes_available_restaurant_rating
    ON dishes (restaurant_id, rating DESC)
    WHERE is_available = TRUE;
