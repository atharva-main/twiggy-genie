#!/usr/bin/env python3
"""Fetch up to N royalty-free photo variants per base dish from Wikimedia Commons.

- Deduplicates all 3,000 menu items in `dataset/twiggy_genie_v1/dishes.json`
  into 46 base dishes (stripping `(Regular)` / `(Large)` / `(Special)` / `(Combo)`).
- Preserves already-verified single images (`<slug>.<ext>` -> `<slug>-1.<ext>`).
- Skips previously deleted files' source titles so rejected images aren't re-downloaded.
- Saves files under `assets/dish-images/raw/<cuisine-slug>/<dish-slug>-<n>.<ext>`.
- Generates `manifest.json` and `review.html` with an `All / New only / Flagged` filter.

Usage:
    python scripts/fetch_dish_images.py --variants 3
    python scripts/fetch_dish_images.py --variants 3 --only veg-dum-biryani
    python scripts/fetch_dish_images.py --replace veg-dum-biryani-1,paneer-biryani-2 --skip-index 3
"""

from __future__ import annotations

import argparse
import html
import json
import re
import sys
import time
from collections import defaultdict
from pathlib import Path
from typing import Any

import requests

ROOT = Path(__file__).resolve().parent.parent
DISHES_PATH = ROOT / "dataset" / "twiggy_genie_v1" / "dishes.json"
RESTAURANTS_PATH = ROOT / "dataset" / "twiggy_genie_v1" / "restaurants.json"
OUT_DIR = ROOT / "assets" / "dish-images" / "raw"

COMMONS_API = "https://commons.wikimedia.org/w/api.php"
WIKIPEDIA_API = "https://en.wikipedia.org/w/api.php"
USER_AGENT = "TwiggyGenieImageFetcher/1.0 (https://github.com/twiggy-genie; educational food delivery demo)"

VARIANT_SUFFIX_RE = re.compile(r"\s*\((Regular|Large|Special|Combo)\)\s*$", re.IGNORECASE)
ALLOWED_MIMES = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
}
BAD_TITLE_WORDS = (
    "logo",
    "map",
    "diagram",
    "chart",
    "stamp",
    "flag",
    "coat of arms",
    "poster",
    "flyer",
    "menu",
    "packet",
    "package",
    "packaging",
    "label",
    "box",
    "sign",
    "shop",
    "storefront",
    "restaurant interior",
    "banner",
    "vector",
    "illustration",
    "drawing",
    "cartoon",
    "sketch",
    "painting",
    "recipe",
    "book",
    "cover",
    "advert",
    "wiki",
    "icon",
    "street view",
    "vendor",
    "chef",
    "cooking",
    "stall",
    "cart",
    "making",
    "preparation",
)
STOPWORDS = {"veg", "vegetable", "indian", "coastal", "dish", "food", "style", "with", "and", "the"}

