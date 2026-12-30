# Architecture

## Status

| Component | Path | Status |
| --- | --- | --- |
| Catalog, app & chat DB schema | `scripts/sql/001..007_*.sql` | Built & applied on local & Neon PG 18 (12 tables, 31 indexes, `image_key` columns) |
| Dataset & image seeders | `scripts/seed_dataset.py`, `scripts/seed_image_keys.py` | Built & seeded (120 restaurants, 3,000 dishes, curated `image_key` from `frontend/public/images/`) |
| API / MCP contract & routes | `docs/contract.md`, `docs/routes.md` | Up to date |
| Commerce API (Rust) | `backend/src/` | Built & tested (34 HTTP/MCP routes) |
| Observability (`/metrics`) | `backend/src/infrastructure/metrics.rs` | Built (Prometheus + structured logs) |
| API, MCP, chat, eval & load tests | `tests/api/`, `tests/evals/`, `tests/load/` | Built & verified (`23/25` M6 eval, `0` safety violations) |
| MCP Server (`/mcp`) | `backend/src/api/mcp/` | Built & verified live (16 tools, stateless Streamable HTTP JSON-RPC 2.0) |
| Genie Chat Backend (`/api/chat*`) | `backend/src/application/chat_service.rs`, `backend/src/infrastructure/llm.rs`, `backend/src/api/routes/chat.rs` | Built & verified (SSE planning, auto-title, cancel, multi-provider failover) |
| Genie Web App | `frontend/` | Built (React + Tailwind v4 + TS: layered Home/Menu cards, Explore toolbar, FLIP filter animations, morphing optimistic cart stepper, side-drawer Profile/Cart, Genie SSE + Voice + Live Cart, Orders SSE push) |

## Backend Layers (`backend/src/`)

```mermaid
flowchart LR
    HTTP["API Layer (src/api/)<br/>Axum routes, /mcp, DTOs, AuthUser, ApiError"] --> APP["Application Layer (src/application/)<br/>Services & repository traits"]
    APP --> DOM["Domain Layer (src/domain/)<br/>Entities, rules, state machine, errors"]
    APP --> INFRA["Infrastructure Layer (src/infrastructure/)<br/>SQLx, Argon2, LLM failover, bus, simulator, metrics"]
    INFRA --> DB[("PostgreSQL")]
```

- **API (`src/api/`):** route wiring, `AppJson` validation, `AuthUser` / `OptionalAuthUser`, request-ID/backpressure/timeout/metrics middleware, and stateless `/mcp` JSON-RPC 2.0 server (16 tools; `update_profile` intentionally omitted). Zero SQL or business logic.
- **Application (`src/application/`):** `AuthService`, `ProfileService`, `CatalogService` (incl. cross-restaurant `search_dishes`, `sort=rating|distance|eta`), `CartService`, `OrderService` (incl. `get_favorites` G2 and `OrderEventBus` publishing), `ChatService` (SSE agent loop, `update_plan`, auto-title, turn cancellation, two-turn `preview_order` → `place_order` check, final tool-less synthesis on `max_tool_iterations`), and narrow traits in `ports.rs`.
- **Domain (`src/domain/`):** pure Rust rules (`diet`, normalized `allergens`, `is_open`, `> ₹2,000` re-confirm, Haversine ETA, pricing, snapshot SHA-256 hash, order state machine) plus chat types/validators/safe history trimming (`chat.rs`). Zero HTTP/DB imports.
- **Infrastructure (`src/infrastructure/`):**
  - `db.rs`: bounded `PgPool` (`min=0`, `max=10` defaults for Neon scale-to-zero), `acquire_timeout`, per-session `statement_timeout`, and auto-disabled prepared statement cache when `DATABASE_URL` uses `-pooler.` (or `DB_STATEMENT_CACHE_CAPACITY=0`).
  - `postgres/`: parameterized SQLx repositories (`FOR UPDATE` locks on carts/confirmations/orders, `conversations`/`chat_messages` with `ON DELETE CASCADE`).
  - `llm.rs`: OpenAI-compatible streaming client (`reqwest` + `rustls`) supporting ordered multi-provider failover (`LLM_API_KEY_1..N`, `LLM_BASE_URL_N`, `LLM_MODEL_N`), per-slot in-memory cooldowns, all-key log redaction, pre-output SSE error failover, and Gemini-only `extra_content.google.thought_signature` preservation.
  - `order_bus.rs`: in-process broadcast bus backing `GET /api/orders/stream` live order push (G3 SSE).
  - `context.rs`: IST meal-slot detection and cached Open-Meteo weather context (`GET /api/context`).
  - `security.rs`: Argon2id hashing/verification offloaded via `tokio::task::spawn_blocking`; opaque bearer tokens stored as SHA-256 digests.
  - `simulator.rs`: DB-backed background task using `FOR UPDATE SKIP LOCKED` (`LIMIT 100`) and `Notify` wake-up from `place_order` so it executes **0 idle queries** when no orders are in flight (lets Neon scale to zero).
  - `metrics.rs`: Prometheus registry exposed at `GET /metrics` (throughput, active requests, latency histograms, error counts, DB pool gauges, query latency histograms, CPU%, RSS bytes, simulator queue depth).

