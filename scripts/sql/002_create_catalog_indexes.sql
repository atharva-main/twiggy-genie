-- Twiggy Genie: Catalog Indexes (Phase 1, optimized for actual query patterns)
-- Safe to re-run (uses IF NOT EXISTS).
-- Run this after 001_create_catalog_tables.sql.
-- Note: Case-insensitive restaurant search indexes live in 005_create_app_indexes.sql
-- using LOWER(city) / LOWER(cuisine) to match repository queries.

-- Dish & menu lookup indexes
-- Leading restaurant_id is covered for FK joins/deletes by both composite indexes below.
CREATE INDEX IF NOT EXISTS idx_dishes_restaurant_price
    ON dishes (restaurant_id, price);

CREATE INDEX IF NOT EXISTS idx_dishes_veg_jain_price
    ON dishes (veg_type, jain_friendly, price);

-- Cross-restaurant dish search (search_dishes) ordering
CREATE INDEX IF NOT EXISTS idx_dishes_available_rating_price
    ON dishes (rating DESC, price ASC, id ASC)
    WHERE is_available = TRUE;

-- GIN index for allergen containment / array queries
CREATE INDEX IF NOT EXISTS idx_dishes_allergens_gin
    ON dishes USING GIN (allergens);

-- Partial index for active menu queries ordered by rating (also covers restaurant_id FK)
CREATE INDEX IF NOT EXISTS idx_dishes_available_restaurant_rating
    ON dishes (restaurant_id, rating DESC)
    WHERE is_available = TRUE;