WIKI_SOURCES: dict[str, tuple[list[str], list[str]]] = {
    "egg-biryani": (["Biryani"], ["Egg_biryani", "Biryani"]),
    "hyderabadi-chicken-biryani": (["Hyderabadi biryani"], ["Hyderabadi_biryani"]),
    "mutton-biryani": (["Biryani"], ["Mutton_biryani"]),
    "paneer-biryani": (["Biryani"], ["Paneer_biryani", "Vegetable_biryani"]),
    "veg-dum-biryani": (["Biryani"], ["Vegetable_biryani"]),
    "chilli-paneer": (["Chilli paneer"], ["Chilli_paneer"]),
    "egg-fried-rice": (["Fried rice"], ["Egg_fried_rice"]),
    "kung-pao-chicken": (["Kung Pao chicken"], ["Kung_Pao_chicken"]),
    "schezwan-fried-rice": (["Fried rice"], ["Schezwan_fried_rice", "Fried_rice"]),
    "veg-hakka-noodles": (["Hakka cuisine", "Chow mein"], ["Hakka_noodles", "Veg_chow_mein"]),
    "veg-manchurian": (["Manchurian (dish)"], ["Manchurian_(dish)", "Gobi_Manchurian"]),
    "chocolate-brownie": (["Chocolate brownie"], ["Chocolate_brownies", "Brownies"]),
    "fruit-custard": (["Fruit salad", "Custard"], ["Fruit_salad", "Custard"]),
    "gulab-jamun": (["Gulab jamun"], ["Gulab_jamun"]),
    "peanut-chikki": (["Chikki"], ["Chikki"]),
    "rasmalai": (["Ras malai"], ["Ras_malai"]),
    "grilled-chicken-bowl": (["Chicken salad"], ["Grilled_chicken", "Chicken_rice_bowls"]),
    "millet-khichdi": (["Khichdi (dish)"], ["Khichdi"]),
    "paneer-tikka-salad": (["Paneer tikka"], ["Paneer_tikka"]),
    "quinoa-salad": (["Quinoa"], ["Quinoa_salads", "Quinoa_dishes"]),
    "sprouts-chaat": (["Chaat"], ["Sprouts_chaat", "Mung_bean_sprouts"]),
    "aloo-paratha": (["Aloo paratha"], ["Aloo_paratha"]),
    "butter-chicken": (["Butter chicken"], ["Butter_chicken"]),
    "chole-bhature": (["Chole bhature"], ["Chole_bhature"]),
    "dal-makhani": (["Dal makhani"], ["Dal_makhani"]),
    "jeera-rice": (["Jeera rice"], ["Jeera_rice"]),
    "kadai-paneer": (["Kadhai paneer", "Paneer"], ["Kadai_paneer", "Karahi_paneer"]),
    "paneer-butter-masala": (["Paneer makhani"], ["Paneer_makhani", "Paneer_butter_masala"]),
    "rogan-josh": (["Rogan josh"], ["Rogan_josh"]),
    "crab-masala": (["Crab curry", "Crab meat"], ["Crab_curry", "Crab_dishes_of_India"]),
    "fish-fry": (["Fish fry"], ["Fish_fry_in_India", "Fish_fry"]),
    "prawn-curry": (["Shrimp curry"], ["Prawn_curry", "Shrimp_curry"]),
    "veg-thali-coastal": (["Thali"], ["South_Indian_thali", "Thali"]),
    "chettinad-chicken": (["Chicken Chettinad"], ["Chicken_Chettinad"]),
    "idli-sambar": (["Idli", "Sambar (dish)"], ["Idli_sambar", "Idli"]),
    "lemon-rice": (["Lemon rice", "Chitranna"], ["Lemon_rice", "Chitranna"]),
    "masala-dosa": (["Masala dosa"], ["Masala_dosa"]),
    "medu-vada": (["Medu vada"], ["Medu_vada"]),
    "mysore-masala-dosa": (["Masala dosa"], ["Mysore_masala_dosa", "Masala_dosa"]),
    "rava-upma": (["Upma"], ["Upma"]),
    "bhel-puri": (["Bhelpuri"], ["Bhelpuri"]),
    "chicken-kathi-roll": (["Kati roll"], ["Kati_roll"]),
    "dabeli": (["Dabeli"], ["Dabeli"]),
    "pani-puri": (["Panipuri"], ["Panipuri"]),
    "pav-bhaji": (["Pav bhaji"], ["Pav_bhaji"]),
    "vada-pav": (["Vada pav"], ["Vada_pav"]),
}

QUERY_OVERRIDES: dict[str, list[str]] = {
    "veg-dum-biryani": ["vegetable biryani", "veg biryani", "veg dum biryani"],
    "hyderabadi-chicken-biryani": ["hyderabadi chicken biryani", "hyderabadi biryani", "chicken biryani"],
    "egg-biryani": ["egg biryani", "anda biryani"],
    "mutton-biryani": ["mutton biryani", "lamb biryani"],
    "paneer-biryani": ["paneer biryani", "cottage cheese biryani"],
    "chilli-paneer": ["chilli paneer", "chili paneer"],
    "egg-fried-rice": ["egg fried rice", "fried rice egg"],
    "kung-pao-chicken": ["kung pao chicken", "gong bao chicken"],
    "schezwan-fried-rice": ["schezwan fried rice", "sichuan fried rice", "spicy fried rice"],
    "veg-hakka-noodles": ["veg hakka noodles", "hakka noodles", "chow mein vegetable"],
    "veg-manchurian": ["veg manchurian", "gobi manchurian", "manchurian"],
    "chocolate-brownie": ["chocolate brownie", "brownie dessert"],
    "fruit-custard": ["fruit custard", "fruit salad custard"],
    "gulab-jamun": ["gulab jamun", "gulab jamun dessert"],
    "peanut-chikki": ["peanut chikki", "chikki", "groundnut chikki"],
    "rasmalai": ["rasmalai", "ras malai"],
    "grilled-chicken-bowl": ["grilled chicken bowl", "grilled chicken salad bowl", "chicken rice bowl"],
    "millet-khichdi": ["millet khichdi", "khichdi", "moong dal khichdi"],
    "paneer-tikka-salad": ["paneer tikka", "paneer salad"],
    "quinoa-salad": ["quinoa salad", "quinoa vegetable salad"],
    "sprouts-chaat": ["sprouts chaat", "sprouted moong salad", "moong sprouts chaat"],
    "aloo-paratha": ["aloo paratha", "stuffed paratha"],
    "butter-chicken": ["butter chicken", "murgh makhani"],
    "chole-bhature": ["chole bhature", "chana bhatura"],
    "dal-makhani": ["dal makhani", "daal makhani"],
    "jeera-rice": ["jeera rice", "cumin rice"],
    "kadai-paneer": ["kadai paneer", "karahi paneer"],
    "paneer-butter-masala": ["paneer butter masala", "paneer makhani"],
    "rogan-josh": ["rogan josh", "mutton rogan josh"],
    "crab-masala": ["crab masala", "crab curry", "masala crab"],
    "fish-fry": ["fish fry indian", "masala fish fry", "fried fish indian"],
    "prawn-curry": ["prawn curry", "shrimp curry indian"],
    "veg-thali-coastal": ["south indian veg thali", "coastal thali", "veg thali banana leaf"],
    "chettinad-chicken": ["chettinad chicken", "chicken chettinad"],
    "idli-sambar": ["idli sambar", "idli chutney sambar"],
    "lemon-rice": ["lemon rice indian", "chitranna", "lemon rice"],
    "masala-dosa": ["masala dosa", "dosa chutney"],
    "medu-vada": ["medu vada", "vada sambar"],
    "mysore-masala-dosa": ["mysore masala dosa", "masala dosa red chutney"],
    "rava-upma": ["rava upma", "upma", "sooji upma"],
    "bhel-puri": ["bhel puri", "bhelpuri"],
    "chicken-kathi-roll": ["chicken kathi roll", "kathi roll", "chicken kati roll"],
    "dabeli": ["dabeli", "kutchi dabeli"],
    "pani-puri": ["pani puri", "panipuri", "golgappa"],
    "pav-bhaji": ["pav bhaji", "pav bhaji butter"],
    "vada-pav": ["vada pav", "wada pav"],
}


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower().strip()).strip("-")


