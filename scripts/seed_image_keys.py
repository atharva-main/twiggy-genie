#!/usr/bin/env python3
"""Apply migration 007 and pin curated logical `image_key` values in PostgreSQL.

Matches restaurant covers by restaurant NAME theme first (e.g. "Biryani Express" -> biryani,
"Sweet Corner" -> desserts, "Chaat Hub" -> chaat/street snacks, "Dosa Cafe" -> dosa,
"Dragon Hub" -> chinese, "Coastal Point" -> seafood, "Green Cafe" -> healthy,
"Tiffin Express" -> south indian tiffin, "Grill Darbar" -> grilled/tikka,
"Tadka Cafe" -> north indian), falling back to the restaurant's cuisine pool for
generic names (Desi, Masala, Royal, Spice, Urban).

Uses `COVER_PRIORITY_BY_CUISINE` and `EXCLUDED_COVERS` from `scripts/process_images.py`
so newest/cleanest photos go to the highest-rated open spots first and ugly images are skipped.

Usage:
    python scripts/seed_image_keys.py --env-keys DATABASE_URL LOCAL_DATABASE_URL --reseed
    python scripts/seed_image_keys.py --env-keys DATABASE_URL --dry-run
"""

from __future__ import annotations

import argparse
import re
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

from process_images import (  # noqa: E402
    CUISINE_DISPLAY_NAME,
    EXCLUDED_COVERS,
    IMAGE_EXTS,
    RAW_DIR,
    VARIANT_FILE_RE,
    order_cover_stems,
)

MIGRATION_PATH = ROOT / "scripts" / "sql" / "007_add_image_keys.sql"
DISPLAY_TO_SLUG = {v: k for k, v in CUISINE_DISPLAY_NAME.items()}
VARIANT_SUFFIX_RE = re.compile(r"\s*\((Regular|Large|Special|Combo)\)\s*$", re.I)

# (theme_name, keyword_regex, explicit_keys_or_cuisine_slug)
NAME_THEME_RULES: list[tuple[str, re.Pattern[str], str | list[str]]] = [
    ("biryani", re.compile(r"\bbiri?yani\b", re.I), "biryani"),
    ("sweet", re.compile(r"\b(sweet|sweets|mithai|dessert|cake|bakery)\b", re.I), "desserts"),
    (
        "chaat",
        re.compile(r"\b(chaat|chat)\b", re.I),
        [
            "dishes/street-food/samosa-1",
            "dishes/street-food/samosa-2",
            "dishes/street-food/pani-puri-3",
            "dishes/street-food/dabeli-1",
            "dishes/street-food/pani-puri-2",
            "dishes/street-food/vada-pav-5",
            "dishes/street-food/vada-pav-4",
            "dishes/street-food/pav-bhaji-1",
            "dishes/street-food/bhel-puri-2",
        ],
    ),
    (
        "dosa",
        re.compile(r"\bdosa\b", re.I),
        [
            "dishes/south-indian/masala-dosa-3",
            "dishes/south-indian/mysore-masala-dosa-1",
            "dishes/south-indian/masala-dosa-2",
            "dishes/south-indian/mysore-masala-dosa-2",
        ],
    ),
    ("dragon", re.compile(r"\b(dragon|wok|noodle|noodles|chinese)\b", re.I), "chinese"),
    ("coastal", re.compile(r"\b(coastal|malabar|seafood|fish|crab|prawn)\b", re.I), "seafood"),
    ("green", re.compile(r"\b(green|salad|healthy|fit|bowl)\b", re.I), "healthy"),
    (
        "tiffin",
        re.compile(r"\b(tiffin|idli|vada|udupi)\b", re.I),
        [
            "dishes/south-indian/idli-sambar-4",
            "dishes/south-indian/masala-dosa-3",
            "dishes/south-indian/medu-vada-3",
            "dishes/south-indian/idli-sambar-1",
            "dishes/south-indian/lemon-rice-3",
            "dishes/south-indian/medu-vada-1",
            "dishes/south-indian/rava-upma-3",
            "dishes/south-indian/idli-sambar-3",
        ],
    ),
    (
        "grill",
        re.compile(r"\b(grill|grilled|tandoor|tikka|kebab)\b", re.I),
        [
            "dishes/healthy/paneer-tikka-salad-3",
            "dishes/healthy/grilled-chicken-bowl-1",
            "dishes/healthy/paneer-tikka-salad-2",
            "dishes/street-food/chicken-kathi-roll-3",
            "dishes/seafood/fish-fry-3",
            "dishes/south-indian/chettinad-chicken-1",
        ],
    ),
    ("tadka", re.compile(r"\b(tadka|dhaba|punjabi)\b", re.I), "north-indian"),
]


