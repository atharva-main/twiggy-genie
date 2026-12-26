# Twiggy Genie

Food delivery commerce backend (Rust), remote MCP server (`/mcp`), and Genie web app.

## Database

PostgreSQL seeded from `dataset/twiggy_genie_v1/` (120 restaurants, 3,000 dishes). All SQL scripts are idempotent.

```powershell
psql -U postgres -c "CREATE DATABASE twiggy_genie;"

$files = @(
  "scripts/sql/001_create_catalog_tables.sql",
  "scripts/sql/002_create_catalog_indexes.sql",
  "scripts/sql/003_create_users_and_auth.sql",
  "scripts/sql/004_create_carts_and_orders.sql",
  "scripts/sql/005_create_app_indexes.sql",
  "scripts/sql/006_create_chat_tables.sql"
)
foreach ($f in $files) { psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f $f }

pip install -r scripts/requirements.txt
python scripts/seed_dataset.py
```

Tables: `restaurants`, `dishes`, `users`, `auth_tokens`, `carts`, `cart_items`, `order_confirmations`, `orders`, `order_items`, `order_status_events`, `conversations`, `chat_messages`.

## Backend

Rust (`backend/` — Axum, Tokio, SQLx, Serde, Tower, Tracing, Prometheus). Copy `.env.example` to `.env` and set `DATABASE_URL`.

```powershell
cargo run --manifest-path backend/Cargo.toml
# Or release build:
cargo build --release --manifest-path backend/Cargo.toml
.\backend\target\release\twiggy-backend.exe
```

### API Routes

- **System:** `GET /health`, `GET /metrics` (Prometheus)
- **Auth / Eval:** `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/eval/token`
- **Profile (Bearer):** `GET /api/profile`, `PATCH /api/profile`
- **Catalog:** `GET /api/restaurants`, `GET /api/restaurants/{id}`, `GET /api/restaurants/{id}/menu`, `GET /api/dishes`, `GET /api/context`
- **Cart (Bearer):** `GET /api/cart`, `POST /api/cart/items`, `PATCH /api/cart/items/{dish_id}`, `DELETE /api/cart/items/{dish_id}`, `DELETE /api/cart`
- **Orders (Bearer):** `POST /api/orders/preview`, `GET /api/orders/favorites` (G2), `GET /api/orders/stream` (G3 SSE), `POST /api/orders`, `GET /api/orders`, `GET /api/orders/{id}`, `POST /api/orders/{id}/cancel`
- **Genie Chat (Bearer, SSE):** `POST /api/chat`, `GET /api/chat`, `GET /api/chat/{id}`, `PATCH /api/chat/{id}`, `DELETE /api/chat/{id}`, `POST /api/chat/{id}/messages` (`?stream=true` default SSE or `?stream=false` JSON), `POST /api/chat/{id}/cancel`
- **MCP (Bearer, Streamable HTTP):** `POST /mcp` (`GET` returns `405`, `DELETE` returns `204`)

### MCP Tools (16)

- **Required (8):** `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`
- **Convenience (8):** `search_dishes`, `get_favorites`, `update_cart_item`, `remove_from_cart`, `clear_cart`, `list_orders`, `get_restaurant`, `get_profile` (`update_profile` intentionally omitted)
- **Chat-only internal tool:** `update_plan` (emits persisted task checklist events over SSE; not exposed on `/mcp`)

### Chat SSE Events (`POST /api/chat/{id}/messages`)

- `meta` (`conversation_id`, `user_message_id`, `turn_id`)
- `plan` (`{ goal, steps: [{ id, title, status }] }`)
- `tool_call` (`id`, `name`, `arguments`) / `tool_result` (`id`, `name`, `is_error`, `result`)
- `delta` (`text`), `title` (`title`, `auto_generated`), `done` (`message_id`, `status`, `finish_reason`, `total_tool_calls`, `prompt_tokens`, `completion_tokens`, `latency_ms`), `error` (`code`, `message`, `retryable`, `retry_after_secs?`)
- Guardrails & features: UUID v4 per-user conversations, hard delete (`CASCADE`), active-turn cancel (`POST /api/chat/{id}/cancel` + disconnect cancel), two-turn `preview_order` → `place_order` enforcement in code, LLM title generation with fallback, `extra_content` preservation for Gemini `thought_signature`, `429`/`503` pre-stream retry, final tool-less synthesis on `max_tool_iterations`, Hinglish prompt support, G2 preference memory, IST meal-slot + cached Open-Meteo weather context.

Full route table: [docs/routes.md](docs/routes.md). Contract & error codes: [docs/contract.md](docs/contract.md). Architecture: [ARCHITECTURE.md](ARCHITECTURE.md).

### Eval Token Example

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8080/api/eval/token `
  -ContentType "application/json" `
  -Body '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

### Key Env Vars (see `.env.example`)

- `DATABASE_URL` (required), `BIND_ADDR` (`127.0.0.1:8080`), `ENABLE_EVAL_TOKEN` (`true`), `LOG_FORMAT` (`pretty` | `json`)
- `DB_MAX_CONNECTIONS` (`20`), `DB_STATEMENT_TIMEOUT_MS` (`5000`), `REQUEST_TIMEOUT_MS` (`15000`), `MAX_CONCURRENT_REQUESTS` (`256`)
- `CONFIRMATION_TTL_SECS` (`300`), `SIMULATOR_ENABLED` (`true`), `SIMULATOR_POLL_MS` (`1000`), `SIMULATOR_STEP_MS` (`15000`)
- `LLM_API_KEY_1` (or `LLM_API_KEY`), `LLM_BASE_URL` (`https://generativelanguage.googleapis.com/v1beta/openai`), `LLM_MODEL` (`gemini-3.5-flash-lite`), `LLM_TITLE_MODEL` (optional), `CHAT_STREAM_TIMEOUT_SECS` (`180`), `CHAT_MAX_TOOL_ITERATIONS` (`10`), `CHAT_MAX_HISTORY_MESSAGES` (`40`), `CHAT_MAX_MESSAGE_CHARS` (`4000`)

