"""Async Python load test runner (no external tools like k6 required).

Measures throughput (RPS), p50/p95/p99 latency, error rate, and scrapes
Prometheus resource/pool gauges from /metrics after the run.

Usage:
    python tests/load/load_test.py --base-url http://127.0.0.1:8080 --concurrency 25 --duration 15
"""

from __future__ import annotations

import argparse
import asyncio
import math
import time
from collections import Counter

import httpx


def percentile(values: list[float], p: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = max(0, min(len(ordered) - 1, math.ceil((p / 100.0) * len(ordered)) - 1))
    return ordered[idx]


async def worker(
    client: httpx.AsyncClient,
    headers: dict[str, str],
    deadline: float,
    latencies_ms: dict[str, list[float]],
    statuses: Counter[str],
) -> None:
    endpoints = [
        ("GET /health", "/health", False),
        ("GET /api/restaurants", "/api/restaurants?city=Bengaluru&open_only=true&limit=20", True),
        ("GET /api/restaurants/R001/menu", "/api/restaurants/R001/menu?safe_only=true", True),
        ("GET /api/profile", "/api/profile", True),
    ]
    i = 0
    while time.perf_counter() < deadline:
        label, path, use_auth = endpoints[i % len(endpoints)]
        i += 1
        start = time.perf_counter()
        try:
            resp = await client.get(path, headers=headers if use_auth else None)
            elapsed_ms = (time.perf_counter() - start) * 1000.0
            latencies_ms[label].append(elapsed_ms)
            statuses[f"{label}:{resp.status_code}"] += 1
        except Exception as exc:  # noqa: BLE001
            elapsed_ms = (time.perf_counter() - start) * 1000.0
            latencies_ms[label].append(elapsed_ms)
            statuses[f"{label}:ERR:{type(exc).__name__}"] += 1


async def run_load(base_url: str, concurrency: int, duration_secs: int) -> None:
    limits = httpx.Limits(max_connections=concurrency * 2, max_keepalive_connections=concurrency * 2)
    async with httpx.AsyncClient(base_url=base_url, timeout=10.0, limits=limits) as client:
        tok_resp = await client.post(
            "/api/eval/token",
            json={"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500},
        )
        tok_resp.raise_for_status()
        headers = {"Authorization": f"Bearer {tok_resp.json()['token']}"}

        # Warm-up pass
        for path in ("/health", "/api/restaurants?city=Bengaluru&open_only=true", "/api/restaurants/R001/menu?safe_only=true"):
            await client.get(path, headers=headers)

        latencies_ms: dict[str, list[float]] = {
            "GET /health": [],
            "GET /api/restaurants": [],
            "GET /api/restaurants/R001/menu": [],
            "GET /api/profile": [],
        }
        statuses: Counter[str] = Counter()

        started = time.perf_counter()
        deadline = started + duration_secs
        await asyncio.gather(
            *(worker(client, headers, deadline, latencies_ms, statuses) for _ in range(concurrency))
        )
        elapsed_total = time.perf_counter() - started

        metrics_text = (await client.get("/metrics")).text

    all_latencies = [v for vals in latencies_ms.values() for v in vals]
    total_reqs = len(all_latencies)
    error_reqs = sum(
        count
        for key, count in statuses.items()
        if not key.endswith(":200")
    )

    print(f"=== Load Test Baseline ({concurrency} concurrent, {duration_secs}s) ===")
    print(f"Total requests : {total_reqs}")
    print(f"Throughput     : {total_reqs / elapsed_total:.1f} req/s")
    print(f"Errors         : {error_reqs} ({(error_reqs / max(total_reqs, 1)) * 100:.2f}%)")
    print(
        f"Overall latency: p50={percentile(all_latencies, 50):.2f} ms | "
        f"p95={percentile(all_latencies, 95):.2f} ms | "
        f"p99={percentile(all_latencies, 99):.2f} ms"
    )
    print("\nPer-endpoint latency:")
    for label, vals in latencies_ms.items():
        print(
            f"  {label:<32} n={len(vals):<6} "
            f"p50={percentile(vals, 50):6.2f} ms  "
            f"p95={percentile(vals, 95):6.2f} ms  "
            f"p99={percentile(vals, 99):6.2f} ms"
        )

    print("\nServer-side histogram snapshot (/metrics):")
    print_histogram_quantiles(metrics_text, "twiggy_http_request_duration_seconds_bucket")
    print_histogram_quantiles(metrics_text, "twiggy_db_query_duration_seconds_bucket")

    print("\nResource & pool gauges (/metrics snapshot):")
    for line in metrics_text.splitlines():
        if line.startswith((
            "twiggy_db_pool_connections_",
            "twiggy_process_cpu_usage_percent ",
            "twiggy_process_memory_rss_bytes ",
            "twiggy_http_requests_active ",
        )):
            print(f"  {line}")


def print_histogram_quantiles(metrics_text: str, metric_name: str) -> None:
    buckets: dict[tuple[tuple[str, str], ...], list[tuple[float, float]]] = {}
    prefix = f"{metric_name}{{"
    for line in metrics_text.splitlines():
        if not line.startswith(prefix):
            continue
        labels_part, val_str = line[len(prefix):].split("} ", 1)
        le = float("inf")
        group_labels = []
        for pair in labels_part.split(","):
            k, v = pair.split("=", 1)
            v = v.strip('"')
            if k == "le":
                le = float(v)
            else:
                group_labels.append((k, v))
        buckets.setdefault(tuple(sorted(group_labels)), []).append((le, float(val_str)))

    for labels, pairs in sorted(buckets.items()):
        pairs.sort(key=lambda x: x[0])
        total = pairs[-1][1] if pairs else 0.0
        if total <= 0:
            continue
        label_str = ",".join(f"{k}={v}" for k, v in labels)
        qs = [bucket_quantile(pairs, total, q) * 1000.0 for q in (0.5, 0.95, 0.99)]
        print(
            f"  {metric_name}({label_str}) n={int(total)} "
            f"p50<={qs[0]:.2f}ms p95<={qs[1]:.2f}ms p99<={qs[2]:.2f}ms"
        )


def bucket_quantile(pairs: list[tuple[float, float]], total: float, q: float) -> float:
    target = total * q
    for le, count in pairs:
        if count >= target:
            return le
    return pairs[-1][0]


def main() -> None:
    parser = argparse.ArgumentParser(description="Run async baseline load test against Twiggy API.")
    parser.add_argument("--base-url", default="http://127.0.0.1:8080")
    parser.add_argument("--concurrency", type=int, default=20)
    parser.add_argument("--duration", type=int, default=10)
    args = parser.parse_args()
    asyncio.run(run_load(args.base_url.rstrip("/"), args.concurrency, args.duration))


if __name__ == "__main__":
    main()