def strip_html(text: str | None) -> str:
    if not text:
        return ""
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", text))).strip()


def load_unique_dishes() -> list[dict[str, Any]]:
    dishes = json.loads(DISHES_PATH.read_text(encoding="utf-8"))
    restaurants = json.loads(RESTAURANTS_PATH.read_text(encoding="utf-8"))
    cuisine_by_restaurant = {r["id"]: r["cuisine"] for r in restaurants}

    grouped: dict[str, dict[str, Any]] = {}
    for dish in dishes:
        base_name = VARIANT_SUFFIX_RE.sub("", dish["name"]).strip()
        slug = slugify(base_name)
        cuisine = cuisine_by_restaurant.get(dish["restaurant_id"], "Other")
        if slug not in grouped:
            grouped[slug] = {
                "dish_name": base_name,
                "slug": slug,
                "cuisine": cuisine,
                "cuisine_slug": slugify(cuisine),
                "count": 0,
                "cuisines_seen": defaultdict(int),
            }
        grouped[slug]["count"] += 1
        grouped[slug]["cuisines_seen"][cuisine] += 1

    items = list(grouped.values())
    for item in items:
        top_cuisine = max(item["cuisines_seen"].items(), key=lambda kv: kv[1])[0]
        item["cuisine"] = top_cuisine
        item["cuisine_slug"] = slugify(top_cuisine)
        del item["cuisines_seen"]

    items.sort(key=lambda x: (x["cuisine"], x["dish_name"]))
    return items


def api_get(
    session: requests.Session,
    params: dict[str, Any],
    endpoint: str = COMMONS_API,
) -> dict[str, Any]:
    last_error = ""
    for attempt in range(5):
        resp = session.get(endpoint, params=params, timeout=20)
        if resp.status_code == 429:
            wait = min(12, int(resp.headers.get("Retry-After", str(2 + attempt * 2)) or "4"))
            time.sleep(wait)
            continue
        resp.raise_for_status()
        data = resp.json()
        err = data.get("error")
        if err:
            code = err.get("code", "")
            last_error = f"{code}: {err.get('info', '')}"
            if code in ("cirrussearch-too-busy-error", "ratelimited", "maxlag", "internal_api_error"):
                time.sleep(min(12, 1.5 * (attempt + 1)))
                continue
            return data
        return data
    raise RuntimeError(f"Wikimedia API busy/throttled: {last_error}")


def score_candidate(page: dict[str, Any], dish_name: str, query: str) -> tuple[float, dict[str, Any]] | None:
    ii_list = page.get("imageinfo") or []
    if not ii_list:
        return None
    ii = ii_list[0]
    mime = ii.get("mime", "")
    if mime not in ALLOWED_MIMES:
        return None

    width = int(ii.get("width") or 0)
    height = int(ii.get("height") or 0)
    if width < 600 or height < 400:
        return None

    aspect = width / max(1, height)
    if aspect < 0.7 or aspect > 2.1:
        return None

    title = page.get("title", "")
    meta = ii.get("extmetadata") or {}
    desc = strip_html((meta.get("ImageDescription") or {}).get("value"))
    haystack = f"{title} {desc}".lower()

    title_lower = title.lower()
    if any(bad in title_lower for bad in BAD_TITLE_WORDS):
        return None

    dish_words = [
        w for w in re.findall(r"[a-z]+", dish_name.lower()) if len(w) >= 3 and w not in STOPWORDS
    ]
    query_words = [
        w for w in re.findall(r"[a-z]+", query.lower()) if len(w) >= 3 and w not in STOPWORDS
    ]

    title_norm = re.sub(r"[^a-z0-9]+", " ", title_lower)
    dish_hits = sum(1 for w in dish_words if w in title_norm)
    query_hits = sum(1 for w in query_words if w in title_norm)
    desc_hits = sum(1 for w in dish_words if w in haystack)

    if dish_hits == 0 and query_hits == 0:
        return None

    score = dish_hits * 18.0 + query_hits * 10.0 + desc_hits * 4.0

    phrase = re.sub(r"[^a-z0-9]+", " ", dish_name.lower()).strip()
    q_phrase = re.sub(r"[^a-z0-9]+", " ", query.lower()).strip()
    if phrase and phrase in title_norm:
        score += 30.0
    elif q_phrase and q_phrase in title_norm:
        score += 20.0

    if 1.15 <= aspect <= 1.6:
        score += 12.0
    elif 0.9 <= aspect < 1.15 or 1.6 < aspect <= 1.85:
        score += 6.0

    if mime == "image/jpeg":
        score += 5.0
    if width >= 1000:
        score += 4.0
    if "blurry" in haystack:
        score -= 8.0

    return (score, {"page": page, "ii": ii, "desc": desc})