## Frontend

React + Tailwind CSS v4 + TypeScript (Vite) Genie + commerce UI in `frontend/`.

```powershell
npm --prefix frontend install
npm --prefix frontend run dev    # http://localhost:3000 (proxies /api & /health -> 127.0.0.1:8080)
npm --prefix frontend run build  # Type-check & production build
```

- **Auth:** Demo User (`POST /api/eval/token`), Login, Sign Up
- **Pages (header segmented nav):**
  - **`Browse`** — classic spacious home page with live IST meal-time & weather banner (clickable suggested cuisines), Top Highlights, search/filters, restaurant & menu views, and slide-over `CartDrawer` with inline 2-step checkout (`OrderPreviewPanel`)
  - **`Genie`** — dedicated SSE chat page with agentic task planning (`plan` checklist), collapsible `tool_call`/`tool_result` trace, `☰` history popover (hover rename/delete), Stop/cancel, offline banner + rate-limit retry UI, **"Your usuals"** chips (G2), browser Voice STT mic (`en-IN`) + TTS speaker toggle, Hinglish sample prompt, and docked `Live Cart` card (inline checkout + active order card)
  - **`Orders`** — order history, **G3 live SSE order push** (`GET /api/orders/stream` with reconnect + fallback polling), stepper/timeline, and cancel
- **Testing without LLM:** toggle **`Sim mode`** inside the Genie chat header to simulate backend SSE events while calling real catalog, cart, preview, and order APIs (`localStorage`-isolated chat history)
- **Theme:** Swappable `@theme` tokens in `frontend/src/index.css` (`#2A1236`, `#5E2A84`, `#9A6BD3`, `#D2B45B`, `#F6F0E2`)

## Tests

```powershell
# Rust formatting, lint, unit & PostgreSQL integration tests
cargo fmt --manifest-path backend/Cargo.toml -- --check
cargo clippy --manifest-path backend/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path backend/Cargo.toml

# Python end-to-end API, MCP & chat tests (against running backend; add TWIGGY_RUN_LIVE_CHAT=1 for live LLM SSE)
$env:TWIGGY_BASE_URL = "http://127.0.0.1:8080"
$env:TWIGGY_RUN_LIVE_CHAT = "1"
python -m pytest tests/api/test_api.py tests/api/test_mcp.py tests/api/test_chat.py -v

# M6 end-to-end eval harness (25+ intents from dataset/twiggy_genie_v1/intents.json)
python tests/evals/run_evals.py --base-url http://127.0.0.1:8080 --limit 25 --delay 8 --retries 2 --output tests/evals/report.json
# Optional live LLM SSE smoke test (uses LLM_API_KEY_1):
$env:TWIGGY_RUN_LIVE_CHAT = "1"
python -m pytest tests/api/test_chat.py -k live_sse -v

# Load tests (Python async baseline, or k6 if installed)
python tests/load/load_test.py --base-url http://127.0.0.1:8080 --concurrency 25 --duration 10
k6 run tests/load/load_test.js
```

### Eval Results (`tests/evals/run_evals.py`, `gemini-3.5-flash-lite`)

- **Initial 25-intent baseline (`tests/evals/report.json`):** `13/25` (`52.0%`), `0` diet/allergen/confirmation violations. Failures: **11** hit Gemini free-tier `429` (after Intents #1–#3 burned `23K–64K` prompt tokens each opening menus one by one), **1** exceeded budget due to ₹30 delivery fee (`#1`: `₹302 > ₹300`), and `#3`/`#19`/`#20` hit `max_tool_iterations`.
- **Fixes applied:** added cross-restaurant `search_dishes` + `exclude_allergens`, delivery-fee budget rule in prompt, pre-stream `429`/`503` backoff retry, tool-less synthesis on `max_tool_iterations`, and stricter eval checks (`finish_reason == "max_iterations"` fails, error codes logged).
- **Post-fix verification (`tests/evals/report_after.json`, Intents #1–#5, `--delay 5 --retries 1`):** **`5/5` (`100.0%`), `0` violations**, `avg 3.4` tool calls, `p50=11.1s`, `#1` dropped `10 -> 3` tools (`63.8K -> 17.1K` tokens), `#3` dropped `10 -> 3` tools (`60.7K -> 16.4K` tokens). Re-run `--limit 25 --delay 8 --retries 2` to capture final 25-intent table before submission.

### Measured Baseline (release binary, local Windows + PostgreSQL 18, 25 concurrent, 10s)

- **Throughput / Errors:** `146.4 req/s` (`1482` requests), `0.00%` errors (client-side `httpx` single-threaded asyncio)
- **Server-side latency (`/metrics` histograms):** `/health` `p50<=1.0ms p95<=2.5ms`, `/api/profile` `p50<=2.5ms p95<=5.0ms`, `/api/restaurants/{id}/menu` `p50<=5.0ms p95<=10.0ms`, `/api/restaurants` `p50<=5.0ms p95<=10.0ms p99<=25.0ms`
- **Client-observed latency (`httpx`):** `p50=115.37ms p95=498.35ms p99=753.29ms`
- **Footprint:** `~16.9 MB` RSS, `7/20` DB pool connections opened