def slugify_dish_name(name: str) -> str:
    stripped = VARIANT_SUFFIX_RE.sub("", name).lower().strip()
    return re.sub(r"^-+|-+$", "", re.sub(r"[^a-z0-9]+", "-", stripped))


def load_dotenv(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        values[k.strip()] = v.strip().strip('"').strip("'")
    return values


def scan_raw_inventory() -> tuple[dict[str, list[str]], dict[str, list[str]], set[str]]:
    """Return (ordered cover keys by cuisine_slug, ordered dish keys by base_slug, all valid keys)."""
    cuisine_stems: dict[str, list[str]] = defaultdict(list)
    dish_keys_raw: dict[str, list[tuple[str, str]]] = defaultdict(list)
    all_keys: set[str] = set()

    for cuisine_dir in sorted(p for p in RAW_DIR.iterdir() if p.is_dir()):
        cuisine_slug = cuisine_dir.name
        if cuisine_slug not in CUISINE_DISPLAY_NAME:
            continue
        for src in sorted(
            p for p in cuisine_dir.iterdir() if p.is_file() and p.suffix.lower() in IMAGE_EXTS
        ):
            m = VARIANT_FILE_RE.match(src.stem)
            base_slug = m.group(1) if m else src.stem
            variant_num = m.group(2) if m else "1"
            logical_stem = f"{base_slug}-{variant_num}"
            logical_key = f"dishes/{cuisine_slug}/{logical_stem}"
            all_keys.add(logical_key)
            cuisine_stems[cuisine_slug].append(logical_stem)
            dish_keys_raw[base_slug].append((logical_stem, logical_key))

    covers_by_cuisine: dict[str, list[str]] = {}
    for cuisine_slug, stems in cuisine_stems.items():
        ordered = order_cover_stems(cuisine_slug, stems)
        covers_by_cuisine[cuisine_slug] = [f"dishes/{cuisine_slug}/{s}" for s in ordered]

    dishes_by_slug: dict[str, list[str]] = {}
    for base_slug, items in dish_keys_raw.items():
        items_sorted = sorted(items)
        clean = [key for stem, key in items_sorted if stem not in EXCLUDED_COVERS]
        dishes_by_slug[base_slug] = clean if clean else [key for _, key in items_sorted]

    return covers_by_cuisine, dishes_by_slug, all_keys


def resolve_restaurant_theme(
    name: str,
    cuisine_name: str,
    covers_by_cuisine: dict[str, list[str]],
    all_keys: set[str],
) -> tuple[str, list[str]]:
    for theme_name, pattern, target in NAME_THEME_RULES:
        if pattern.search(name):
            if isinstance(target, str):
                pool = covers_by_cuisine.get(target, [])
            else:
                pool = [
                    k
                    for k in target
                    if k in all_keys and k.rsplit("/", 1)[-1] not in EXCLUDED_COVERS
                ]
            if pool:
                return f"name:{theme_name}", pool

    cuisine_slug = DISPLAY_TO_SLUG.get(cuisine_name, "")
    return f"cuisine:{cuisine_slug}", covers_by_cuisine.get(cuisine_slug, [])


def seed_database(
    label: str,
    database_url: str,
    covers_by_cuisine: dict[str, list[str]],
    dishes_by_slug: dict[str, list[str]],
    all_keys: set[str],
    reseed: bool,
    dry_run: bool,
) -> None:
    import psycopg

    migration_sql = MIGRATION_PATH.read_text(encoding="utf-8")

    with psycopg.connect(database_url) as conn:
        with conn.cursor() as cur:
            if not dry_run:
                cur.execute(migration_sql)

            cur.execute(
                "SELECT id, name, cuisine, is_open, rating::float8, "
                + ("image_key" if not dry_run else "NULL::text")
                + " FROM restaurants ORDER BY id ASC;"
            )
            restaurants = cur.fetchall()

            cur.execute(
                "SELECT id, restaurant_id, name, "
                + ("image_key" if not dry_run else "NULL::text")
                + " FROM dishes ORDER BY restaurant_id ASC, name ASC, id ASC;"
            )
            dishes = cur.fetchall()

            # Group restaurants by resolved theme (name match first, then cuisine fallback).
            # Sort within each theme by (is_open DESC, rating DESC, id ASC) so top-rated open
            # spots get the newest/strongest photos first.
            by_theme: dict[str, tuple[list[str], list[tuple[str, str, str, bool, float, str | None]]]] = {}
            for row in restaurants:
                rid, rname, cuisine_name, is_open, rating, existing = row
                theme_id, pool = resolve_restaurant_theme(
                    rname, cuisine_name, covers_by_cuisine, all_keys
                )
                if not pool:
                    continue
                if theme_id not in by_theme:
                    by_theme[theme_id] = (pool, [])
                by_theme[theme_id][1].append(row)

            rest_updates: list[tuple[str, str]] = []
            samples: dict[str, tuple[str, str, str]] = {}
            for theme_id in sorted(by_theme.keys()):
                pool, rows = by_theme[theme_id]
                ordered_rows = sorted(rows, key=lambda r: (not r[3], -r[4], r[0]))
                for idx, (rid, rname, _c, _open, _rating, existing) in enumerate(ordered_rows):
                    if not reseed and existing:
                        continue
                    key = pool[idx % len(pool)]
                    rest_updates.append((key, rid))
                    if theme_id not in samples:
                        samples[theme_id] = (rid, rname, key)

            # Assign dishes deterministically per slug, rotating variants evenly.
            slug_counters: dict[str, int] = defaultdict(int)
            dish_updates: list[tuple[str, str]] = []
            missing_dish_slugs: set[str] = set()
            for did, _rid, name, existing in dishes:
                slug = slugify_dish_name(name)
                variants = dishes_by_slug.get(slug)
                if not variants:
                    missing_dish_slugs.add(slug)
                    continue
                if not reseed and existing:
                    continue
                idx = slug_counters[slug]
                slug_counters[slug] += 1
                dish_updates.append((variants[idx % len(variants)], did))

            if dry_run:
                print(
                    f"[{label}] DRY RUN: would update {len(rest_updates)}/{len(restaurants)} restaurants "
                    f"and {len(dish_updates)}/{len(dishes)} dishes."
                )
                for theme_id in sorted(samples.keys()):
                    rid, rname, key = samples[theme_id]
                    print(f"  {theme_id:22s} ({len(by_theme[theme_id][1]):2d}) -> {rid} {rname} -> {key}")
                conn.rollback()
                return

            if rest_updates:
                cur.executemany("UPDATE restaurants SET image_key = %s WHERE id = %s;", rest_updates)
            if dish_updates:
                cur.executemany("UPDATE dishes SET image_key = %s WHERE id = %s;", dish_updates)

            cur.execute("SELECT COUNT(*) FROM restaurants WHERE image_key IS NOT NULL;")
            r_pinned = cur.fetchone()[0]
            cur.execute("SELECT COUNT(*) FROM dishes WHERE image_key IS NOT NULL;")
            d_pinned = cur.fetchone()[0]

        print(
            f"[{label}] Updated {len(rest_updates)} restaurants, {len(dish_updates)} dishes. "
            f"Pinned totals: restaurants={r_pinned}/{len(restaurants)}, dishes={d_pinned}/{len(dishes)}."
        )
        for theme_id in sorted(samples.keys()):
            rid, rname, key = samples[theme_id]
            print(f"  {theme_id:22s} ({len(by_theme[theme_id][1]):2d}) -> {rid} {rname} -> {key}")
        if missing_dish_slugs:
            print(f"  unmatched dish slugs: {sorted(missing_dish_slugs)}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Migrate & seed image_key columns in PostgreSQL.")
    parser.add_argument("--env-keys", nargs="+", help="Env var names to read from .env / environment.")
    parser.add_argument("--database-url", help="Explicit PostgreSQL URL (optional).")
    parser.add_argument("--reseed", action="store_true", help="Overwrite existing image_key values.")
    parser.add_argument("--dry-run", action="store_true", help="Preview assignments without writing.")
    args = parser.parse_args()

    covers_by_cuisine, dishes_by_slug, all_keys = scan_raw_inventory()
    dotenv = load_dotenv(ROOT / ".env")

    targets: list[tuple[str, str]] = []
    if args.database_url:
        targets.append(("database-url", args.database_url))
    elif args.env_keys:
        for key in args.env_keys:
            val = dotenv.get(key)
            if not val:
                import os

                val = os.environ.get(key)
            if not val:
                print(f"[{key}] skipped (not set)", file=sys.stderr)
                continue
            tag = "neon" if "neon.tech" in val else ("local" if "localhost" in val or "127.0.0.1" in val else "db")
            targets.append((f"{key}:{tag}", val))
    else:
        print("Provide --env-keys or --database-url.", file=sys.stderr)
        return 1

    if not targets:
        print("No valid database targets found.", file=sys.stderr)
        return 1

    failed = 0
    for label, url in targets:
        try:
            seed_database(label, url, covers_by_cuisine, dishes_by_slug, all_keys, args.reseed, args.dry_run)
        except Exception as exc:
            failed += 1
            print(f"[{label}] FAILED: {type(exc).__name__}: {exc}", file=sys.stderr)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