def search_category_candidates(
    session: requests.Session,
    dish_name: str,
    categories: list[str],
) -> list[tuple[float, str, dict[str, Any]]]:
    seen_titles: set[str] = set()
    ranked: list[tuple[float, str, dict[str, Any]]] = []
    for c_idx, category in enumerate(categories):
        params = {
            "action": "query",
            "format": "json",
            "generator": "categorymembers",
            "gcmtitle": f"Category:{category}",
            "gcmnamespace": 6,
            "gcmtype": "file",
            "gcmlimit": 40,
            "prop": "imageinfo",
            "iiprop": "url|size|mime|extmetadata",
            "iiurlwidth": 1200,
        }
        data = api_get(session, params, COMMONS_API)
        pages = (data.get("query") or {}).get("pages") or {}
        query_label = category.replace("_", " ")
        for page in pages.values():
            title = page.get("title", "")
            if title in seen_titles:
                continue
            scored = score_candidate(page, dish_name, query_label)
            if scored is None:
                continue
            score, payload = scored
            score += 6.0 - c_idx * 4.0
            seen_titles.add(title)
            ranked.append((score, f"Category:{category}", payload))
        time.sleep(0.2)
    ranked.sort(key=lambda item: item[0], reverse=True)
    return ranked


def fetch_wikipedia_lead_candidates(
    session: requests.Session,
    dish_name: str,
    wiki_titles: list[str],
) -> list[tuple[float, str, dict[str, Any]]]:
    if not wiki_titles:
        return []
    params = {
        "action": "query",
        "format": "json",
        "titles": "|".join(wiki_titles),
        "redirects": 1,
        "prop": "pageimages",
        "piprop": "name",
    }
    data = api_get(session, params, WIKIPEDIA_API)
    pages = (data.get("query") or {}).get("pages") or {}
    file_titles = [f"File:{p['pageimage']}" for p in pages.values() if p.get("pageimage")]
    if not file_titles:
        return []

    info_data = api_get(
        session,
        {
            "action": "query",
            "format": "json",
            "titles": "|".join(file_titles),
            "prop": "imageinfo",
            "iiprop": "url|size|mime|extmetadata",
            "iiurlwidth": 1200,
        },
        COMMONS_API,
    )
    info_pages = (info_data.get("query") or {}).get("pages") or {}
    ranked: list[tuple[float, str, dict[str, Any]]] = []
    for page in info_pages.values():
        ii_list = page.get("imageinfo") or []
        if not ii_list:
            continue
        ii = ii_list[0]
        if ii.get("mime") not in ALLOWED_MIMES:
            continue
        if int(ii.get("width") or 0) < 500 or int(ii.get("height") or 0) < 350:
            continue
        meta = ii.get("extmetadata") or {}
        desc = strip_html((meta.get("ImageDescription") or {}).get("value"))
        ranked.append((45.0, f"Wikipedia:{dish_name}", {"page": page, "ii": ii, "desc": desc}))
    return ranked


def search_candidates(
    session: requests.Session,
    dish_name: str,
    slug: str,
    needed_count: int,
) -> list[tuple[float, str, dict[str, Any]]]:
    seen_titles: set[str] = set()
    ranked: list[tuple[float, str, dict[str, Any]]] = []
    wiki_titles, categories = WIKI_SOURCES.get(slug, ([], []))

    if categories:
        try:
            for score, query_label, payload in search_category_candidates(session, dish_name, categories):
                title = payload["page"].get("title", "")
                if title not in seen_titles:
                    seen_titles.add(title)
                    ranked.append((score, query_label, payload))
        except Exception:
            pass

    if wiki_titles and len(ranked) < needed_count + 2:
        try:
            for score, query_label, payload in fetch_wikipedia_lead_candidates(session, dish_name, wiki_titles):
                title = payload["page"].get("title", "")
                if title not in seen_titles:
                    seen_titles.add(title)
                    ranked.append((score, query_label, payload))
        except Exception:
            pass

    if len(ranked) < needed_count + 2:
        queries = QUERY_OVERRIDES.get(slug) or [dish_name]
        for q_idx, query in enumerate(queries):
            try:
                data = api_get(
                    session,
                    {
                        "action": "query",
                        "format": "json",
                        "generator": "search",
                        "gsrnamespace": 6,
                        "gsrlimit": 20,
                        "gsrsearch": query,
                        "prop": "imageinfo",
                        "iiprop": "url|size|mime|extmetadata",
                        "iiurlwidth": 1200,
                    },
                    COMMONS_API,
                )
            except Exception:
                break
            pages = (data.get("query") or {}).get("pages") or {}
            for page in pages.values():
                title = page.get("title", "")
                if title in seen_titles:
                    continue
                scored = score_candidate(page, dish_name, query)
                if scored is None:
                    continue
                score, payload = scored
                score -= q_idx * 4.0
                seen_titles.add(title)
                ranked.append((score, query, payload))
            time.sleep(0.35)
            if len(ranked) >= needed_count + 5:
                break

    ranked.sort(key=lambda item: item[0], reverse=True)
    return ranked


