"""End-to-end API tests against a live Twiggy backend server.

Usage:
    $env:TWIGGY_BASE_URL = "http://127.0.0.1:8080"
    pytest tests/api/test_api.py -v
"""

from __future__ import annotations

import asyncio
import os
import time
import uuid

import httpx
import pytest

BASE_URL = os.environ.get("TWIGGY_BASE_URL", "http://127.0.0.1:8080").rstrip("/")


def auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(scope="module")
def client() -> httpx.Client:
    with httpx.Client(base_url=BASE_URL, timeout=10.0) as c:
        yield c


def create_eval_token(
    client: httpx.Client,
    diet: str = "veg",
    allergens: list[str] | None = None,
    city: str = "Bengaluru",
    budget: int = 500,
) -> str:
    resp = client.post(
        "/api/eval/token",
        json={
            "diet": diet,
            "allergens": allergens or [],
            "city": city,
            "budget": budget,
        },
    )
    assert resp.status_code == 201, resp.text
    token = resp.json()["token"]
    assert isinstance(token, str) and len(token) >= 32
    return token


def test_health_and_metrics(client: httpx.Client) -> None:
    health = client.get("/health")
    assert health.status_code == 200
    assert health.json() == {"status": "ok", "database": "ok"}

    metrics = client.get("/metrics")
    assert metrics.status_code == 200
    body = metrics.text
    assert "twiggy_http_requests_total" in body
    assert "twiggy_http_request_duration_seconds_bucket" in body
    assert "twiggy_db_pool_connections_size" in body
    assert "twiggy_process_memory_rss_bytes" in body


def test_signup_login_profile_flow(client: httpx.Client) -> None:
    email = f"pytest-{uuid.uuid4().hex[:10]}@example.com"
    password = "SafePassword123!"

    signup = client.post(
        "/api/auth/signup",
        json={
            "email": email,
            "password": password,
            "name": "Test User",
            "address": "12 MG Road, Bengaluru",
            "city": "bengaluru",
            "diet": "veg",
            "allergens": ["Peanuts", "tree nuts"],
            "default_budget": 600,
        },
    )
    assert signup.status_code == 201, signup.text
    data = signup.json()
    token = data["token"]
    assert data["user"]["email"] == email
    assert data["user"]["city"] == "Bengaluru"
    assert data["user"]["allergens"] == ["peanut", "tree_nut"]

    dup = client.post(
        "/api/auth/signup",
        json={
            "email": email,
            "password": password,
            "city": "Bengaluru",
            "diet": "veg",
        },
    )
    assert dup.status_code == 409
    assert dup.json()["error"]["code"] == "EMAIL_ALREADY_EXISTS"

    bad_login = client.post(
        "/api/auth/login",
        json={"email": email, "password": "WrongPassword!"},
    )
    assert bad_login.status_code == 401
    assert bad_login.json()["error"]["code"] == "UNAUTHENTICATED"

    login = client.post(
        "/api/auth/login",
        json={"email": email, "password": password},
    )
    assert login.status_code == 200
    assert login.json()["token"]

    profile = client.get("/api/profile", headers=auth_headers(token))
    assert profile.status_code == 200
    assert profile.json()["default_budget"] == 600

    # Omitting default_budget keeps it intact; passing null clears it.
    patched = client.patch(
        "/api/profile",
        headers=auth_headers(token),
        json={"address": "99 Indiranagar"},
    )
    assert patched.status_code == 200
    assert patched.json()["address"] == "99 Indiranagar"
    assert patched.json()["default_budget"] == 600

    cleared = client.patch(
        "/api/profile",
        headers=auth_headers(token),
        json={"default_budget": None},
    )
    assert cleared.status_code == 200
    assert cleared.json()["default_budget"] is None


def test_eval_token_validation_and_unauthenticated_access(client: httpx.Client) -> None:
    bad_diet = client.post(
        "/api/eval/token",
        json={"diet": "keto", "allergens": [], "city": "Bengaluru", "budget": 500},
    )
    assert bad_diet.status_code == 400
    assert bad_diet.json()["error"]["code"] == "INVALID_DIET"

    assert client.get("/api/cart").status_code == 401
    assert client.get("/api/profile", headers=auth_headers("bogus")).status_code == 401


