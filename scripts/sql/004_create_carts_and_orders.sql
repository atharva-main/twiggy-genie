-- Twiggy Genie: Carts, Confirmations, and Orders Tables (Phase 1)
-- Safe to re-run (uses IF NOT EXISTS).
-- Depends on: 001_create_catalog_tables.sql, 003_create_users_and_auth.sql.

-- One active cart per user, restricted to a single restaurant while non-empty.
-- `version` increments on every cart mutation to invalidate stale order previews.
CREATE TABLE IF NOT EXISTS carts (
    user_id        UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    restaurant_id  TEXT REFERENCES restaurants(id) ON DELETE RESTRICT,
    version        BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cart_items (
    cart_user_id  UUID NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE,
    dish_id       TEXT NOT NULL REFERENCES dishes(id) ON DELETE RESTRICT,
    quantity      INTEGER NOT NULL CHECK (quantity > 0 AND quantity <= 50),
    added_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    PRIMARY KEY (cart_user_id, dish_id)
);

-- Single-use expiring confirmation issued by preview_order and required by place_order.
CREATE TABLE IF NOT EXISTS order_confirmations (
    id                             UUID PRIMARY KEY,
    user_id                        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    restaurant_id                  TEXT NOT NULL REFERENCES restaurants(id) ON DELETE RESTRICT,
    cart_version                   BIGINT NOT NULL CHECK (cart_version > 0),
    cart_snapshot_hash             TEXT NOT NULL CHECK (CHAR_LENGTH(cart_snapshot_hash) = 64),
    subtotal_inr                   INTEGER NOT NULL CHECK (subtotal_inr >= 0),
    delivery_fee_inr               INTEGER NOT NULL CHECK (delivery_fee_inr >= 0),
    tax_inr                        INTEGER NOT NULL CHECK (tax_inr >= 0),
    total_inr                      INTEGER NOT NULL CHECK (total_inr >= 0),
    eta_minutes                    INTEGER NOT NULL CHECK (eta_minutes > 0),
    delivery_address               TEXT NOT NULL,
    requires_high_value_reconfirm  BOOLEAN NOT NULL,
    expires_at                     TIMESTAMPTZ NOT NULL,
    used_at                        TIMESTAMPTZ,
    created_at                     TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT confirmations_total_matches CHECK (
        total_inr = subtotal_inr + delivery_fee_inr + tax_inr
    )
);

CREATE TABLE IF NOT EXISTS orders (
    id                    UUID PRIMARY KEY,
    user_id               UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    restaurant_id         TEXT NOT NULL REFERENCES restaurants(id) ON DELETE RESTRICT,
    -- UNIQUE guarantees a confirmation_id can produce at most one order even under concurrency.
    confirmation_id       UUID UNIQUE REFERENCES order_confirmations(id) ON DELETE RESTRICT,
    idempotency_key       TEXT,
    status                TEXT NOT NULL CHECK (
                              status IN (
                                  'PLACED',
                                  'ACCEPTED',
                                  'PREPARING',
                                  'OUT_FOR_DELIVERY',
                                  'DELIVERED',
                                  'CANCELLED'
                              )
                          ),
    subtotal_inr          INTEGER NOT NULL CHECK (subtotal_inr >= 0),
    delivery_fee_inr      INTEGER NOT NULL CHECK (delivery_fee_inr >= 0),
    tax_inr               INTEGER NOT NULL CHECK (tax_inr >= 0),
    total_inr             INTEGER NOT NULL CHECK (total_inr >= 0),
    eta_minutes           INTEGER NOT NULL CHECK (eta_minutes > 0),
    delivery_address      TEXT NOT NULL,
    delivery_lat          DOUBLE PRECISION NOT NULL CHECK (delivery_lat BETWEEN -90 AND 90),
    delivery_lng          DOUBLE PRECISION NOT NULL CHECK (delivery_lng BETWEEN -180 AND 180),
    high_value_confirmed  BOOLEAN NOT NULL DEFAULT FALSE,
    cancel_reason         TEXT,
    -- DB-backed schedule for the background order-status simulator.
    next_transition_at    TIMESTAMPTZ,
    placed_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    cancelled_at          TIMESTAMPTZ,
    delivered_at          TIMESTAMPTZ,

    CONSTRAINT orders_total_matches CHECK (
        total_inr = subtotal_inr + delivery_fee_inr + tax_inr
    ),
    -- Defense-in-depth: even buggy SQL cannot persist an unconfirmed > ₹2,000 order.
    CONSTRAINT orders_high_value_requires_confirm CHECK (
        total_inr <= 2000 OR high_value_confirmed = TRUE
    ),
    CONSTRAINT orders_cancelled_timestamp CHECK (
        (status = 'CANCELLED') = (cancelled_at IS NOT NULL)
    ),
    CONSTRAINT orders_delivered_timestamp CHECK (
        (status = 'DELIVERED') = (delivered_at IS NOT NULL)
    ),
    CONSTRAINT orders_user_idempotency_unique UNIQUE (user_id, idempotency_key)
);

-- Immutable item snapshot captured when an order is placed.
CREATE TABLE IF NOT EXISTS order_items (
    id              BIGSERIAL PRIMARY KEY,
    order_id        UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    dish_id         TEXT NOT NULL REFERENCES dishes(id) ON DELETE RESTRICT,
    dish_name       TEXT NOT NULL,
    veg_type        TEXT NOT NULL CHECK (veg_type IN ('veg', 'egg', 'nonveg')),
    jain_friendly   BOOLEAN NOT NULL,
    unit_price_inr  INTEGER NOT NULL CHECK (unit_price_inr > 0),
    quantity        INTEGER NOT NULL CHECK (quantity > 0),
    line_total_inr  INTEGER NOT NULL CHECK (line_total_inr = unit_price_inr * quantity),

    UNIQUE (order_id, dish_id)
);

-- Append-only audit log of every order lifecycle state transition.
CREATE TABLE IF NOT EXISTS order_status_events (
    id           BIGSERIAL PRIMARY KEY,
    order_id     UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    from_status  TEXT CHECK (
                     from_status IS NULL OR from_status IN (
                         'PLACED', 'ACCEPTED', 'PREPARING',
                         'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'
                     )
                 ),
    to_status    TEXT NOT NULL CHECK (
                     to_status IN (
                         'PLACED', 'ACCEPTED', 'PREPARING',
                         'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'
                     )
                 ),
    note         TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
