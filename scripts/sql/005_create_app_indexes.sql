-- Twiggy Genie: Application Indexes (Phase 1, optimized for actual query patterns)
-- Safe to re-run (uses IF NOT EXISTS).
-- Depends on: 001..004 SQL files.

-- Case-insensitive city/cuisine filtering for restaurant search
CREATE INDEX IF NOT EXISTS idx_restaurants_lower_city_open
    ON restaurants (LOWER(city), is_open, rating DESC);

CREATE INDEX IF NOT EXISTS idx_restaurants_lower_cuisine
    ON restaurants (LOWER(cuisine));

-- Auth token lookups and cleanup
CREATE INDEX IF NOT EXISTS idx_auth_tokens_user_id
    ON auth_tokens (user_id);

CREATE INDEX IF NOT EXISTS idx_auth_tokens_active_expires
    ON auth_tokens (expires_at)
    WHERE revoked_at IS NULL;

-- Cart foreign-key lookup
CREATE INDEX IF NOT EXISTS idx_cart_items_dish_id
    ON cart_items (dish_id);

-- Order listing per user (matches ORDER BY placed_at DESC, id DESC)
CREATE INDEX IF NOT EXISTS idx_orders_user_placed_at
    ON orders (user_id, placed_at DESC, id DESC);

-- Partial index so the simulator only scans orders awaiting automatic advancement
CREATE INDEX IF NOT EXISTS idx_orders_due_transitions
    ON orders (next_transition_at)
    WHERE next_transition_at IS NOT NULL
      AND status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY');

-- Order timeline lookup (order_items.order_id is already covered by UNIQUE (order_id, dish_id))
CREATE INDEX IF NOT EXISTS idx_order_status_events_order_timeline
    ON order_status_events (order_id, created_at ASC, id ASC);