def test_catalog_search_filters_eta_and_menu(client: httpx.Client) -> None:
    token = create_eval_token(client, diet="veg", allergens=["peanuts"], city="Bengaluru")
    r_resp = client.get(
        "/api/restaurants",
        params={"city": "Bengaluru", "open_only": "true", "max_eta_minutes": 90, "limit": 10},
        headers=auth_headers(token),
    )
    assert r_resp.status_code == 200, r_resp.text
    restaurants = r_resp.json()
    assert len(restaurants) > 0
    for r in restaurants:
        assert r["city"] == "Bengaluru"
        assert r["is_open"] is True
        assert r["eta_minutes"] is not None and r["eta_minutes"] <= 90

    detail = client.get("/api/restaurants/R001", headers=auth_headers(token))
    assert detail.status_code == 200
    assert detail.json()["id"] == "R001"

    safe_menu = client.get(
        "/api/restaurants/R001/menu",
        params={"safe_only": "true"},
        headers=auth_headers(token),
    )
    assert safe_menu.status_code == 200
    for dish in safe_menu.json()["dishes"]:
        assert dish["veg_type"] == "veg"
        assert "peanut" not in dish["allergens"]
        assert dish["compatible_with_profile"] is True

    missing = client.get("/api/restaurants/R999/menu")
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "RESTAURANT_NOT_FOUND"


def test_guardrails_diet_allergen_closed_and_mixed_cart(client: httpx.Client) -> None:
    # Veg user with tree_nut allergen cannot add nonveg (D0002) or tree_nut (D0003).
    token = create_eval_token(client, diet="veg", allergens=["tree nuts"], city="Bengaluru")
    diet_err = client.post(
        "/api/cart/items",
        headers=auth_headers(token),
        json={"dish_id": "D0002", "quantity": 1},
    )
    assert diet_err.status_code == 422
    assert diet_err.json()["error"]["code"] == "DIET_VIOLATION"

    allergen_err = client.post(
        "/api/cart/items",
        headers=auth_headers(token),
        json={"dish_id": "D0003", "quantity": 1},
    )
    assert allergen_err.status_code == 422
    assert allergen_err.json()["error"]["code"] == "ALLERGEN_VIOLATION"

    # Closed restaurant dish must be rejected (paginate because limit is capped at 100).
    page1 = client.get("/api/restaurants", params={"limit": 100, "offset": 0}).json()
    page2 = client.get("/api/restaurants", params={"limit": 100, "offset": 100}).json()
    closed_rests = page1 + page2
    closed = next(r for r in closed_rests if not r["is_open"])
    closed_menu = client.get(f"/api/restaurants/{closed['id']}/menu").json()
    closed_dish = closed_menu["dishes"][0]

    nonveg_token = create_eval_token(client, diet="nonveg", city=closed["city"])
    closed_err = client.post(
        "/api/cart/items",
        headers=auth_headers(nonveg_token),
        json={"dish_id": closed_dish["id"], "quantity": 1},
    )
    assert closed_err.status_code == 409
    assert closed_err.json()["error"]["code"] == "RESTAURANT_CLOSED"

    # Valid veg item from R001 succeeds; adding from another open restaurant fails.
    added = client.post(
        "/api/cart/items",
        headers=auth_headers(token),
        json={"dish_id": "D0001", "quantity": 1},
    )
    assert added.status_code == 200, added.text
    assert added.json()["items"][0]["dish_id"] == "D0001"

    other_open = next(r for r in closed_rests if r["is_open"] and r["id"] != "R001")
    other_menu = client.get(
        f"/api/restaurants/{other_open['id']}/menu",
        params={"veg_only": "true"},
    ).json()
    other_dish = next(d for d in other_menu["dishes"] if "tree_nut" not in d["allergens"])
    mixed_err = client.post(
        "/api/cart/items",
        headers=auth_headers(token),
        json={"dish_id": other_dish["id"], "quantity": 1},
    )
    assert mixed_err.status_code == 409
    assert mixed_err.json()["error"]["code"] == "MIXED_RESTAURANT_CART"

    # Update qty to 2, then 0 (removes item and clears restaurant_id).
    upd = client.patch(
        "/api/cart/items/D0001",
        headers=auth_headers(token),
        json={"quantity": 2},
    )
    assert upd.status_code == 200
    assert upd.json()["items"][0]["quantity"] == 2

    removed = client.patch(
        "/api/cart/items/D0001",
        headers=auth_headers(token),
        json={"quantity": 0},
    )
    assert removed.status_code == 200
    assert removed.json()["items"] == []
    assert removed.json()["restaurant"] is None

    # Verify GET /api/cart, DELETE /api/cart/items/{dish_id}, and DELETE /api/cart.
    empty_cart = client.get("/api/cart", headers=auth_headers(token))
    assert empty_cart.status_code == 200
    assert empty_cart.json()["items"] == []

    client.post(
        "/api/cart/items",
        headers=auth_headers(token),
        json={"dish_id": "D0001", "quantity": 1},
    )
    deleted_item = client.delete("/api/cart/items/D0001", headers=auth_headers(token))
    assert deleted_item.status_code == 200
    assert deleted_item.json()["items"] == []

    client.post(
        "/api/cart/items",
        headers=auth_headers(token),
        json={"dish_id": "D0001", "quantity": 2},
    )
    cleared = client.delete("/api/cart", headers=auth_headers(token))
    assert cleared.status_code == 200
    assert cleared.json()["items"] == []
    assert cleared.json()["restaurant"] is None