def download_image(session: requests.Session, url: str, target_path: Path) -> int:
    for attempt in range(3):
        resp = session.get(url, timeout=30)
        if resp.status_code == 429:
            wait = min(10, int(resp.headers.get("Retry-After", "3") or "3"))
            time.sleep(wait)
            continue
        resp.raise_for_status()
        target_path.write_bytes(resp.content)
        return len(resp.content)
    raise RuntimeError(f"Download failed after retries: {url}")


def find_variant_file(cuisine_dir: Path, slug: str, variant: int) -> Path | None:
    for ext in ALLOWED_MIMES.values():
        candidate = cuisine_dir / f"{slug}-{variant}{ext}"
        if candidate.exists():
            return candidate
    return None


def find_legacy_file(cuisine_dir: Path, slug: str) -> Path | None:
    for ext in ALLOWED_MIMES.values():
        candidate = cuisine_dir / f"{slug}{ext}"
        if candidate.exists():
            return candidate
    return None


def load_existing_manifest(manifest_path: Path) -> tuple[dict[str, dict[str, Any]], set[str]]:
    """Returns `(entries_by_variant_key, excluded_deleted_titles)`."""
    by_key: dict[str, dict[str, Any]] = {}
    excluded_titles: set[str] = set()
    if not manifest_path.exists():
        return by_key, excluded_titles
    try:
        raw_items = json.loads(manifest_path.read_text(encoding="utf-8"))
    except Exception:
        return by_key, excluded_titles

    for item in raw_items:
        slug = item["slug"]
        variant = int(item.get("variant") or 1)
        rel_file = item.get("file") or ""
        vkey = item.get("variant_key") or f"{slug}-{variant}"
        file_exists = bool(rel_file and (OUT_DIR / rel_file).exists())

        if item.get("status") == "ok" and rel_file and not file_exists:
            # User deleted this image manually — remember its title so we don't re-fetch it!
            if item.get("title"):
                excluded_titles.add(item["title"])
            continue

        item["variant"] = variant
        item["variant_key"] = vkey
        by_key[vkey] = item
    return by_key, excluded_titles


def migrate_legacy_filenames(
    dishes: list[dict[str, Any]],
    by_key: dict[str, dict[str, Any]],
) -> None:
    """Safely renames round-1 `<slug>.<ext>` -> `<slug>-1.<ext>` preserving verified status."""
    for dish in dishes:
        slug = dish["slug"]
        cuisine_slug = dish["cuisine_slug"]
        cuisine_dir = OUT_DIR / cuisine_slug
        legacy = find_legacy_file(cuisine_dir, slug)
        if not legacy:
            continue
        target = cuisine_dir / f"{slug}-1{legacy.suffix}"
        if not target.exists():
            legacy.rename(target)
        vkey = f"{slug}-1"
        if vkey in by_key:
            by_key[vkey]["file"] = f"{cuisine_slug}/{target.name}"
            by_key[vkey]["is_new"] = False
            by_key[vkey]["verified_round1"] = True


def build_entry(
    dish: dict[str, Any],
    variant: int,
    ext: str,
    width: int,
    height: int,
    size_bytes: int,
    score: float,
    query_used: str,
    payload: dict[str, Any],
    is_new: bool,
) -> dict[str, Any]:
    page = payload["page"]
    ii = payload["ii"]
    meta = ii.get("extmetadata") or {}
    slug = dish["slug"]
    cuisine_slug = dish["cuisine_slug"]
    return {
        "variant_key": f"{slug}-{variant}",
        "variant": variant,
        "slug": slug,
        "dish_name": dish["dish_name"],
        "cuisine": dish["cuisine"],
        "cuisine_slug": cuisine_slug,
        "dish_count": dish["count"],
        "status": "ok",
        "is_new": is_new,
        "file": f"{cuisine_slug}/{slug}-{variant}{ext}",
        "width": width,
        "height": height,
        "size_kb": round(size_bytes / 1024, 1),
        "title": page.get("title", ""),
        "source_page": ii.get("descriptionurl", ""),
        "license": strip_html((meta.get("LicenseShortName") or {}).get("value")) or "CC / Wikimedia",
        "artist": strip_html((meta.get("Artist") or {}).get("value")),
        "query_used": query_used,
        "score": round(score, 1),
    }