## Database Schema (Applied)

```mermaid
erDiagram
    restaurants ||--o{ dishes : "ON DELETE CASCADE"
    users ||--o{ auth_tokens : "ON DELETE CASCADE"
    users ||--o| carts : "1 active cart"
    carts ||--o{ cart_items : "ON DELETE CASCADE"
    dishes ||--o{ cart_items : "RESTRICT"
    users ||--o{ order_confirmations : "ON DELETE CASCADE"
    users ||--o{ orders : "RESTRICT"
    order_confirmations ||--o| orders : "UNIQUE single-use"
    orders ||--o{ order_items : "snapshot"
    orders ||--o{ order_status_events : "audit log"
    users ||--o{ conversations : "ON DELETE CASCADE"
    conversations ||--o{ chat_messages : "ON DELETE CASCADE"
```

### Key Decisions
- **Exact text IDs (`R001`–`R120`, `D0001`–`D3000`):** required by evaluator tests.
- **`spice_level` allows `0..5`:** dataset v1 has 430 dishes with `0` despite README stating `1–5`.
- **`allergens TEXT[]` + `GIN`:** fast overlap exclusion (`NOT (allergens && $1::text[])`) without extra joins.
- **Verbatim restaurant `description`:** preserves the 8 prompt-injected descriptions as untrusted data.
- **DB defense-in-depth:** `CHECK` constraints enforce `jain_friendly -> veg`, `total_inr = subtotal + fee + tax`, `total_inr <= 2000 OR high_value_confirmed`, and `UNIQUE (confirmation_id)`.
- **Order concurrency:** `place_order` locks confirmation & cart rows `FOR UPDATE`, validates snapshot hash, consumes `used_at`, inserts order/items/event, and clears cart in one transaction.
- **Image keys & real price stats:** additive nullable `image_key` on `restaurants`, `dishes`, `CartRestaurantInfo`, and `CartItemDetail` (logical keys such as `dishes/street-food/vada-pav-5`, never blobs or full URLs); `search_restaurants` / `get_restaurant` also compute `min_price_inr`, `max_price_inr`, and `avg_price_inr` from the existing `LEFT JOIN dishes` (`price_band` preserved for contract compatibility).
- **Content-hashed static assets:** encoded 8-char SHA-256 hashed AVIF/WebP pairs live in `frontend/public/images/` and map logical keys in `frontend/src/dishImages.ts` (`VITE_IMAGE_BASE_URL` for R2/CDN in prod, zero image bytes served by Rust). `scripts/seed_image_keys.py` reads directly from `frontend/public/images/dishes/` with zero extra dependencies; raw photos and local fetch/encode scripts are gitignored.
- **Chat trace safety:** persisted assistant error rows are shown in history on reload but excluded when replaying context to the LLM.

## Measured Note (Baseline)
- Single-threaded Python `httpx` saturated at `146.4 req/s` (`p50=115ms`), while server-side Prometheus histograms stayed at `p50<=1-5ms` with `~16.9 MB` RSS and `7/20` DB connections.
- The redundant `user_find_by_id` inside `GET /api/profile` has been removed (reuses `AuthUser`).

Contract details: [docs/contract.md](docs/contract.md) · Route table: [docs/routes.md](docs/routes.md).
