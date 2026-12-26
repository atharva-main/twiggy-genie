"""End-to-end API tests for Genie chat routes (/api/chat*).

Covers conversation CRUD, UUID v4 safety, cross-user isolation, rename, hard delete,
input validation, and cancel idempotency. Live LLM SSE smoke test is opt-in via
`TWIGGY_RUN_LIVE_CHAT=1` so offline/no-key test runs stay fast and deterministic.

Usage:
    $env:TWIGGY_BASE_URL = "http://127.0.0.1:8080"
    pytest tests/api/test_chat.py -v
"""

from __future__ import annotations

import json
import os
import uuid

import httpx
import pytest

BASE_URL = os.environ.get("TWIGGY_BASE_URL", "http://127.0.0.1:8080").rstrip("/")


@pytest.fixture(scope="module")
def client() -> httpx.Client:
    with httpx.Client(base_url=BASE_URL, timeout=60.0) as c:
        yield c


def eval_token(client: httpx.Client, diet: str = "veg", city: str = "Bengaluru") -> str:
    resp = client.post(
        "/api/eval/token",
        json={"diet": diet, "allergens": ["peanut"], "city": city, "budget": 500},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["token"]


def auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_chat_requires_auth(client: httpx.Client) -> None:
    assert client.get("/api/chat").status_code == 401
    assert client.post("/api/chat", json={}).status_code == 401
    fake_id = str(uuid.uuid4())
    assert client.get(f"/api/chat/{fake_id}").status_code == 401
    assert client.delete(f"/api/chat/{fake_id}").status_code == 401


def test_chat_crud_isolation_validation_and_delete(client: httpx.Client) -> None:
    token_a = eval_token(client)
    token_b = eval_token(client)

    # Create conversation (UUID v4 ID, auto title).
    created = client.post("/api/chat", headers=auth_headers(token_a), json={})
    assert created.status_code == 201, created.text
    conv = created.json()
    conv_id = conv["id"]
    assert uuid.UUID(conv_id).version == 4
    assert conv["title"] == "New chat"
    assert conv["title_is_auto"] is True

    # List returns only user A's chat.
    list_a = client.get("/api/chat", headers=auth_headers(token_a))
    assert list_a.status_code == 200
    assert any(c["id"] == conv_id for c in list_a.json()["conversations"])

    list_b = client.get("/api/chat", headers=auth_headers(token_b))
    assert list_b.status_code == 200
    assert all(c["id"] != conv_id for c in list_b.json()["conversations"])

    # Cross-user access, rename, cancel, and delete are blocked with 404.
    assert client.get(f"/api/chat/{conv_id}", headers=auth_headers(token_b)).status_code == 404
    assert (
        client.patch(
            f"/api/chat/{conv_id}",
            headers=auth_headers(token_b),
            json={"title": "Hijacked"},
        ).status_code
        == 404
    )
    assert client.post(f"/api/chat/{conv_id}/cancel", headers=auth_headers(token_b)).status_code == 404
    assert client.delete(f"/api/chat/{conv_id}", headers=auth_headers(token_b)).status_code == 404

    # Validation checks.
    bad_title = client.patch(
        f"/api/chat/{conv_id}",
        headers=auth_headers(token_a),
        json={"title": "   "},
    )
    assert bad_title.status_code == 400
    assert bad_title.json()["error"]["code"] == "INVALID_INPUT"

    bad_msg = client.post(
        f"/api/chat/{conv_id}/messages",
        headers=auth_headers(token_a),
        json={"content": "   "},
    )
    assert bad_msg.status_code == 400
    assert bad_msg.json()["error"]["code"] == "INVALID_INPUT"

    # Manual rename disables auto-title flag.
    renamed = client.patch(
        f"/api/chat/{conv_id}",
        headers=auth_headers(token_a),
        json={"title": "My Dinner Chat"},
    )
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["title"] == "My Dinner Chat"
    assert renamed.json()["title_is_auto"] is False

    # Cancel with no running turn is idempotent.
    cancel = client.post(f"/api/chat/{conv_id}/cancel", headers=auth_headers(token_a))
    assert cancel.status_code == 200
    assert cancel.json()["cancelled"] is False

    # Hard delete removes the conversation.
    deleted = client.delete(f"/api/chat/{conv_id}", headers=auth_headers(token_a))
    assert deleted.status_code == 204
    assert client.get(f"/api/chat/{conv_id}", headers=auth_headers(token_a)).status_code == 404


@pytest.mark.skipif(
    os.environ.get("TWIGGY_RUN_LIVE_CHAT") != "1",
    reason="Set TWIGGY_RUN_LIVE_CHAT=1 to run live LLM SSE smoke test",
)
def test_chat_live_sse_and_auto_title(client: httpx.Client) -> None:
    token = eval_token(client, diet="veg", city="Bengaluru")
    conv_id = client.post("/api/chat", headers=auth_headers(token), json={}).json()["id"]

    seen_events: list[str] = []
    payloads: list[dict] = []
    with client.stream(
        "POST",
        f"/api/chat/{conv_id}/messages",
        headers=auth_headers(token),
        json={"content": "Find open vegetarian South Indian restaurants in Bengaluru under 45 minutes"},
    ) as resp:
        assert resp.status_code == 200
        assert resp.headers["content-type"].startswith("text/event-stream")
        current_event = None
        for line in resp.iter_lines():
            if line.startswith("event:"):
                current_event = line.split(":", 1)[1].strip()
            elif line.startswith("data:") and current_event:
                seen_events.append(current_event)
                payloads.append(json.loads(line.split(":", 1)[1].strip()))
                current_event = None

    assert "meta" in seen_events
    assert "done" in seen_events
    assert "title" in seen_events
    assert any(ev in seen_events for ev in ("tool_call", "delta"))

    # Reload conversation restores history + generated title.
    detail = client.get(f"/api/chat/{conv_id}", headers=auth_headers(token)).json()
    assert detail["title"] != "New chat"
    assert len(detail["messages"]) >= 2
