-- Twiggy Genie: Users and Authentication Tables (Phase 1)
-- Safe to re-run (uses IF NOT EXISTS).
-- Depends on: none.

CREATE TABLE IF NOT EXISTS users (
    id              UUID PRIMARY KEY,
    -- Real signups require normalized lowercase email + Argon2 password hash.
    -- Ephemeral eval users (POST /api/eval/token) set is_eval_user = TRUE and leave these NULL.
    email           TEXT UNIQUE,
    password_hash   TEXT,
    name            TEXT NOT NULL DEFAULT '',
    is_eval_user    BOOLEAN NOT NULL DEFAULT FALSE,
    address         TEXT NOT NULL DEFAULT '',
    city            TEXT NOT NULL CHECK (
                        city IN ('Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune')
                    ),
    lat             DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
    lng             DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
    diet            TEXT NOT NULL CHECK (
                        diet IN ('veg', 'jain', 'eggetarian', 'nonveg')
                    ),
    -- Normalized lowercase singular allergens (e.g. 'peanut', 'tree_nut', 'dairy').
    allergens       TEXT[] NOT NULL DEFAULT '{}',
    -- Optional default budget in whole INR.
    default_budget  INTEGER CHECK (default_budget IS NULL OR default_budget > 0),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT users_email_normalized CHECK (
        email IS NULL OR (email = LOWER(BTRIM(email)) AND BTRIM(email) <> '')
    ),
    CONSTRAINT users_real_account_credentials CHECK (
        is_eval_user OR (email IS NOT NULL AND password_hash IS NOT NULL)
    )
);

-- Opaque bearer tokens are stored solely as SHA-256 hex digests (never raw tokens).
CREATE TABLE IF NOT EXISTS auth_tokens (
    token_hash    TEXT PRIMARY KEY CHECK (CHAR_LENGTH(token_hash) = 64),
    user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at    TIMESTAMPTZ NOT NULL,
    revoked_at    TIMESTAMPTZ,
    last_used_at  TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
