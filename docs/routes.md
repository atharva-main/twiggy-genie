| Method | Route | Auth | Definition |
| --- | --- | --- | --- |
| `GET` | `/ping` | Public | Lightweight DB-free liveness / keep-alive check (returns `200 ok`; does not wake Neon). |
| `GET` | `/health` | Public | Liveness and PostgreSQL readiness check. |
| `GET` | `/metrics` | Public | Prometheus metrics (throughput, latency histograms, errors, DB pool, CPU, RSS, simulator depth). |
| `POST` | `/api/auth/signup` | Public | Register a new user with dietary profile and return a bearer token + user. |
| `POST` | `/api/auth/login` | Public | Authenticate email/password and return a bearer token + user. |
| `POST` | `/api/eval/token` | Eval | Create a fresh isolated user from `{diet, allergens, city, budget}` and return `{token}`. |
| `GET` | `/api/profile` | Bearer | Get the authenticated user's profile. |
| `PATCH` | `/api/profile` | Bearer | Update name, address, city/coordinates, diet, allergens, or `default_budget` (`null` clears). |
| `GET` | `/api/restaurants` | Optional Bearer | Search/filter restaurants (`city`, `cuisine`, `query`, `veg_only`, `open_only`, `min_rating`, `max_price_band`, `max_eta_minutes`, `sort=rating\|distance\|eta`, `limit`, `offset`). |
| `GET` | `/api/restaurants/{id}` | Optional Bearer | Get single restaurant summary and ETA. |
| `GET` | `/api/restaurants/{id}/menu` | Optional Bearer | Get restaurant menu with filters (`max_price`, `min_spice`, `max_spice`, `jain_only`, `veg_only`, `safe_only`, `exclude_allergens`) and profile compatibility flags. |
| `GET` | `/api/dishes` | Optional Bearer | Cross-restaurant dish search (`city`, `cuisine`, `query`, `open_only`, `max_price`, `min_spice`, `max_spice`, `veg_only`, `jain_only`, `safe_only`, `exclude_allergens`, `max_eta_minutes`, `limit`, `offset`). |
| `GET` | `/api/context` | Optional Bearer | IST time-of-day meal slot, suggested cuisines, and cached Open-Meteo weather (falls back gracefully when offline). |
| `GET` | `/api/cart` | Bearer | View active cart, authoritative totals, ETA, and `requires_high_value_reconfirm`. |
| `POST` | `/api/cart/items` | Bearer | Add a dish to the active cart (enforces open restaurant, availability, diet, allergens, single-restaurant cart, quantity `1..50`). |
| `PATCH` | `/api/cart/items/{dish_id}` | Bearer | Set cart item quantity (`0` removes item; `1..50` re-validates guardrails). |
| `DELETE` | `/api/cart/items/{dish_id}` | Bearer | Remove a dish from the active cart. |
| `DELETE` | `/api/cart` | Bearer | Clear all items from the active cart. |
| `POST` | `/api/orders/preview` | Bearer | Re-validate cart and issue a single-use, expiring `confirmation_id` with authoritative pricing and warnings. |
| `GET` | `/api/orders/favorites` | Bearer | Most frequently ordered non-cancelled dishes for this user with current safety/open flags (G2 preference memory). |
| `GET` | `/api/orders/stream` | Bearer | Live SSE push of order status transitions for the authenticated user (`connected`, `order_update`) (G3). |
| `POST` | `/api/orders` | Bearer | Place an order using a valid `confirmation_id` (supports `Idempotency-Key` header; requires `high_value_confirmed: true` above ₹2,000). |
| `GET` | `/api/orders` | Bearer | List the authenticated user's orders (`limit`, `offset`). |
| `GET` | `/api/orders/{id}` | Bearer | Get order details, items, and status timeline (owner only). |
| `POST` | `/api/orders/{id}/cancel` | Bearer | Cancel an order if status is `PLACED`, `ACCEPTED`, or `PREPARING` (owner only). |
| `POST` | `/api/chat` | Bearer | Create a new isolated conversation (UUID v4 ID, optional initial `title`). |
| `GET` | `/api/chat` | Bearer | List the authenticated user's conversations (`limit`, `offset`, newest first). |
| `GET` | `/api/chat/{id}` | Bearer | Load conversation details, `active_plan`, and full message/tool trace history (owner only). |
| `PATCH` | `/api/chat/{id}` | Bearer | Manually rename a conversation (`title`, disables auto-title overwrite; owner only). |
| `DELETE` | `/api/chat/{id}` | Bearer | Cancel any active turn and hard-delete the conversation and messages (`CASCADE`; owner only). |
| `POST` | `/api/chat/{id}/messages` | Bearer | Send a user message and run the Genie loop (`?stream=true` default SSE or `?stream=false` JSON). |
| `POST` | `/api/chat/{id}/cancel` | Bearer | Cancel the active streaming turn in a conversation (idempotent; owner only). |
| `POST` | `/mcp` | Bearer | Remote Streamable HTTP MCP endpoint (JSON-RPC 2.0, 16 tools). |
| `GET` | `/mcp` | Public | Returns `405 Method Not Allowed` (stateless server; no server-initiated SSE stream). |
| `DELETE` | `/mcp` | Bearer | Terminates client session (`204 No Content`). |
