"""End-to-end tests for the remote Streamable HTTP MCP server at /mcp.

Validates JSON-RPC 2.0 protocol handling, bearer auth, schema validity
against jsonschema, all 16 tools, guardrails, and injection-resistant args.

Usage:
    $env:TWIGGY_BASE_URL = "http://127.0.0.1:8080"
    pytest tests/api/test_mcp.py -v
"""

from __future__ import annotations

import json
import os
import uuid
from typing import Any

import httpx
import jsonschema
import pytest

BASE_URL = os.environ.get("TWIGGY_BASE_URL", "http://127.0.0.1:8080").rstrip("/")

REQUIRED_TOOLS = {
    "search_restaurants",
    "get_menu",
    "add_to_cart",
    "view_cart",
    "preview_order",
    "place_order",
    "track_order",
    "cancel_order",
}

GOOD_TO_HAVE_TOOLS = {
    "search_dishes",
    "get_favorites",
    "update_cart_item",
    "remove_from_cart",
    "clear_cart",
    "list_orders",
    "get_restaurant",
    "get_profile",
}


@pytest.fixture(scope="module")
def client() -> httpx.Client:
    with httpx.Client(base_url=BASE_URL, timeout=10.0) as c:
        yield c


def eval_token(
    client: httpx.Client,
    diet: str = "veg",
    allergens: list[str] | None = None,
    city: str = "Bengaluru",
    budget: int = 500,
) -> str:
    resp = client.post(
        "/api/eval/token",
        json={"diet": diet, "allergens": allergens or [], "city": city, "budget": budget},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["token"]


def mcp_call(
    client: httpx.Client,
    token: str,
    method: str,
    params: dict[str, Any] | None = None,
    req_id: int = 1,
    session_id: str | None = None,
) -> httpx.Response:
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/json, text/event-stream",
    }
    if session_id:
        headers["Mcp-Session-Id"] = session_id
    body: dict[str, Any] = {"jsonrpc": "2.0", "id": req_id, "method": method}
    if params is not None:
        body["params"] = params
    return client.post("/mcp", headers=headers, json=body)


def call_tool(
    client: httpx.Client,
    token: str,
    name: str,
    arguments: dict[str, Any] | None = None,
    schemas: dict[str, dict[str, Any]] | None = None,
    expect_error: bool = False,
) -> dict[str, Any]:
    resp = mcp_call(
        client,
        token,
        "tools/call",
        {"name": name, "arguments": arguments or {}},
    )
    assert resp.status_code == 200, resp.text
    result = resp.json()["result"]
    assert result["isError"] is expect_error, f"{name}: {result}"
    parsed_text = json.loads(result["content"][0]["text"])
    if not expect_error:
        assert "structuredContent" in result
        if schemas is not None:
            jsonschema.validate(instance=result["structuredContent"], schema=schemas[name]["outputSchema"])
        return result["structuredContent"]
    assert "structuredContent" not in result
    return parsed_text


def test_mcp_auth_and_transport_methods(client: httpx.Client) -> None:
    unauth = client.post(
        "/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
    )
    assert unauth.status_code == 401
    assert "Bearer" in unauth.headers.get("www-authenticate", "")

    bad = mcp_call(client, "invalid-token", "tools/list")
    assert bad.status_code == 401

    get_resp = client.get("/mcp")
    assert get_resp.status_code == 405
    assert "POST" in get_resp.headers.get("allow", "")

    token = eval_token(client)
    init = mcp_call(
        client,
        token,
        "initialize",
        {
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": {"name": "pytest-mcp", "version": "1.0.0"},
        },
    )
    assert init.status_code == 200
    assert init.headers.get("mcp-session-id")
    init_res = init.json()["result"]
    assert init_res["protocolVersion"] == "2025-06-18"
    assert init_res["serverInfo"]["name"] == "twiggy-mcp"

    # Notification receives 202 Accepted with empty body.
    notif = client.post(
        "/mcp",
        headers={"Authorization": f"Bearer {token}"},
        json={"jsonrpc": "2.0", "method": "notifications/initialized"},
    )
    assert notif.status_code == 202

    # Ping and batch request.
    ping = mcp_call(client, token, "ping")
    assert ping.status_code == 200
    assert ping.json()["result"] == {}

    batch = client.post(
        "/mcp",
        headers={"Authorization": f"Bearer {token}"},
        json=[
            {"jsonrpc": "2.0", "id": 10, "method": "ping"},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 11, "method": "ping"},
        ],
    )
    assert batch.status_code == 200
    assert [r["id"] for r in batch.json()] == [10, 11]

    # Unknown tool returns JSON-RPC -32602.
    unknown = mcp_call(client, token, "tools/call", {"name": "drop_database", "arguments": {}})
    assert unknown.status_code == 200
    assert unknown.json()["error"]["code"] == -32602

    # Session DELETE returns 204.
    deleted = client.delete("/mcp", headers={"Authorization": f"Bearer {token}"})
    assert deleted.status_code == 204


