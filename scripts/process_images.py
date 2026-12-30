#!/usr/bin/env python3
"""Encode raw dish photos into content-hashed dual AVIF + WebP assets.

Reads all images currently present under `assets/dish-images/raw/<cuisine>/<slug>-<n>.<ext>`,
writes:
  - `frontend/public/images/dishes/<cuisine>/<slug>-<n>.<sha8>.{avif,webp}` (640x360, 16:9)
  - `frontend/public/images/cuisines/<cuisine>.<sha8>.{avif,webp}` (220x220, 1:1)
  - `frontend/src/dishImages.ts` (logical image_key -> hashed path + VITE_IMAGE_BASE_URL helper)

Logical DB keys (e.g. `dishes/street-food/vada-pav-5`) stay unhashed so re-encoding
a replaced photo busts browser/CDN caches without needing a DB migration.

Safe to re-run anytime after deleting or replacing files in `assets/dish-images/raw/`.
"""

from __future__ import annotations

import hashlib
import json
import re
import shutil
import sys
from collections import defaultdict
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "assets" / "dish-images" / "raw"
PUBLIC_IMAGES = ROOT / "frontend" / "public" / "images"
OUT_DISHES = PUBLIC_IMAGES / "dishes"
OUT_CUISINES = PUBLIC_IMAGES / "cuisines"
MANIFEST_TS = ROOT / "frontend" / "src" / "dishImages.ts"

CARD_SIZE = (640, 360)       # 16:9 matches compact overlay cards
CUISINE_SIZE = (220, 220)    # 1:1 crisp ~2.4x Retina for 92px circular rail

AVIF_QUALITY = 44
AVIF_CUISINE_QUALITY = 48
AVIF_SPEED = 6
WEBP_QUALITY = 68
WEBP_CUISINE_QUALITY = 72

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}
VARIANT_FILE_RE = re.compile(r"^(.+?)-(\d+)$")

CUISINE_DISPLAY_NAME = {
    "biryani": "Biryani",
    "chinese": "Chinese",
    "desserts": "Desserts",
    "healthy": "Healthy",
    "north-indian": "North Indian",
    "seafood": "Seafood",
    "south-indian": "South Indian",
    "street-food": "Street Food",
}

PREFERRED_CUISINE_HERO = {
    "biryani": "hyderabadi-chicken-biryani-4",
    "chinese": "veg-hakka-noodles-4",
    "desserts": "gulab-jamun-1",
    "healthy": "paneer-tikka-salad-3",
    "north-indian": "north-indian-thali-2",
    "seafood": "prawn-curry-2",
    "south-indian": "masala-dosa-3",
    "street-food": "vada-pav-5",
}

# Visually reviewed exclusions: buffet chafing trays, airplane meals, raw ingredients,
# mismatched subjects, bare-hand closeups, B&W shots, and blurry/washed-out plates.
EXCLUDED_COVERS: frozenset[str] = frozenset(
    {
        # Biryani
        "veg-dum-biryani-1",
        "veg-dum-biryani-2",
        "mutton-biryani-2",
        # Chinese
        "veg-hakka-noodles-3",
        "egg-fried-rice-2",
        "egg-fried-rice-3",
        "veg-manchurian-1",
        # Desserts
        "peanut-chikki-1",
        "peanut-chikki-2",
        "chocolate-brownie-3",
        # Healthy
        "quinoa-salad-2",
        "sprouts-chaat-2",
        "sprouts-chaat-3",
        "grilled-chicken-bowl-2",
        "grilled-chicken-bowl-3",
        "paneer-tikka-salad-1",
        # North Indian
        "aloo-paratha-2",
        "dal-makhani-2",
        "jeera-rice-2",
        "jeera-rice-3",
        "rogan-josh-1",
        "chole-bhature-3",
        # Seafood
        "prawn-curry-1",
        "crab-masala-2",
        "crab-masala-3",
        "fish-fry-2",
        # South Indian
        "masala-dosa-1",
        "medu-vada-2",
        "rava-upma-1",
        # Street Food
        "pani-puri-1",
        "bhel-puri-1",
        "bhel-puri-3",
        "pav-bhaji-2",
        "pav-bhaji-3",
        "dabeli-2",
        "dabeli-3",
    }
)