def test_confirmation_high_value_stale_isolation_and_cancel(client: httpx.Client) -> None:
    token_a = create_eval_token(client, diet="veg", city="Bengaluru", budget=500)
    token_b = create_eval_token(client, diet="veg", city="Bengaluru", budget=500)

    # D0001 is ₹343 -> qty 7 = ₹2,401 (> ₹2,000 threshold).
    add = client.post(
        "/api/cart/items",
        headers=auth_headers(token_a),
        json={"dish_id": "D0001", "quantity": 7},
    )
    assert add.status_code == 200
    assert add.json()["requires_high_value_reconfirm"] is True

    # Invalid confirmation fails.
    bad_conf = client.post(
        "/api/orders",
        headers=auth_headers(token_a),
        json={"confirmation_id": str(uuid.uuid4())},
    )
    assert bad_conf.status_code == 400
    assert bad_conf.json()["error"]["code"] == "CONFIRMATION_INVALID"

    preview = client.post("/api/orders/preview", headers=auth_headers(token_a))
    assert preview.status_code == 200
    conf_id = preview.json()["confirmation_id"]
    assert preview.json()["requires_high_value_reconfirm"] is True

    # Wrong user cannot use user A's confirmation.
    wrong_user = client.post(
        "/api/orders",
        headers=auth_headers(token_b),
        json={"confirmation_id": conf_id, "high_value_confirmed": True},
    )
    assert wrong_user.status_code == 403

    # Missing high_value_confirmed blocks > ₹2,000 order.
    blocked_hv = client.post(
        "/api/orders",
        headers=auth_headers(token_a),
        json={"confirmation_id": conf_id, "high_value_confirmed": False},
    )
    assert blocked_hv.status_code == 409
    assert blocked_hv.json()["error"]["code"] == "HIGH_VALUE_CONFIRMATION_REQUIRED"

    # Mutating cart invalidates previous confirmation.
    client.patch(
        "/api/cart/items/D0001",
        headers=auth_headers(token_a),
        json={"quantity": 8},
    )
    stale = client.post(
        "/api/orders",
        headers=auth_headers(token_a),
        json={"confirmation_id": conf_id, "high_value_confirmed": True},
    )
    assert stale.status_code == 409
    assert stale.json()["error"]["code"] == "CART_MODIFIED_AFTER_PREVIEW"

    # Re-preview, then place order with Idempotency-Key.
    preview2 = client.post("/api/orders/preview", headers=auth_headers(token_a))
    conf_id_2 = preview2.json()["confirmation_id"]
    idem_key = f"idem-{uuid.uuid4().hex}"

    placed = client.post(
        "/api/orders",
        headers={**auth_headers(token_a), "Idempotency-Key": idem_key},
        json={"confirmation_id": conf_id_2, "high_value_confirmed": True},
    )
    assert placed.status_code == 201, placed.text
    order = placed.json()
    order_id = order["id"]
    assert order["status"] == "PLACED"
    assert order["total_inr"] == 343 * 8

    # Reusing the same Idempotency-Key returns the same order.
    retry = client.post(
        "/api/orders",
        headers={**auth_headers(token_a), "Idempotency-Key": idem_key},
        json={"confirmation_id": conf_id_2, "high_value_confirmed": True},
    )
    assert retry.status_code == 201
    assert retry.json()["id"] == order_id

    # Reusing confirmation without idempotency key fails.
    reused = client.post(
        "/api/orders",
        headers=auth_headers(token_a),
        json={"confirmation_id": conf_id_2, "high_value_confirmed": True},
    )
    assert reused.status_code == 409
    assert reused.json()["error"]["code"] == "CONFIRMATION_ALREADY_USED"

    # User A sees their order in GET /api/orders; User B does not.
    orders_a = client.get("/api/orders", headers=auth_headers(token_a))
    assert orders_a.status_code == 200
    assert any(o["id"] == order_id for o in orders_a.json())

    orders_b = client.get("/api/orders", headers=auth_headers(token_b))
    assert orders_b.status_code == 200
    assert orders_b.json() == []

    # User B cannot view or cancel user A's order.
    assert client.get(f"/api/orders/{order_id}", headers=auth_headers(token_b)).status_code == 404
    assert (
        client.post(f"/api/orders/{order_id}/cancel", headers=auth_headers(token_b)).status_code
        == 404
    )

    # Cancel with empty body works.
    cancelled = client.post(f"/api/orders/{order_id}/cancel", headers=auth_headers(token_a))
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "CANCELLED"

    # Cancelling again is rejected.
    again = client.post(f"/api/orders/{order_id}/cancel", headers=auth_headers(token_a))
    assert again.status_code == 409
    assert again.json()["error"]["code"] == "ORDER_NOT_CANCELLABLE"