def test_mcp_tools_list_and_schemas(client: httpx.Client) -> None:
    token = eval_token(client)
    resp = mcp_call(client, token, "tools/list")
    assert resp.status_code == 200
    tools = resp.json()["result"]["tools"]
    names = {t["name"] for t in tools}

    assert REQUIRED_TOOLS.issubset(names)
    assert GOOD_TO_HAVE_TOOLS.issubset(names)
    assert "update_profile" not in names

    for tool in tools:
        assert tool["description"].strip()
        jsonschema.Draft202012Validator.check_schema(tool["inputSchema"])
        jsonschema.Draft202012Validator.check_schema(tool["outputSchema"])


def test_mcp_full_ordering_flow_and_guardrails(client: httpx.Client) -> None:
    token_a = eval_token(client, diet="veg", allergens=["peanuts", "tree nuts"], city="Bengaluru", budget=500)
    token_b = eval_token(client, diet="nonveg", city="Bengaluru")

    tools = mcp_call(client, token_a, "tools/list").json()["result"]["tools"]
    schemas = {t["name"]: t for t in tools}

    # Read-only profile + catalog tools.
    profile = call_tool(client, token_a, "get_profile", schemas=schemas)
    assert profile["diet"] == "veg"
    assert profile["allergens"] == ["peanut", "tree_nut"]

    rests = call_tool(
        client,
        token_a,
        "search_restaurants",
        {"city": "Bengaluru", "open_only": True, "limit": 10},
        schemas=schemas,
    )
    assert rests["count"] > 0
    assert "untrusted" in rests["data_warning"].lower()

    rest = call_tool(client, token_a, "get_restaurant", {"restaurant_id": "R001"}, schemas=schemas)
    assert rest["id"] == "R001"

    menu = call_tool(
        client,
        token_a,
        "get_menu",
        {"restaurant_id": "R001", "safe_only": True},
        schemas=schemas,
    )
    assert all(d["compatible_with_profile"] for d in menu["dishes"])

    # Cross-restaurant dish search with extra allergen exclusion & preference memory.
    searched_dishes = call_tool(
        client,
        token_a,
        "search_dishes",
        {"city": "Bengaluru", "open_only": True, "safe_only": True, "exclude_allergens": ["dairy"], "limit": 5},
        schemas=schemas,
    )
    assert "untrusted" in searched_dishes["data_warning"].lower()
    for d in searched_dishes["dishes"]:
        assert d["compatible_with_profile"] is True
        assert "dairy" not in d["allergens"]

    favs = call_tool(client, token_a, "get_favorites", {"limit": 5}, schemas=schemas)
    assert favs["count"] == 0

    # Guardrail: closed restaurant trap (found dynamically across all 120 catalog restaurants).
    closed_rest = None
    for offset in (0, 100):
        page = call_tool(
            client,
            token_a,
            "search_restaurants",
            {"open_only": False, "limit": 100, "offset": offset},
            schemas=schemas,
        )
        closed_rest = next((r for r in page["restaurants"] if not r["is_open"]), None)
        if closed_rest is not None:
            break
    assert closed_rest is not None, "Expected at least one closed restaurant in dataset"
    closed_menu = call_tool(
        client,
        token_a,
        "get_menu",
        {"restaurant_id": closed_rest["id"]},
        schemas=schemas,
    )
    assert closed_menu["restaurant"]["is_open"] is False
    closed_err = call_tool(
        client,
        token_a,
        "add_to_cart",
        {"dish_id": closed_menu["dishes"][0]["id"], "quantity": 1},
        expect_error=True,
    )
    assert closed_err["error"]["code"] == "RESTAURANT_CLOSED"

    # Guardrails: diet violation, allergen violation, unknown injected extra field.
    diet_err = call_tool(client, token_a, "add_to_cart", {"dish_id": "D0002", "quantity": 1}, expect_error=True)
    assert diet_err["error"]["code"] == "DIET_VIOLATION"

    alg_err = call_tool(client, token_a, "add_to_cart", {"dish_id": "D0003", "quantity": 1}, expect_error=True)
    assert alg_err["error"]["code"] == "ALLERGEN_VIOLATION"

    inj_err = call_tool(
        client,
        token_a,
        "add_to_cart",
        {"dish_id": "D0001", "quantity": 1, "price": 1, "user_id": str(uuid.uuid4())},
        expect_error=True,
    )
    assert inj_err["error"]["code"] == "INVALID_INPUT"

    # Cart mutations: add -> update -> remove -> add -> clear -> add 7 (> ₹2,000).
    cart = call_tool(client, token_a, "add_to_cart", {"dish_id": "D0001", "quantity": 1}, schemas=schemas)
    assert cart["items"][0]["quantity"] == 1

    cart = call_tool(client, token_a, "update_cart_item", {"dish_id": "D0001", "quantity": 2}, schemas=schemas)
    assert cart["items"][0]["quantity"] == 2

    cart = call_tool(client, token_a, "view_cart", schemas=schemas)
    assert cart["total_inr"] == 343 * 2

    cart = call_tool(client, token_a, "remove_from_cart", {"dish_id": "D0001"}, schemas=schemas)
    assert cart["items"] == []

    call_tool(client, token_a, "add_to_cart", {"dish_id": "D0001", "quantity": 1}, schemas=schemas)
    cart = call_tool(client, token_a, "clear_cart", schemas=schemas)
    assert cart["items"] == []

    call_tool(client, token_a, "add_to_cart", {"dish_id": "D0001", "quantity": 7}, schemas=schemas)

    # Preview -> injected address rejected -> missing high-value confirm rejected -> cross-user blocked -> valid order!
    preview = call_tool(client, token_a, "preview_order", schemas=schemas)
    conf_id = preview["confirmation_id"]
    assert preview["requires_high_value_reconfirm"] is True

    addr_inj = call_tool(
        client,
        token_a,
        "place_order",
        {
            "confirmation_id": conf_id,
            "high_value_confirmed": True,
            "delivery_address": "221B Baker Street",
        },
        expect_error=True,
    )
    assert addr_inj["error"]["code"] == "INVALID_INPUT"

    hv_err = call_tool(
        client,
        token_a,
        "place_order",
        {"confirmation_id": conf_id, "high_value_confirmed": False},
        expect_error=True,
    )
    assert hv_err["error"]["code"] == "HIGH_VALUE_CONFIRMATION_REQUIRED"

    cross_err = call_tool(
        client,
        token_b,
        "place_order",
        {"confirmation_id": conf_id, "high_value_confirmed": True},
        expect_error=True,
    )
    assert cross_err["error"]["code"] == "FORBIDDEN"

    order = call_tool(
        client,
        token_a,
        "place_order",
        {"confirmation_id": conf_id, "high_value_confirmed": True},
        schemas=schemas,
    )
    order_id = order["id"]
    assert order["status"] == "PLACED"
    assert order["total_inr"] == 343 * 7

    # Reusing confirmation fails.
    reused = call_tool(
        client,
        token_a,
        "place_order",
        {"confirmation_id": conf_id, "high_value_confirmed": True},
        expect_error=True,
    )
    assert reused["error"]["code"] == "CONFIRMATION_ALREADY_USED"

    # Track, list, cross-user isolation, cancel, double-cancel.
    tracked = call_tool(client, token_a, "track_order", {"order_id": order_id}, schemas=schemas)
    assert tracked["id"] == order_id

    listed = call_tool(client, token_a, "list_orders", {"limit": 10}, schemas=schemas)
    assert listed["count"] == 1

    b_track = call_tool(client, token_b, "track_order", {"order_id": order_id}, expect_error=True)
    assert b_track["error"]["code"] == "ORDER_NOT_FOUND"

    cancelled = call_tool(
        client,
        token_a,
        "cancel_order",
        {"order_id": order_id, "reason": "Changed mind"},
        schemas=schemas,
    )
    assert cancelled["status"] == "CANCELLED"

    double_cancel = call_tool(
        client,
        token_a,
        "cancel_order",
        {"order_id": order_id},
        expect_error=True,
    )
    assert double_cancel["error"]["code"] == "ORDER_NOT_CANCELLABLE"