# Latest added images & strongest hero shots first per cuisine.
COVER_PRIORITY_BY_CUISINE: dict[str, list[str]] = {
    "biryani": [
        # Latest downloaded image first
        "hyderabadi-chicken-biryani-4",
        "paneer-biryani-1",
        "egg-biryani-3",
        "hyderabadi-chicken-biryani-3",
        "hyderabadi-chicken-biryani-1",
        "egg-biryani-2",
        "mutton-biryani-3",
        "veg-dum-biryani-3",
        "mutton-biryani-1",
        "hyderabadi-chicken-biryani-2",
        "egg-biryani-1",
    ],
    "chinese": [
        # Latest downloaded images first
        "veg-hakka-noodles-4",
        "schezwan-fried-rice-4",
        "veg-manchurian-4",
        "veg-hakka-noodles-2",
        "veg-hakka-noodles-1",
        "chilli-paneer-3",
        "kung-pao-chicken-2",
        "schezwan-fried-rice-2",
        "chilli-paneer-2",
        "veg-manchurian-3",
        "schezwan-fried-rice-1",
        "kung-pao-chicken-3",
        "chilli-paneer-1",
        "schezwan-fried-rice-3",
        "kung-pao-chicken-1",
        "egg-fried-rice-1",
        "veg-manchurian-2",
    ],
    "desserts": [
        "gulab-jamun-1",
        "gulab-jamun-3",
        "rasmalai-3",
        "fruit-custard-2",
        "chocolate-brownie-2",
        "peanut-chikki-3",
        "chocolate-brownie-1",
        "gulab-jamun-2",
        "rasmalai-2",
        "rasmalai-1",
        "fruit-custard-1",
    ],
    "healthy": [
        "paneer-tikka-salad-3",
        "grilled-chicken-bowl-1",
        "paneer-tikka-salad-2",
        "sprouts-chaat-1",
        "millet-khichdi-1",
        "quinoa-salad-1",
    ],
    "north-indian": [
        # Latest downloaded images first
        "north-indian-thali-2",
        "palak-paneer-1",
        "chole-bhature-4",
        "north-indian-thali-1",
        # Strongest curated backups
        "kadai-paneer-1",
        "dal-makhani-1",
        "butter-chicken-1",
        "chole-bhature-1",
        "chole-bhature-2",
        "rogan-josh-2",
        "paneer-butter-masala-2",
        "jeera-rice-1",
        "aloo-paratha-1",
        "paneer-butter-masala-3",
        "dal-makhani-3",
    ],
    "seafood": [
        # Latest downloaded image first
        "veg-thali-coastal-4",
        # Strongest curated backups
        "prawn-curry-2",
        "veg-thali-coastal-3",
        "crab-masala-1",
        "fish-fry-3",
        "fish-fry-1",
        "veg-thali-coastal-2",
        "veg-thali-coastal-1",
    ],
    "south-indian": [
        # Latest downloaded images first
        "masala-dosa-3",
        "idli-sambar-4",
        # Strongest curated backups
        "mysore-masala-dosa-1",
        "medu-vada-3",
        "masala-dosa-2",
        "lemon-rice-3",
        "chettinad-chicken-2",
        "mysore-masala-dosa-2",
        "rava-upma-3",
        "idli-sambar-1",
        "chettinad-chicken-1",
        "medu-vada-1",
        "idli-sambar-3",
        "lemon-rice-1",
        "idli-sambar-2",
        "rava-upma-2",
        "lemon-rice-2",
        "chettinad-chicken-3",
    ],
    "street-food": [
        # Latest downloaded images first
        "vada-pav-5",
        "vada-pav-4",
        "samosa-1",
        "samosa-2",
        # Strongest curated backups
        "pani-puri-3",
        "dabeli-1",
        "pav-bhaji-1",
        "chicken-kathi-roll-3",
        "pani-puri-2",
        "vada-pav-1",
        "vada-pav-3",
        "vada-pav-2",
        "chicken-kathi-roll-2",
        "bhel-puri-2",
        "chicken-kathi-roll-1",
    ],
}


def order_cover_stems(cuisine_slug: str, stems: list[str]) -> list[str]:
    """Return non-excluded stems with curated priority stems first."""
    allowed = [s for s in stems if s not in EXCLUDED_COVERS]
    if not allowed:
        allowed = list(stems)
    priority = COVER_PRIORITY_BY_CUISINE.get(cuisine_slug, [])
    rank = {stem: i for i, stem in enumerate(priority)}
    return sorted(allowed, key=lambda s: (rank.get(s, len(priority)), s))


