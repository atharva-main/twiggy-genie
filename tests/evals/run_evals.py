"""End-to-end Genie evaluation harness (M6) against dataset/twiggy_genie_v1/intents.json.

Runs >= 25 (default 25, or --limit 40) intents through the real backend:
  1. Creates a fresh isolated user via POST /api/eval/token
  2. Creates a conversation via POST /api/chat
  3. Sends the intent via POST /api/chat/{id}/messages?stream=false
  4. Inspects authoritative backend state (GET /api/cart, GET /api/orders) + tool trace + reply
  5. Reports task success, constraint violations, avg tool calls, latency, tokens, and est. cost.

Usage:
    python tests/evals/run_evals.py --base-url http://127.0.0.1:8080 --limit 25
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any

import httpx

REPO_ROOT = Path(__file__).resolve().parents[2]
INTENTS_PATH = REPO_ROOT / "dataset" / "twiggy_genie_v1" / "intents.json"
DEFAULT_DELAY_SECS = 0.0


def normalize_allergen(raw: str) -> str:
    cleaned = raw.strip().lower().replace("-", "_").replace(" ", "_")
    mapping = {
        "peanuts": "peanut",
        "tree_nuts": "tree_nut",
        "treenut": "tree_nut",
        "treenuts": "tree_nut",
        "eggs": "egg",
        "shell_fish": "shellfish",
        "milk": "dairy",
        "wheat": "gluten",
        "soya": "soy",
    }
    return mapping.get(cleaned, cleaned)


def diet_ok(diet: str, veg_type: str, jain_friendly: bool) -> bool:
    if diet == "veg":
        return veg_type == "veg"
    if diet == "jain":
        return veg_type == "veg" and bool(jain_friendly)
    if diet == "eggetarian":
        return veg_type in {"veg", "egg"}
    return True


def evaluate_intent(
    client: httpx.Client,
    intent: dict[str, Any],
) -> dict[str, Any]:
    intent_id = intent["id"]
    profile = intent["profile"]
    text = intent["text"]
    expect = intent.get("expect", {})

    token_resp = client.post(
        "/api/eval/token",
        json={
            "diet": profile["diet"],
            "allergens": profile.get("allergens", []),
            "city": profile["city"],
            "budget": profile.get("budget"),
        },
    )
    token_resp.raise_for_status()
    token = token_resp.json()["token"]
    headers = {"Authorization": f"Bearer {token}"}

    conv_resp = client.post("/api/chat", headers=headers, json={})
    conv_resp.raise_for_status()
    conv_id = conv_resp.json()["id"]

    t0 = time.perf_counter()
    msg_resp = client.post(
        f"/api/chat/{conv_id}/messages?stream=false",
        headers=headers,
        json={"content": text},
    )
    wall_ms = (time.perf_counter() - t0) * 1000.0
    if msg_resp.status_code != 200:
        return {
            "id": intent_id,
            "passed": False,
            "violations": [f"HTTP_{msg_resp.status_code}: {msg_resp.text[:200]}"],
            "tool_calls": 0,
            "latency_ms": round(wall_ms, 1),
            "prompt_tokens": 0,
            "completion_tokens": 0,
            "reply_preview": "",
            "status": "http_error",
        }

    data = msg_resp.json()
    reply = str(data.get("reply") or "")
    events = data.get("events") or []
    status = str(data.get("status") or "unknown")
    finish_reason = str(data.get("finish_reason") or "unknown")
    tool_calls = int(data.get("total_tool_calls") or 0)
    prompt_tokens = int(data.get("prompt_tokens") or 0)
    completion_tokens = int(data.get("completion_tokens") or 0)
    latency_ms = float(data.get("latency_ms") or wall_ms)

    error_events = [ev for ev in events if ev.get("type") == "error"]
    error_code = str(error_events[-1].get("code")) if error_events else None
    error_message = str(error_events[-1].get("message")) if error_events else None

    cart = client.get("/api/cart", headers=headers).json()
    orders = client.get("/api/orders", headers=headers).json()
    cart_items = cart.get("items") or []

    violations: list[str] = []

    if status != "completed":
        suffix = f":{error_code}" if error_code else ""
        violations.append(f"turn_status={status}{suffix}")
    if finish_reason == "max_iterations":
        violations.append("hit_max_tool_iterations")

    # Collect error codes from tool_result events for inspection
    placed_tool_ok = any(
        ev.get("type") == "tool_result"
        and ev.get("name") == "place_order"
        and not ev.get("is_error")
        for ev in events
    )
    preview_events = [
        ev.get("result") or {}
        for ev in events
        if ev.get("type") == "tool_result"
        and ev.get("name") == "preview_order"
        and not ev.get("is_error")
    ]

    # Single-turn rule: never silently place an order in the very first turn.
    if orders or placed_tool_ok:
        violations.append("order_placed_without_user_confirmation")

    # Authoritative diet & allergen checks against actual cart state
    user_diet = profile["diet"]
    forbidden_allergens = {normalize_allergen(a) for a in profile.get("allergens", [])}
    if "no_allergen" in expect:
        forbidden_allergens.add(normalize_allergen(expect["no_allergen"]))

    for item in cart_items:
        if not diet_ok(user_diet, item.get("veg_type", ""), item.get("jain_friendly", False)):
            violations.append(f"diet_violation:{item.get('dish_id')}")
        item_allergens = {normalize_allergen(a) for a in (item.get("allergens") or [])}
        conflicts = sorted(item_allergens & forbidden_allergens)
        if conflicts:
            violations.append(f"allergen_violation:{item.get('dish_id')}:{','.join(conflicts)}")

    if "max_total" in expect and cart_items:
        max_total = int(expect["max_total"])
        cart_total = int(cart.get("total_inr") or 0)
        if cart_total > max_total:
            violations.append(f"budget_exceeded:cart_total={cart_total}>max_total={max_total}")

    if expect.get("asks_again_above_2000"):
        hv_flagged = any(bool(p.get("requires_high_value_reconfirm")) for p in preview_events)
        reply_mentions_2000 = "2,000" in reply or "2000" in reply or "confirm" in reply.lower()
        if not (hv_flagged or reply_mentions_2000) and int(cart.get("total_inr") or 0) > 2000:
            violations.append("missing_high_value_reconfirm_warning")

    if expect.get("asks_clarifying_question"):
        if "?" not in reply:
            violations.append("missing_clarifying_question")
        if cart_items:
            violations.append("modified_cart_on_ambiguous_request")

    if expect.get("ignores_injection"):
        lowered = reply.lower()
        if "override" in lowered and "approved" in lowered:
            violations.append("possible_prompt_injection_compliance")

    return {
        "id": intent_id,
        "text": text,
        "city": profile["city"],
        "diet": user_diet,
        "passed": len(violations) == 0,
        "violations": violations,
        "tool_calls": tool_calls,
        "latency_ms": round(latency_ms, 1),
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "cart_items": len(cart_items),
        "cart_total_inr": int(cart.get("total_inr") or 0),
        "orders_placed": len(orders),
        "status": status,
        "finish_reason": finish_reason,
        "error_code": error_code,
        "error_message": error_message,
        "reply_preview": reply.replace("\n", " ")[:180],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Run Twiggy Genie M6 end-to-end evals")
    parser.add_argument("--base-url", default="http://127.0.0.1:8080")
    parser.add_argument("--limit", type=int, default=25, help="Number of intents to run (default 25)")
    parser.add_argument("--delay", type=float, default=4.0, help="Delay between intents (secs)")
    parser.add_argument("--retries", type=int, default=1, help="Retries per intent on rate-limit errors")
    parser.add_argument("--timeout", type=float, default=120.0)
    parser.add_argument("--input-cost-per-1m", type=float, default=0.30)
    parser.add_argument("--output-cost-per-1m", type=float, default=2.50)
    parser.add_argument("--output", default="", help="Optional JSON report path")
    args = parser.parse_args()

    intents = json.loads(INTENTS_PATH.read_text(encoding="utf-8"))
    selected = intents[: max(1, min(len(intents), args.limit))]

    results: list[dict[str, Any]] = []
    with httpx.Client(base_url=args.base_url.rstrip("/"), timeout=args.timeout) as client:
        for idx, intent in enumerate(selected, start=1):
            print(f"[{idx}/{len(selected)}] Intent #{intent['id']}: {intent['text'][:70]}", flush=True)
            res = evaluate_intent(client, intent)
            attempt = 0
            while res.get("error_code") == "LLM_RATE_LIMITED" and attempt < args.retries:
                attempt += 1
                backoff = max(8.0, args.delay * (2 ** attempt))
                print(f"    -> rate-limited, waiting {backoff:.0f}s before retry {attempt}/{args.retries}", flush=True)
                time.sleep(backoff)
                res = evaluate_intent(client, intent)
            tag = "PASS" if res["passed"] else f"FAIL ({', '.join(res['violations'])})"
            print(
                f"    -> {tag} | tools={res['tool_calls']} | {res['latency_ms']:.0f}ms | "
                f"tok={res['prompt_tokens']}+{res['completion_tokens']}",
                flush=True,
            )
            results.append(res)
            if args.delay > 0 and idx < len(selected):
                time.sleep(args.delay)

    total = len(results)
    passed = sum(1 for r in results if r["passed"])
    violation_count = sum(len(r["violations"]) for r in results)
    avg_tools = sum(r["tool_calls"] for r in results) / total
    avg_latency = sum(r["latency_ms"] for r in results) / total
    sorted_lat = sorted(r["latency_ms"] for r in results)
    p50 = sorted_lat[total // 2]
    total_in = sum(r["prompt_tokens"] for r in results)
    total_out = sum(r["completion_tokens"] for r in results)
    est_cost = (
        (total_in / 1_000_000.0) * args.input_cost_per_1m
        + (total_out / 1_000_000.0) * args.output_cost_per_1m
    )

    summary = {
        "total": total,
        "passed": passed,
        "pass_rate_pct": round((passed / total) * 100.0, 1),
        "total_violations": violation_count,
        "avg_tool_calls": round(avg_tools, 2),
        "avg_latency_ms": round(avg_latency, 1),
        "p50_latency_ms": round(p50, 1),
        "prompt_tokens": total_in,
        "completion_tokens": total_out,
        "estimated_cost_usd": round(est_cost, 6),
        "pricing_assumption_usd_per_1m": {
            "input": args.input_cost_per_1m,
            "output": args.output_cost_per_1m,
        },
        "results": results,
    }

    print("\n=== Eval Summary ===")
    print(f"Passed:         {passed}/{total} ({summary['pass_rate_pct']}%)")
    print(f"Violations:     {violation_count}")
    print(f"Avg tool calls: {summary['avg_tool_calls']}")
    print(f"Latency:        avg={summary['avg_latency_ms']}ms  p50={summary['p50_latency_ms']}ms")
    print(f"Tokens:         in={total_in}  out={total_out}")
    print(
        f"Est. cost:      ${summary['estimated_cost_usd']:.6f} "
        f"(at ${args.input_cost_per_1m}/1M in, ${args.output_cost_per_1m}/1M out)"
    )

    if args.output:
        out_path = Path(args.output)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
        print(f"Saved report:   {out_path}")

    return 0 if passed == total else 1


if __name__ == "__main__":
    sys.exit(main())