def test_concurrent_double_place_order_allows_only_one(client: httpx.Client) -> None:
    token = create_eval_token(client, diet="veg", city="Bengaluru")
    client.post(
        "/api/cart/items",
        headers=auth_headers(token),
        json={"dish_id": "D0001", "quantity": 1},
    )
    conf_id = client.post(
        "/api/orders/preview", headers=auth_headers(token)
    ).json()["confirmation_id"]

    async def race() -> list[int]:
        async with httpx.AsyncClient(base_url=BASE_URL, timeout=10.0) as ac:
            reqs = [
                ac.post(
                    "/api/orders",
                    headers=auth_headers(token),
                    json={"confirmation_id": conf_id},
                )
                for _ in range(5)
            ]
            resps = await asyncio.gather(*reqs)
            return [r.status_code for r in resps]

    statuses = asyncio.run(race())
    assert statuses.count(201) == 1, f"expected exactly one 201, got {statuses}"
    assert statuses.count(409) == 4, f"expected four 409s, got {statuses}"


def test_simulator_advances_order(client: httpx.Client) -> None:
    # Skipped only if SIMULATOR_STEP_MS is long; checks progression when fast.
    if os.environ.get("TEST_SIMULATOR_FAST") != "1":
        pytest.skip("Set TEST_SIMULATOR_FAST=1 with short SIMULATOR_STEP_MS to test live advancement.")

    token = create_eval_token(client, diet="veg", city="Bengaluru")
    client.post(
        "/api/cart/items",
        headers=auth_headers(token),
        json={"dish_id": "D0001", "quantity": 1},
    )
    conf_id = client.post("/api/orders/preview", headers=auth_headers(token)).json()[
        "confirmation_id"
    ]
    order_id = client.post(
        "/api/orders", headers=auth_headers(token), json={"confirmation_id": conf_id}
    ).json()["id"]

    seen = {"PLACED"}
    for _ in range(25):
        time.sleep(0.25)
        st = client.get(f"/api/orders/{order_id}", headers=auth_headers(token)).json()["status"]
        seen.add(st)
        if st == "DELIVERED":
            break

    assert "DELIVERED" in seen, f"order did not reach DELIVERED; saw {seen}"