def encode_hashed_pair(
    src: Path,
    dest_dir: Path,
    stem: str,
    size: tuple[int, int],
    avif_q: int,
    webp_q: int,
) -> tuple[str, int, int]:
    """Encode AVIF + WebP, compute 8-char SHA-256 content hash, and save hashed filenames."""
    import io

    dest_dir.mkdir(parents=True, exist_ok=True)
    with Image.open(src) as img:
        img = ImageOps.exif_transpose(img)
        if img.mode != "RGB":
            img = img.convert("RGB")
        fitted = ImageOps.fit(img, size, method=Image.Resampling.LANCZOS, centering=(0.5, 0.5))

        avif_buf = io.BytesIO()
        webp_buf = io.BytesIO()
        fitted.save(avif_buf, format="AVIF", quality=avif_q, speed=AVIF_SPEED)
        fitted.save(webp_buf, format="WEBP", quality=webp_q, method=6)

    avif_bytes = avif_buf.getvalue()
    webp_bytes = webp_buf.getvalue()
    digest = hashlib.sha256(avif_bytes + b"|" + webp_bytes).hexdigest()[:8]

    hashed_stem = f"{stem}.{digest}"
    (dest_dir / f"{hashed_stem}.avif").write_bytes(avif_bytes)
    (dest_dir / f"{hashed_stem}.webp").write_bytes(webp_bytes)
    return hashed_stem, len(avif_bytes), len(webp_bytes)


