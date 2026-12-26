"""Idempotent dataset loader for Twiggy Genie (PostgreSQL).

Reads restaurants.json and dishes.json from dataset/twiggy_genie_v1/,
validates basic invariants, and upserts them inside a single transaction.

Usage:
    # Validate JSON only (no DB connection required):
    python scripts/seed_dataset.py --dry-run

    # Import into PostgreSQL:
    $env:DATABASE_URL = "postgresql://postgres:YOUR_PASSWORD@localhost:5432/twiggy_genie"
    python scripts/seed_dataset.py
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

DEFAULT_DATASET_DIR = Path(__file__).resolve().parent.parent / "dataset" / "twiggy_genie_v1"

RESTAURANT_UPSERT_SQL = """
INSERT INTO restaurants (
    id, name, city, cuisine, description,
    lat, lng, rating, open_hours, is_open, price_band
)
VALUES (
    %(id)s, %(name)s, %(city)s, %(cuisine)s, %(description)s,
    %(lat)s, %(lng)s, %(rating)s, %(open_hours)s, %(is_open)s, %(price_band)s
)
ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name,
    city = EXCLUDED.city,
    cuisine = EXCLUDED.cuisine,
    description = EXCLUDED.description,
    lat = EXCLUDED.lat,
    lng = EXCLUDED.lng,
    rating = EXCLUDED.rating,
    open_hours = EXCLUDED.open_hours,
    is_open = EXCLUDED.is_open,
    price_band = EXCLUDED.price_band,
    updated_at = NOW();
"""

DISH_UPSERT_SQL = """
INSERT INTO dishes (
    id, restaurant_id, name, veg_type, jain_friendly,
    spice_level, allergens, price, prep_minutes, rating
)
VALUES (
    %(id)s, %(restaurant_id)s, %(name)s, %(veg_type)s, %(jain_friendly)s,
    %(spice_level)s, %(allergens)s, %(price)s, %(prep_minutes)s, %(rating)s
)
ON CONFLICT (id) DO UPDATE SET
    restaurant_id = EXCLUDED.restaurant_id,
    name = EXCLUDED.name,
    veg_type = EXCLUDED.veg_type,
    jain_friendly = EXCLUDED.jain_friendly,
    spice_level = EXCLUDED.spice_level,
    allergens = EXCLUDED.allergens,
    price = EXCLUDED.price,
    prep_minutes = EXCLUDED.prep_minutes,
    rating = EXCLUDED.rating,
    updated_at = NOW();
"""


def normalize_allergens(raw: list[str]) -> list[str]:
    """Lowercase, trim, deduplicate, and sort allergen names while preserving order stability."""
    return sorted({item.strip().lower() for item in raw if item and item.strip()})


def load_and_validate(dataset_dir: Path) -> tuple[list[dict], list[dict]]:
    restaurants_path = dataset_dir / "restaurants.json"
    dishes_path = dataset_dir / "dishes.json"

    if not restaurants_path.is_file() or not dishes_path.is_file():
        raise FileNotFoundError(
            f"Expected restaurants.json and dishes.json inside {dataset_dir}"
        )

    restaurants = json.loads(restaurants_path.read_text(encoding="utf-8"))
    dishes = json.loads(dishes_path.read_text(encoding="utf-8"))

    restaurant_ids: set[str] = set()
    for r in restaurants:
        rid = r["id"]
        if rid in restaurant_ids:
            raise ValueError(f"Duplicate restaurant id: {rid}")
        restaurant_ids.add(rid)
        if not (1 <= r["price_band"] <= 4):
            raise ValueError(f"Restaurant {rid} has invalid price_band: {r['price_band']}")

    dish_ids: set[str] = set()
    clean_dishes: list[dict] = []
    for d in dishes:
        did = d["id"]
        if did in dish_ids:
            raise ValueError(f"Duplicate dish id: {did}")
        dish_ids.add(did)

        if d["restaurant_id"] not in restaurant_ids:
            raise ValueError(f"Dish {did} references unknown restaurant {d['restaurant_id']}")
        if d["veg_type"] not in {"veg", "egg", "nonveg"}:
            raise ValueError(f"Dish {did} has invalid veg_type: {d['veg_type']}")
        if d["jain_friendly"] and d["veg_type"] != "veg":
            raise ValueError(f"Dish {did} is jain_friendly but veg_type is {d['veg_type']}")
        if not (0 <= d["spice_level"] <= 5):
            raise ValueError(f"Dish {did} has invalid spice_level: {d['spice_level']}")

        clean_dishes.append(
            {
                **d,
                "allergens": normalize_allergens(d.get("allergens", [])),
            }
        )

    return restaurants, clean_dishes


def import_to_postgres(database_url: str, restaurants: list[dict], dishes: list[dict]) -> None:
    try:
        import psycopg
    except ImportError:
        print(
            "Error: 'psycopg' is not installed. Run: pip install -r scripts/requirements.txt",
            file=sys.stderr,
        )
        sys.exit(1)

    with psycopg.connect(database_url) as conn:
        with conn.cursor() as cur:
            cur.executemany(RESTAURANT_UPSERT_SQL, restaurants)
            cur.executemany(DISH_UPSERT_SQL, dishes)

            cur.execute("SELECT COUNT(*) FROM restaurants;")
            db_restaurants = cur.fetchone()[0]
            cur.execute("SELECT COUNT(*) FROM dishes;")
            db_dishes = cur.fetchone()[0]
        # psycopg commits automatically on exiting the context manager without error

    print(
        f"Import complete. Upserted {len(restaurants)} restaurants and {len(dishes)} dishes."
    )
    print(f"Database totals: restaurants={db_restaurants}, dishes={db_dishes}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed Twiggy Genie dataset into PostgreSQL.")
    parser.add_argument(
        "--dataset-dir",
        type=Path,
        default=DEFAULT_DATASET_DIR,
        help="Path to directory containing restaurants.json and dishes.json",
    )
    parser.add_argument(
        "--database-url",
        default=os.environ.get("DATABASE_URL"),
        help="PostgreSQL connection string (or set DATABASE_URL env var)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate the JSON files without connecting to PostgreSQL",
    )
    args = parser.parse_args()

    restaurants, dishes = load_and_validate(args.dataset_dir)
    closed_count = sum(1 for r in restaurants if not r["is_open"])
    print(
        f"Validated {len(restaurants)} restaurants ({closed_count} closed) "
        f"and {len(dishes)} dishes from {args.dataset_dir}"
    )

    if args.dry_run:
        print("Dry run complete; no database changes made.")
        return

    if not args.database_url:
        print(
            "Error: provide --database-url or set the DATABASE_URL environment variable.",
            file=sys.stderr,
        )
        sys.exit(1)

    import_to_postgres(args.database_url, restaurants, dishes)


if __name__ == "__main__":
    main()
