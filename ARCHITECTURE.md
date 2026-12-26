# Architecture

## Status

| Component | Path | Status |
| --- | --- | --- |
| Catalog & app DB schema | `scripts/sql/001..006_*.sql` | Built & applied (12 tables, 36 indexes) |
| Dataset seeder | `scripts/seed_dataset.py` | Built & seeded (120 restaurants, 3,000 dishes) |
| API / MCP contract | `docs/contract.md` | Defined |
| Commerce API (Rust) | `backend/src/` | Built & tested |
| Observability (`/metrics`) | `backend/src/infrastructure/metrics.rs` | Built (Prometheus + structured logs) |
| API & load tests | `tests/api/`, `tests/load/` | Built & verified (incl. `test_mcp.py`, `test_chat.py`) |
| MCP Server (`/mcp`) | `backend/src/api/mcp/` | Built & verified live (14 tools, stateless Streamable HTTP JSON-RPC 2.0) |
| Genie Chat Backend (`/api/chat*`) | `backend/src/application/chat_service.rs`, `backend/src/infrastructure/llm.rs`, `backend/src/api/routes/chat.rs` | Built & verified (SSE planning, auto-title, cancel, persisted traces) |
| Genie Web App | `frontend/` | Commerce UI built (no AI chat UI yet) |

## Backend Layers (`backend/src/`)

```mermaid
flowchart LR
    HTTP["API Layer (src/api/)<br/>Axum routes, DTOs, AuthUser, ApiError"] --> APP["Application Layer (src/application/)<br/>Services & repository traits"]
    APP --> DOM["Domain Layer (src/domain/)<br/>Entities, rules, state machine, errors"]
    APP --> INFRA["Infrastructure Layer (src/infrastructure/)<br/>SQLx repos, Argon2, metrics, simulator"]
    INFRA --> DB[("PostgreSQL")]
```

- **API (`src/api/`):** route wiring, `AppJson` validation, `AuthUser` / `OptionalAuthUser`, request-ID/backpressure/timeout/metrics middleware. Zero SQL or business logic.
- **Application (`src/application/`):** `AuthService`, `ProfileService`, `CatalogService`, `CartService`, `OrderService`, `ChatService` (SSE agent loop, `update_plan`, auto-title, turn cancellation, two-turn `preview_order` → `place_order` check), and narrow traits in `ports.rs`.
- **Domain (`src/domain/`):** pure Rust rules (`diet`, normalized `allergens`, `is_open`, `> ₹2,000` re-confirm, Haversine ETA, pricing, snapshot SHA-256 hash, order state machine) plus chat types/validators/safe history trimming (`chat.rs`). Zero HTTP/DB imports.
- **Infrastructure (`src/infrastructure/`):**
  - `db.rs`: bounded `PgPool` with `acquire_timeout` and per-session `statement_timeout`.
  - `postgres/`: parameterized SQLx repositories (`FOR UPDATE` locks on carts/confirmations/orders, `conversations`/`chat_messages` with `ON DELETE CASCADE`).
  - `llm.rs`: OpenAI-compatible streaming client (`reqwest` + `rustls`) targeting Google AI Studio Gemini by default; preserves `extra_content.google.thought_signature` on streamed tool calls.
  - `security.rs`: Argon2id hashing/verification offloaded via `tokio::task::spawn_blocking`; opaque bearer tokens stored as SHA-256 digests.
  - `simulator.rs`: DB-backed background task polling due orders with `FOR UPDATE SKIP LOCKED` and bounded `LIMIT 100`.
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
```

### Key Decisions
- **Exact text IDs (`R001`–`R120`, `D0001`–`D3000`):** required by evaluator tests.
- **`spice_level` allows `0..5`:** dataset v1 has 430 dishes with `0` despite README stating `1–5`.
- **`allergens TEXT[]` + `GIN`:** fast overlap exclusion (`NOT (allergens && $1::text[])`) without extra joins.
- **Verbatim restaurant `description`:** preserves the 8 prompt-injected descriptions as untrusted data.
- **DB defense-in-depth:** `CHECK` constraints enforce `jain_friendly -> veg`, `total_inr = subtotal + fee + tax`, `total_inr <= 2000 OR high_value_confirmed`, and `UNIQUE (confirmation_id)`.
- **Order concurrency:** `place_order` locks confirmation & cart rows `FOR UPDATE`, validates snapshot hash, consumes `used_at`, inserts order/items/event, and clears cart in one transaction.

## Measured Note (Baseline)
- Single-threaded Python `httpx` saturated at `146.4 req/s` (`p50=115ms`), while server-side Prometheus histograms stayed at `p50<=1-5ms` with `~16.9 MB` RSS and `7/20` DB connections.
- Follow-up optimization candidate: `GET /api/profile` currently re-queries `users` after `AuthUser` already loaded it (`user_find_by_id`).

Contract details: [docs/contract.md](docs/contract.md).