def main() -> int:
    if not RAW_DIR.exists():
        print(f"Raw directory not found: {RAW_DIR}", file=sys.stderr)
        return 1

    if OUT_DISHES.exists():
        shutil.rmtree(OUT_DISHES)
    if OUT_CUISINES.exists():
        shutil.rmtree(OUT_CUISINES)
    OUT_DISHES.mkdir(parents=True, exist_ok=True)
    OUT_CUISINES.mkdir(parents=True, exist_ok=True)

    image_paths: dict[str, str] = {}
    dish_variants_raw: dict[str, list[tuple[str, str]]] = defaultdict(list)
    cuisine_stems: dict[str, list[str]] = defaultdict(list)
    stem_to_rel_path: dict[tuple[str, str], str] = {}
    cuisine_hero_src: dict[str, Path] = {}

    raw_bytes = 0
    avif_bytes = 0
    webp_bytes = 0
    count = 0

    for cuisine_dir in sorted(p for p in RAW_DIR.iterdir() if p.is_dir()):
        cuisine_slug = cuisine_dir.name
        display_name = CUISINE_DISPLAY_NAME.get(cuisine_slug)
        if not display_name:
            continue

        preferred_hero = PREFERRED_CUISINE_HERO.get(cuisine_slug, "")
        files = sorted(
            p for p in cuisine_dir.iterdir() if p.is_file() and p.suffix.lower() in IMAGE_EXTS
        )

        for src in files:
            m = VARIANT_FILE_RE.match(src.stem)
            base_slug = m.group(1) if m else src.stem
            variant_num = m.group(2) if m else "1"
            logical_stem = f"{base_slug}-{variant_num}"
            logical_key = f"dishes/{cuisine_slug}/{logical_stem}"

            raw_bytes += src.stat().st_size
            hashed_stem, a_b, w_b = encode_hashed_pair(
                src,
                OUT_DISHES / cuisine_slug,
                logical_stem,
                CARD_SIZE,
                AVIF_QUALITY,
                WEBP_QUALITY,
            )
            avif_bytes += a_b
            webp_bytes += w_b
            count += 1

            rel_base = f"/images/dishes/{cuisine_slug}/{hashed_stem}"
            image_paths[logical_key] = rel_base
            dish_variants_raw[base_slug].append((logical_stem, rel_base))
            cuisine_stems[cuisine_slug].append(logical_stem)
            stem_to_rel_path[(cuisine_slug, logical_stem)] = rel_base

            if logical_stem == preferred_hero:
                cuisine_hero_src[cuisine_slug] = src
            elif cuisine_slug not in cuisine_hero_src and base_slug == preferred_hero:
                cuisine_hero_src[cuisine_slug] = src

        if cuisine_slug not in cuisine_hero_src and files:
            ordered = order_cover_stems(cuisine_slug, cuisine_stems[cuisine_slug])
            hero_stem = ordered[0]
            for src in files:
                if src.stem == hero_stem:
                    cuisine_hero_src[cuisine_slug] = src
                    break
            else:
                cuisine_hero_src[cuisine_slug] = files[0]

    cuisine_thumbnails: dict[str, str] = {}
    for cuisine_slug, hero_src in sorted(cuisine_hero_src.items()):
        display_name = CUISINE_DISPLAY_NAME[cuisine_slug]
        hashed_stem, a_b, w_b = encode_hashed_pair(
            hero_src,
            OUT_CUISINES,
            cuisine_slug,
            CUISINE_SIZE,
            AVIF_CUISINE_QUALITY,
            WEBP_CUISINE_QUALITY,
        )
        avif_bytes += a_b
        webp_bytes += w_b
        rel_base = f"/images/cuisines/{hashed_stem}"
        image_paths[f"cuisines/{cuisine_slug}"] = rel_base
        cuisine_thumbnails[display_name] = rel_base

    sorted_cuisine_covers: dict[str, list[str]] = {}
    for cuisine_slug, display_name in sorted(CUISINE_DISPLAY_NAME.items(), key=lambda kv: kv[1]):
        stems = order_cover_stems(cuisine_slug, cuisine_stems.get(cuisine_slug, []))
        sorted_cuisine_covers[display_name] = [
            stem_to_rel_path[(cuisine_slug, s)] for s in stems if (cuisine_slug, s) in stem_to_rel_path
        ]

    sorted_dish_variants: dict[str, list[str]] = {}
    for base_slug, items in sorted(dish_variants_raw.items()):
        clean = [p for stem, p in sorted(items) if stem not in EXCLUDED_COVERS]
        sorted_dish_variants[base_slug] = clean if clean else [p for _, p in sorted(items)]

    ts_content = f"""// Auto-generated by scripts/process_images.py — do not edit by hand.
// Values are content-hashed extension-less base paths resolved by <LazyPicture>
// to `.avif` (primary) + `.webp` (fallback). Set VITE_IMAGE_BASE_URL in production
// to serve from a CDN / Cloudflare R2 bucket without changing DB keys.

const IMAGE_BASE_URL = (import.meta.env.VITE_IMAGE_BASE_URL ?? '').replace(/\\/+$/, '');
const VARIANT_SUFFIX_RE = /\\s*\\((Regular|Large|Special|Combo)\\)\\s*$/i;

function withBase(relPath: string): string {{
  return `${{IMAGE_BASE_URL}}${{relPath}}`;
}}

function slugifyDishName(name: string): string {{
  return name
    .replace(VARIANT_SUFFIX_RE, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}}

/** FNV-1a 32-bit hash used only as fallback when backend omits `image_key`. */
function stableHash(input: string): number {{
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {{
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }}
  return h >>> 0;
}}

export const IMAGE_PATHS: Record<string, string> = {json.dumps(dict(sorted(image_paths.items())), indent=2)};

export const CUISINE_THUMBNAILS: Record<string, string> = {json.dumps(cuisine_thumbnails, indent=2)};

export const CUISINE_COVER_POOL: Record<string, string[]> = {json.dumps(sorted_cuisine_covers, indent=2)};

export const DISH_IMAGE_VARIANTS: Record<string, string[]> = {json.dumps(sorted_dish_variants, indent=2)};

/** Resolves a DB `image_key` (e.g. `dishes/street-food/vada-pav-5`) to a hashed base path. */
export function resolveImageUrl(imageKey: string | null | undefined): string | null {{
  if (!imageKey) return null;
  const rel = IMAGE_PATHS[imageKey];
  return rel ? withBase(rel) : null;
}}

export function getCuisineThumbnail(cuisine: string): string | null {{
  const rel = CUISINE_THUMBNAILS[cuisine];
  return rel ? withBase(rel) : null;
}}

export function getRestaurantCover(restaurantId: string, cuisine: string): string | null {{
  const pool = CUISINE_COVER_POOL[cuisine];
  if (!pool || pool.length === 0) return null;
  return withBase(pool[stableHash(restaurantId) % pool.length]);
}}

export function getDishImage(dishId: string, dishName: string): string | null {{
  const variants = DISH_IMAGE_VARIANTS[slugifyDishName(dishName)];
  if (!variants || variants.length === 0) return null;
  return withBase(variants[stableHash(dishId) % variants.length]);
}}
"""
    MANIFEST_TS.write_text(ts_content, encoding="utf-8")

    raw_mb = raw_bytes / (1024 * 1024)
    avif_mb = avif_bytes / (1024 * 1024)
    webp_mb = webp_bytes / (1024 * 1024)
    print(f"Encoded {count} dish images (640x360) + {len(cuisine_thumbnails)} cuisine thumbs (220x220).")
    print(f"Raw:  {raw_mb:.2f} MB")
    print(f"AVIF: {avif_mb:.2f} MB ({(1 - avif_bytes / max(1, raw_bytes)) * 100:.1f}% smaller than raw)")
    print(f"WebP: {webp_mb:.2f} MB ({(1 - webp_bytes / max(1, raw_bytes)) * 100:.1f}% smaller than raw)")
    print(f"Generated: {MANIFEST_TS}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