def write_review_html(entries: list[dict[str, Any]]) -> None:
    grouped: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for entry in entries:
        if entry.get("status") == "ok":
            grouped[entry["cuisine"]].append(entry)

    sections_html: list[str] = []
    for cuisine in sorted(grouped.keys()):
        cards: list[str] = []
        items = sorted(grouped[cuisine], key=lambda x: (x["dish_name"], int(x.get("variant", 1))))
        for item in items:
            rel_file = html.escape(item.get("file") or "")
            vkey = html.escape(item["variant_key"])
            dish_name = html.escape(item["dish_name"])
            variant = int(item.get("variant", 1))
            is_new = bool(item.get("is_new"))
            badge = (
                '<span class="badge new">NEW</span>'
                if is_new
                else '<span class="badge verified">Verified</span>'
            )
            meta_line = (
                f'{item.get("width", "?")}×{item.get("height", "?")} px · '
                f'{item.get("size_kb", 0):.0f} KB · Variant {variant}'
            )
            src = html.escape(item.get("source_page") or "")
            lic = html.escape(item.get("license") or "Unknown")
            source_link = (
                f'<a href="{src}" target="_blank" rel="noreferrer">{lic} ↗</a>'
                if src
                else f"<span>{lic}</span>"
            )
            cards.append(
                f"""
        <article class="card" data-key="{vkey}" data-new="{1 if is_new else 0}">
          <div class="thumb">
            <img src="{rel_file}" alt="{dish_name} variant {variant}" loading="lazy" />
            {badge}
          </div>
          <div class="body">
            <div class="title-row">
              <h3>{dish_name}</h3>
              <code>{vkey}</code>
            </div>
            <p class="meta">{meta_line}</p>
            <div class="footer">
              <span class="license">{source_link}</span>
              <div class="actions">
                <button type="button" class="btn-ok" data-action="ok">Keep</button>
                <button type="button" class="btn-bad" data-action="bad">Replace</button>
              </div>
            </div>
          </div>
        </article>"""
            )

        sections_html.append(
            f"""
      <section class="group" data-group="{html.escape(cuisine)}">
        <h2>{html.escape(cuisine)} <span>({len(items)} images)</span></h2>
        <div class="grid">{''.join(cards)}</div>
      </section>"""
        )

    ok_entries = [e for e in entries if e.get("status") == "ok"]
    total = len(ok_entries)
    new_total = sum(1 for e in ok_entries if e.get("is_new"))
    dish_total = len({e["slug"] for e in ok_entries})

    page = f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Twiggy Genie — Dish Variants Review ({total} images / {dish_total} dishes)</title>
  <style>
    :root {{ --plum: #2A1236; --royal: #5E2A84; --gold: #D2B45B; --cream: #F6F0E2; --surface: #FFFDF8; }}
    * {{ box-sizing: border-box; }}
    body {{ margin: 0; font-family: "Segoe UI", system-ui, sans-serif; background: var(--cream); color: var(--plum); }}
    header {{ position: sticky; top: 0; z-index: 10; background: var(--plum); color: var(--cream); padding: 14px 24px; border-bottom: 1px solid rgba(210,180,91,0.4); display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }}
    header h1 {{ margin: 0; font-size: 18px; }}
    header .stats {{ font-size: 13px; opacity: 0.85; margin-top: 2px; }}
    .toolbar {{ display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }}
    .toolbar button {{ background: rgba(255,255,255,0.14); color: var(--cream); border: 1px solid rgba(255,255,255,0.2); border-radius: 8px; padding: 7px 12px; font-weight: 600; cursor: pointer; font-size: 12px; }}
    .toolbar button.active {{ background: var(--gold); color: var(--plum); border-color: var(--gold); }}
    .toolbar button.primary {{ background: var(--gold); color: var(--plum); border-color: var(--gold); font-weight: 700; }}
    main {{ max-width: 1320px; margin: 0 auto; padding: 24px 20px 60px; }}
    .group {{ margin-bottom: 32px; }}
    .group h2 {{ font-size: 18px; margin: 0 0 12px; }}
    .group h2 span {{ font-size: 14px; font-weight: 500; opacity: 0.6; }}
    .grid {{ display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px; }}
    .card {{ background: var(--surface); border: 2px solid rgba(42,18,54,0.12); border-radius: 14px; overflow: hidden; display: flex; flex-direction: column; }}
    .card[data-state="ok"] {{ border-color: #15803d; }}
    .card[data-state="bad"] {{ border-color: #be123c; background: #fff5f6; }}
    .thumb {{ position: relative; aspect-ratio: 4 / 3; background: #EBE2CC; overflow: hidden; }}
    .thumb img {{ width: 100%; height: 100%; object-fit: cover; display: block; }}
    .badge {{ position: absolute; top: 8px; left: 8px; font-size: 10px; font-weight: 700; letter-spacing: 0.04em; padding: 3px 7px; border-radius: 999px; }}
    .badge.new {{ background: var(--gold); color: var(--plum); }}
    .badge.verified {{ background: rgba(21,128,61,0.9); color: #fff; }}
    .body {{ padding: 11px 12px; display: flex; flex-direction: column; gap: 6px; flex: 1; }}
    .title-row {{ display: flex; flex-direction: column; gap: 2px; }}
    .title-row h3 {{ margin: 0; font-size: 14px; line-height: 1.3; }}
    .title-row code {{ font-size: 11px; color: var(--royal); }}
    .meta {{ margin: 0; font-size: 11.5px; color: rgba(42,18,54,0.68); }}
    .footer {{ margin-top: auto; padding-top: 8px; border-top: 1px solid rgba(42,18,54,0.08); display: flex; align-items: center; justify-content: space-between; gap: 8px; }}
    .license a, .license span {{ font-size: 11px; color: var(--royal); text-decoration: none; }}
    .license a:hover {{ text-decoration: underline; }}
    .actions {{ display: flex; gap: 5px; }}
    .actions button {{ font-size: 11px; font-weight: 600; padding: 5px 8px; border-radius: 6px; border: 1px solid rgba(42,18,54,0.2); background: var(--surface); color: var(--plum); cursor: pointer; }}
    .card[data-state="ok"] .btn-ok {{ background: #15803d; border-color: #15803d; color: #fff; }}
    .card[data-state="bad"] .btn-bad {{ background: #be123c; border-color: #be123c; color: #fff; }}
    #cmdBox {{ display: none; width: 100%; margin-top: 4px; padding: 10px; border-radius: 8px; background: rgba(255,255,255,0.12); color: var(--cream); font-family: ui-monospace, monospace; font-size: 12px; word-break: break-all; }}
  </style>
</head>
<body>
  <header>
    <div>
      <h1>Twiggy Genie — Dish Image Variants Review</h1>
      <div class="stats" id="stats">{total} images across {dish_total} dishes · {new_total} new to verify</div>
    </div>
    <div class="toolbar">
      <button type="button" data-filter="new" class="active">New only ({new_total})</button>
      <button type="button" data-filter="all">All ({total})</button>
      <button type="button" data-filter="bad">Flagged</button>
      <button type="button" id="copyCmd" class="primary">Copy replace command</button>
      <button type="button" id="clearFlags">Reset marks</button>
    </div>
    <div id="cmdBox"></div>
  </header>
  <main>{''.join(sections_html)}</main>
  <script>
    const KEY = "twiggy_dish_variants_review_v2";
    const state = JSON.parse(localStorage.getItem(KEY) || "{{}}");
    let activeFilter = {json.dumps("new" if new_total > 0 else "all")};

    function render() {{
      let ok = 0, bad = 0;
      document.querySelectorAll(".card").forEach((card) => {{
        const val = state[card.dataset.key] || "";
        if (val) card.dataset.state = val; else card.removeAttribute("data-state");
        if (val === "ok") ok++;
        if (val === "bad") bad++;
        const show =
          activeFilter === "all" ||
          (activeFilter === "new" && card.dataset.new === "1") ||
          (activeFilter === "bad" && val === "bad");
        card.style.display = show ? "" : "none";
      }});
      document.querySelectorAll(".group").forEach((grp) => {{
        const anyVisible = Array.from(grp.querySelectorAll(".card")).some((c) => c.style.display !== "none");
        grp.style.display = anyVisible ? "" : "none";
      }});
      document.querySelectorAll("button[data-filter]").forEach((btn) => {{
        btn.classList.toggle("active", btn.dataset.filter === activeFilter);
      }});
      document.getElementById("stats").textContent =
        `{total} images / {dish_total} dishes · {new_total} new · Marked keep: ${{ok}} · Flagged: ${{bad}}`;
    }}

    document.addEventListener("click", (e) => {{
      const filterBtn = e.target.closest("button[data-filter]");
      if (filterBtn) {{ activeFilter = filterBtn.dataset.filter; render(); return; }}
      const btn = e.target.closest("button[data-action]");
      if (!btn) return;
      const key = btn.closest(".card").dataset.key;
      state[key] = state[key] === btn.dataset.action ? "" : btn.dataset.action;
      if (!state[key]) delete state[key];
      localStorage.setItem(KEY, JSON.stringify(state));
      render();
    }});

    document.getElementById("copyCmd").addEventListener("click", async () => {{
      const bad = Object.entries(state).filter(([, v]) => v === "bad").map(([k]) => k);
      const box = document.getElementById("cmdBox");
      if (!bad.length) {{
        box.style.display = "block";
        box.textContent = "No images flagged to replace.";
        return;
      }}
      const cmd = `python scripts/fetch_dish_images.py --replace ${{bad.join(",")}}`;
      box.style.display = "block";
      box.textContent = cmd;
      try {{ await navigator.clipboard.writeText(cmd); }} catch {{}}
    }});

    document.getElementById("clearFlags").addEventListener("click", () => {{
      for (const k of Object.keys(state)) delete state[k];
      localStorage.removeItem(KEY);
      document.getElementById("cmdBox").style.display = "none";
      render();
    }});

    render();
  </script>
</body>
</html>
"""
    (OUT_DIR / "review.html").write_text(page, encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description="Download up to N distinct dish photo variants.")
    parser.add_argument("--variants", type=int, default=3, help="Target variants per base dish (default: 3).")
    parser.add_argument("--only", help="Comma-separated dish or cuisine slugs to fetch.")
    parser.add_argument(
        "--replace",
        help="Comma-separated variant keys (e.g. veg-dum-biryani-1,paneer-biryani-2) to replace with a fresh photo.",
    )
    parser.add_argument(
        "--skip-index",
        type=int,
        default=0,
        help="Optional extra offset into ranked candidates when replacing.",
    )
    args = parser.parse_args()

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    dishes = load_unique_dishes()
    manifest_path = OUT_DIR / "manifest.json"

    by_key, excluded_titles = load_existing_manifest(manifest_path)
    migrate_legacy_filenames(dishes, by_key)

    only_set = (
        {part.strip().lower() for part in args.only.split(",") if part.strip()}
        if args.only
        else None
    )
    replace_set = (
        {part.strip().lower() for part in args.replace.split(",") if part.strip()}
        if args.replace
        else set()
    )

    session = requests.Session()
    session.headers.update({"User-Agent": USER_AGENT})

    downloaded = 0
    kept = 0
    missing = 0
    target_variants = max(1, min(5, args.variants))

    for dish in dishes:
        slug = dish["slug"]
        cuisine_slug = dish["cuisine_slug"]
        cuisine_dir = OUT_DIR / cuisine_slug
        cuisine_dir.mkdir(parents=True, exist_ok=True)

        # Determine which slots (1..target_variants) we need for this dish.
        replace_slots = {
            v for v in range(1, target_variants + 1) if f"{slug}-{v}" in replace_set
        }
        in_only = only_set is None or slug in only_set or cuisine_slug in only_set

        slots_to_fetch: list[int] = []
        used_titles: set[str] = set(excluded_titles)

        for v in range(1, target_variants + 1):
            vkey = f"{slug}-{v}"
            existing_file = find_variant_file(cuisine_dir, slug, v)
            existing_entry = by_key.get(vkey)

            if v in replace_slots:
                if existing_entry and existing_entry.get("title"):
                    used_titles.add(existing_entry["title"])
                slots_to_fetch.append(v)
                continue

            if existing_file and existing_entry:
                kept += 1
                if existing_entry.get("title"):
                    used_titles.add(existing_entry["title"])
                continue

            if in_only and not replace_set:
                slots_to_fetch.append(v)

        if not slots_to_fetch:
            continue

        try:
            candidates = search_candidates(session, dish["dish_name"], slug, len(slots_to_fetch) + len(used_titles))
        except Exception as exc:
            print(f"[ERR ] {cuisine_slug}/{slug}: search failed: {exc}")
            missing += len(slots_to_fetch)
            continue

        fresh = [c for c in candidates if c[2]["page"].get("title", "") not in used_titles]
        if args.skip_index > 0:
            fresh = fresh[args.skip_index :]

        for slot_idx, v in enumerate(slots_to_fetch):
            if slot_idx >= len(fresh):
                missing += 1
                print(f"[MISS] {cuisine_slug}/{slug}-{v} (no more distinct candidates)")
                continue

            score, query_used, payload = fresh[slot_idx]
            ii = payload["ii"]
            page = payload["page"]
            ext = ALLOWED_MIMES[ii["mime"]]
            download_url = ii.get("thumburl") or ii.get("url")
            width = int(ii.get("thumbwidth") or ii.get("width") or 0)
            height = int(ii.get("thumbheight") or ii.get("height") or 0)

            old_file = find_variant_file(cuisine_dir, slug, v)
            if old_file and old_file.suffix != ext:
                old_file.unlink(missing_ok=True)
            target_path = cuisine_dir / f"{slug}-{v}{ext}"

            try:
                size_bytes = download_image(session, download_url, target_path)
            except Exception as exc:
                missing += 1
                print(f"[ERR ] {cuisine_slug}/{slug}-{v}: {exc}")
                continue

            vkey = f"{slug}-{v}"
            by_key[vkey] = build_entry(
                dish=dish,
                variant=v,
                ext=ext,
                width=width,
                height=height,
                size_bytes=size_bytes,
                score=score,
                query_used=query_used,
                payload=payload,
                is_new=True,
            )
            used_titles.add(page.get("title", ""))
            downloaded += 1
            print(
                f"[OK  ] {cuisine_slug}/{slug}-{v}{ext} "
                f"({width}x{height}, {by_key[vkey]['size_kb']} KB) <- {page.get('title')}"
            )
            time.sleep(0.3)

    final_entries = sorted(
        by_key.values(),
        key=lambda x: (x["cuisine"], x["dish_name"], int(x.get("variant", 1))),
    )
    manifest_path.write_text(json.dumps(final_entries, indent=2, ensure_ascii=False), encoding="utf-8")
    write_review_html(final_entries)

    print(
        f"\nDone. Kept={kept}, Downloaded={downloaded}, Missing={missing}, "
        f"Total files={len(final_entries)}"
    )
    print(f"Manifest: {manifest_path}")
    print(f"Review gallery: {OUT_DIR / 'review.html'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
