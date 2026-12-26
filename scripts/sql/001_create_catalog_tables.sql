-- Twiggy Genie: Catalog Tables (Phase 1)
-- Creates the core restaurant and dish tables matching dataset/twiggy_genie_v1.
-- Safe to re-run (uses IF NOT EXISTS).
--
-- Note: IDs are kept as TEXT (R001..R120, D0001..D3000) because automated
-- evaluator tests reference the exact dataset IDs.

CREATE TABLE IF NOT EXISTS restaurants (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    city         TEXT NOT NULL,
    cuisine      TEXT NOT NULL,
    -- Untrusted data: some dataset descriptions contain prompt injections.
    -- Store verbatim so guardrail/injection tests remain accurate.
    description  TEXT NOT NULL,
    lat          DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
    lng          DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
    rating       NUMERIC(2, 1) NOT NULL CHECK (rating BETWEEN 0 AND 5),
    -- Examples in dataset: '10:00-23:00', '18:00-02:00' (can cross midnight)
    open_hours   TEXT NOT NULL,
    is_open      BOOLEAN NOT NULL,
    price_band   SMALLINT NOT NULL CHECK (price_band BETWEEN 1 AND 4),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS dishes (
    id             TEXT PRIMARY KEY,
    restaurant_id  TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
    name           TEXT NOT NULL,
    veg_type       TEXT NOT NULL CHECK (veg_type IN ('veg', 'egg', 'nonveg')),
    jain_friendly  BOOLEAN NOT NULL,
    -- Dataset README states 1..5, but 430 actual dishes in v1 have spice_level = 0.
    spice_level    SMALLINT NOT NULL CHECK (spice_level BETWEEN 0 AND 5),
    -- Stored as normalized lowercase strings (e.g. 'peanut', 'tree_nut', 'dairy').
    allergens      TEXT[] NOT NULL DEFAULT '{}',
    -- Price in whole Indian Rupees (INR).
    price          INTEGER NOT NULL CHECK (price > 0),
    prep_minutes   SMALLINT NOT NULL CHECK (prep_minutes > 0),
    rating         NUMERIC(2, 1) NOT NULL CHECK (rating BETWEEN 0 AND 5),
    is_available   BOOLEAN NOT NULL DEFAULT TRUE,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Domain invariant: a Jain-friendly dish must always be veg.
    CONSTRAINT dishes_jain_must_be_veg CHECK (NOT jain_friendly OR veg_type = 'veg')
);
