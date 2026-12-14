#!/usr/bin/env python3
"""Local Windows/Desktop helper to sync Nguyễn Công PC & HACOM prices into data/latest.json.

This script NEVER attempts to bypass Cloudflare/CAPTCHA/bot verification challenges.
- When run directly on a Vietnamese residential connection without a challenge wall, it fetches
  search pages via standard `requests` + `BeautifulSoup` and applies the exact same strict spec
  and `<= 20%` price-spread filters as `scripts/update_pc_data.py`.
- If a shop returns HTTP 403/429/503 or a Cloudflare challenge page, it stops immediately for that
  shop (`CloudflareBlockedError`) and lets the user view pages in their own browser
  (`--open-browser`), save search/product HTML pages locally and import them (`--import-html-dir`),
  or import structured offers from JSON (`--import-file`).
"""

from __future__ import annotations

import argparse
import copy
import json
import subprocess
import sys
import unicodedata
import urllib.parse
import webbrowser
from datetime import datetime
from pathlib import Path
from typing import Any

import requests
from bs4 import BeautifulSoup

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT_DIR = SCRIPT_DIR.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts.update_pc_data import (  # noqa: E402
    DATA_DIR,
    DEFAULT_HEADERS,
    HISTORY_DIR,
    LATEST_PATH,
    VN_TZ,
    WATCHLIST_PATH,
    is_premium_variant,
    is_unavailable_text,
    match_candidates_for_item,
    normalize_url,
    parse_vnd_price,
    select_consistent_shop_offers,
)

CF_SHOPS: dict[str, dict[str, str]] = {
    "nguyencongpc": {
        "id": "nguyencongpc",
        "name": "Nguyễn Công PC",
        "base_url": "https://nguyencongpc.vn",
        "search_template": "https://nguyencongpc.vn/tim?q={query}",
    },
    "hacom": {
        "id": "hacom",
        "name": "HACOM",
        "base_url": "https://hacom.vn",
        "search_template": "https://hacom.vn/tim?q={query}",
    },
}

CF_BLOCK_MARKERS = (
    "just a moment...",
    "cf-turnstile",
    "/cdn-cgi/challenge-platform",
    "attention required! | cloudflare",
    "checking your browser",
    "enable javascript and cookies to continue",
    "cf-error-details",
    "__cf_chl_",
)


class CloudflareBlockedError(RuntimeError):
    """Raised when a retailer returns a Cloudflare challenge or access block."""


def is_cloudflare_blocked(status_code: int, html_text: str) -> bool:
    if status_code in (403, 429, 503):
        return True
    low = (html_text or "").lower()
    return any(marker in low for marker in CF_BLOCK_MARKERS)


def build_search_url(shop_key: str, query: str) -> str:
    meta = CF_SHOPS[shop_key]
    return meta["search_template"].format(query=urllib.parse.quote_plus(query))


def _extract_jsonld_candidates(
    soup: BeautifulSoup,
    shop_name: str,
    base_url: str,
) -> list[dict[str, Any]]:
    candidates: list[dict[str, Any]] = []
    for script in soup.select('script[type="application/ld+json"]'):
        raw = (script.string or "").strip()
        if not raw:
            continue
        try:
            payload = json.loads(raw)
        except json.JSONDecodeError:
            continue
        nodes = payload if isinstance(payload, list) else [payload]
        for node in nodes:
            if not isinstance(node, dict):
                continue
            node_type = str(node.get("@type") or "").lower()
            if node_type == "itemlist":
                for elem in node.get("itemListElement") or []:
                    if not isinstance(elem, dict):
                        continue
                    item_obj = elem.get("item") if isinstance(elem.get("item"), dict) else elem
                    if isinstance(item_obj, dict):
                        nodes.append(item_obj)
                continue
            if node_type != "product":
                continue
            title = str(node.get("name") or "").strip()
            offers = node.get("offers")
            offer_list = offers if isinstance(offers, list) else ([offers] if isinstance(offers, dict) else [])
            for offer in offer_list:
                if not isinstance(offer, dict):
                    continue
                availability = str(offer.get("availability") or "").lower()
                if "outofstock" in availability or "discontinued" in availability:
                    continue
                price = parse_vnd_price(offer.get("price") or offer.get("lowPrice"))
                href = str(offer.get("url") or node.get("url") or base_url)
                if title and price > 0:
                    candidates.append(
                        {
                            "shop": shop_name,
                            "product_name": title,
                            "price": price,
                            "url": normalize_url(base_url, href),
                        }
                    )
    return candidates


def parse_retailer_search_html(
    html_text: str,
    shop_name: str,
    base_url: str,
) -> list[dict[str, Any]]:
    soup = BeautifulSoup(html_text, "lxml")
    candidates: list[dict[str, Any]] = []
    seen: set[tuple[str, int]] = set()

    card_selectors = (
        ".p-item, .product-item, .item-product, .product-box, "
        ".pro-loop, .product-list .item, article.product"
    )
    for card in soup.select(card_selectors):
        card_text = card.get_text(" ", strip=True)
        if not card_text or is_unavailable_text(card_text):
            continue
        if card.select_one(".out-of-stock, .hethang, .p-empty"):
            continue

        link = (
            card.select_one(
                "a.p-name, a.product-name, a.p-title, h3 a, h2 a, .p-name a, .product-name a"
            )
            or card.select_one("a.p-img, a[href]")
        )
        if not link:
            continue
        href = str(link.get("href") or "").strip()
        if not href or href.startswith("#") or href.lower().startswith("javascript:"):
            continue

        title_el = card.select_one(
            "a.p-name, .p-name, a.product-name, .product-name, .p-title, h3, h2"
        )
        title = ""
        if title_el:
            title = title_el.get_text(" ", strip=True)
        if not title:
            title = str(link.get("title") or link.get_text(" ", strip=True) or "").strip()
        if not title:
            img = card.select_one("img[alt]")
            if img:
                title = str(img.get("alt") or "").strip()
        if not title:
            continue

        price = 0
        price_els = card.select(
            ".p-price, .product-price, .price-new, .price-current, .price-sell, "
            ".item-price, [data-price], meta[itemprop='price']"
        )
        for price_el in price_els:
            classes = " ".join(price_el.get("class") or []).lower()
            if any(skip in classes for skip in ("old", "market", "del", "compare")):
                continue
            raw_attr = price_el.get("data-price") or price_el.get("content")
            if raw_attr:
                price = parse_vnd_price(str(raw_attr))
            if price <= 0:
                price_txt = price_el.get_text(" ", strip=True)
                if is_unavailable_text(price_txt):
                    price = 0
                    break
                price = parse_vnd_price(price_txt)
            if price > 0:
                break

        if price <= 0:
            continue

        dedup = (unicodedata.normalize("NFC", title).lower(), price)
        if dedup in seen:
            continue
        seen.add(dedup)
        candidates.append(
            {
                "shop": shop_name,
                "product_name": title,
                "price": price,
                "url": normalize_url(base_url, href),
            }
        )

    for jsonld_cand in _extract_jsonld_candidates(soup, shop_name, base_url):
        dedup = (unicodedata.normalize("NFC", jsonld_cand["product_name"]).lower(), jsonld_cand["price"])
        if dedup not in seen:
            seen.add(dedup)
            candidates.append(jsonld_cand)

    return candidates


def fetch_cf_shop_query(
    shop_key: str,
    query: str,
    session: requests.Session | None = None,
) -> list[dict[str, Any]]:
    meta = CF_SHOPS[shop_key]
    url = build_search_url(shop_key, query)
    client = session or requests.Session()
    resp = client.get(url, headers=DEFAULT_HEADERS, timeout=15)
    if is_cloudflare_blocked(resp.status_code, resp.text):
        raise CloudflareBlockedError(
            f"{meta['name']} trả về HTTP {resp.status_code} hoặc trang kiểm tra Cloudflare tại {url}"
        )
    resp.raise_for_status()
    return parse_retailer_search_html(resp.text, meta["name"], meta["base_url"])


def scrape_cf_shop_watchlist(
    shop_key: str,
    watchlist: list[dict[str, Any]],
) -> tuple[dict[str, list[dict[str, Any]]], bool, str | None]:
    meta = CF_SHOPS[shop_key]
    session = requests.Session()
    session.headers.update(DEFAULT_HEADERS)
    query_cache: dict[str, list[dict[str, Any]]] = {}
    unique_queries = list(dict.fromkeys(item["query"] for item in watchlist))

    for q in unique_queries:
        try:
            query_cache[q] = fetch_cf_shop_query(shop_key, q, session=session)
        except CloudflareBlockedError as exc:
            return {}, False, str(exc)
        except Exception as exc:
            return {}, False, str(exc)

    matched: dict[str, list[dict[str, Any]]] = {
        item["id"]: match_candidates_for_item(query_cache.get(item["query"], []), item)
        for item in watchlist
    }
    return matched, True, None


def detect_shop_key_from_html(html_text: str, filename: str) -> str | None:
    low_name = filename.lower()
    low_html = html_text.lower()
    if "nguyencongpc" in low_name or "nguyencongpc.vn" in low_html:
        return "nguyencongpc"
    if "hacom" in low_name or "hacom.vn" in low_html:
        return "hacom"
    return None


def import_candidates_from_html_dir(
    html_dir: Path,
    watchlist: list[dict[str, Any]],
    allowed_shop_keys: list[str],
) -> tuple[dict[str, dict[str, list[dict[str, Any]]]], dict[str, tuple[bool, str | None]]]:
    if not html_dir.is_dir():
        raise FileNotFoundError(f"HTML directory not found: {html_dir}")

    raw_by_shop_name: dict[str, list[dict[str, Any]]] = {}
    files = sorted(
        list(html_dir.glob("*.html")) + list(html_dir.glob("*.htm"))
    )
    for path in files:
        content = path.read_text(encoding="utf-8", errors="ignore")
        shop_key = detect_shop_key_from_html(content, path.name)
        if not shop_key or shop_key not in allowed_shop_keys:
            continue
        meta = CF_SHOPS[shop_key]
        parsed = parse_retailer_search_html(content, meta["name"], meta["base_url"])
        raw_by_shop_name.setdefault(meta["name"], []).extend(parsed)

    matched_by_shop: dict[str, dict[str, list[dict[str, Any]]]] = {}
    status_updates: dict[str, tuple[bool, str | None]] = {}
    for shop_key in allowed_shop_keys:
        shop_name = CF_SHOPS[shop_key]["name"]
        raw = raw_by_shop_name.get(shop_name, [])
        if not raw:
            status_updates[shop_name] = (
                False,
                f"Không tìm thấy sản phẩm hợp lệ trong thư mục {html_dir}",
            )
            continue
        per_item: dict[str, list[dict[str, Any]]] = {}
        for item in watchlist:
            cands = match_candidates_for_item(raw, item)
            if cands:
                per_item[item["id"]] = cands
        matched_by_shop[shop_name] = per_item
        status_updates[shop_name] = (True, None)

    return matched_by_shop, status_updates


def import_candidates_from_json_file(
    json_path: Path,
    watchlist: list[dict[str, Any]],
    allowed_shop_keys: list[str],
) -> tuple[dict[str, dict[str, list[dict[str, Any]]]], dict[str, tuple[bool, str | None]]]:
    if not json_path.is_file():
        raise FileNotFoundError(f"JSON import file not found: {json_path}")

    payload = json.loads(json_path.read_text(encoding="utf-8"))
    allowed_names = {CF_SHOPS[k]["name"] for k in allowed_shop_keys}
    watchlist_by_id = {item["id"]: item for item in watchlist}

    raw_by_shop: dict[str, list[dict[str, Any]]] = {name: [] for name in allowed_names}
    targeted_by_shop_item: dict[str, dict[str, list[dict[str, Any]]]] = {
        name: {} for name in allowed_names
    }

    def ingest_record(shop_name: str, rec: dict[str, Any]) -> None:
        if shop_name not in allowed_names:
            return
        name = str(rec.get("product_name") or "").strip()
        price = parse_vnd_price(rec.get("price"))
        url = str(rec.get("url") or "").strip()
        if not name or price <= 0 or not url:
            return
        cand = {"shop": shop_name, "product_name": name, "price": price, "url": url}
        item_id = rec.get("id") or rec.get("component_id")
        if item_id and item_id in watchlist_by_id:
            targeted_by_shop_item[shop_name].setdefault(item_id, []).append(cand)
        else:
            raw_by_shop[shop_name].append(cand)

    if isinstance(payload, dict) and isinstance(payload.get("shops"), dict):
        for shop_key_or_name, records in payload["shops"].items():
            resolved_name = (
                CF_SHOPS[shop_key_or_name]["name"]
                if shop_key_or_name in CF_SHOPS
                else str(shop_key_or_name)
            )
            if isinstance(records, list):
                for rec in records:
                    if isinstance(rec, dict):
                        ingest_record(resolved_name, rec)
    elif isinstance(payload, list):
        for rec in payload:
            if not isinstance(rec, dict):
                continue
            raw_shop = str(rec.get("shop") or "").strip()
            resolved_name = (
                CF_SHOPS[raw_shop]["name"] if raw_shop in CF_SHOPS else raw_shop
            )
            ingest_record(resolved_name, rec)
    else:
        raise ValueError(
            "Unsupported JSON structure: expected list of offers or {'shops': {...}}"
        )

    matched_by_shop: dict[str, dict[str, list[dict[str, Any]]]] = {}
    status_updates: dict[str, tuple[bool, str | None]] = {}
    for shop_name in allowed_names:
        per_item: dict[str, list[dict[str, Any]]] = {}
        for item_id, item_cands in targeted_by_shop_item[shop_name].items():
            valid = match_candidates_for_item(item_cands, watchlist_by_id[item_id])
            if valid:
                per_item[item_id] = valid
        for item in watchlist:
            if raw_by_shop[shop_name]:
                valid = match_candidates_for_item(raw_by_shop[shop_name], item)
                if valid:
                    per_item.setdefault(item["id"], []).extend(valid)
        if per_item:
            matched_by_shop[shop_name] = per_item
            status_updates[shop_name] = (True, None)
        else:
            status_updates[shop_name] = (
                False,
                f"Không có offer hợp lệ cho {shop_name} trong {json_path.name}",
            )

    return matched_by_shop, status_updates


def merge_cf_offers_into_snapshot(
    snapshot: dict[str, Any],
    watchlist: list[dict[str, Any]],
    cf_candidates_by_shop: dict[str, dict[str, list[dict[str, Any]]]],
    shop_status_updates: dict[str, tuple[bool, str | None]],
    replace_all_for_shops: set[str] | None = None,
) -> dict[str, Any]:
    updated = copy.deepcopy(snapshot)
    watchlist_by_id = {item["id"]: item for item in watchlist}
    full_replace_shops = replace_all_for_shops or set()

    final_matched_counts: dict[str, int] = {}
    price_drops = 0
    price_increases = 0
    tracked_with_price = 0

    for comp in updated.get("components", []):
        item_id = comp["id"]
        item = watchlist_by_id.get(item_id)
        if item is None:
            continue

        shop_candidates: dict[str, list[dict[str, Any]]] = {}
        for existing in comp.get("offers", []):
            shop_name = existing["shop"]
            if shop_name in full_replace_shops:
                continue
            if shop_name in cf_candidates_by_shop and item_id in cf_candidates_by_shop[shop_name]:
                continue
            title_lower = unicodedata.normalize(
                "NFC", existing["product_name"]
            ).lower()
            shop_candidates.setdefault(shop_name, []).append(
                {
                    **existing,
                    "_is_premium": is_premium_variant(title_lower, item),
                }
            )

        for shop_name, item_map in cf_candidates_by_shop.items():
            cands = item_map.get(item_id, [])
            if cands:
                shop_candidates[shop_name] = cands

        offers = select_consistent_shop_offers(shop_candidates, item, max_spread=1.20)
        comp["offers"] = offers
        for offer in offers:
            final_matched_counts[offer["shop"]] = (
                final_matched_counts.get(offer["shop"], 0) + 1
            )

        cheapest = offers[0] if offers else None
        cheapest_price = cheapest["price"] if cheapest else None
        comp["cheapest_price"] = cheapest_price
        comp["cheapest_shop"] = cheapest["shop"] if cheapest else None
        comp["cheapest_product_name"] = cheapest["product_name"] if cheapest else None
        comp["cheapest_url"] = cheapest["url"] if cheapest else None

        prev_price = comp.get("previous_price")
        if cheapest_price is not None:
            tracked_with_price += 1
            if isinstance(prev_price, (int, float)) and prev_price > 0:
                diff = cheapest_price - int(prev_price)
                comp["price_diff"] = diff
                comp["price_diff_percent"] = round((diff / int(prev_price)) * 100, 1)
                if diff < 0:
                    price_drops += 1
                elif diff > 0:
                    price_increases += 1
            else:
                comp["price_diff"] = None
                comp["price_diff_percent"] = None
        else:
            comp["price_diff"] = None
            comp["price_diff_percent"] = None

    existing_status = {
        s["name"]: dict(s) for s in updated.get("shops_status", [])
    }
    ordered_names = [s["name"] for s in updated.get("shops_status", [])]
    for shop_meta in CF_SHOPS.values():
        if shop_meta["name"] not in ordered_names:
            ordered_names.append(shop_meta["name"])

    new_status: list[dict[str, Any]] = []
    for shop_name in ordered_names:
        prev = existing_status.get(
            shop_name, {"name": shop_name, "ok": False, "matched_items": 0, "error": None}
        )
        if shop_name in shop_status_updates:
            ok, err = shop_status_updates[shop_name]
            matched_cnt = (
                final_matched_counts.get(shop_name, 0)
                if ok
                else prev.get("matched_items", 0)
            )
            new_status.append(
                {
                    "name": shop_name,
                    "ok": ok,
                    "matched_items": matched_cnt,
                    "error": None if ok else err,
                }
            )
        else:
            new_status.append(
                {
                    "name": shop_name,
                    "ok": bool(prev.get("ok")),
                    "matched_items": final_matched_counts.get(
                        shop_name, prev.get("matched_items", 0)
                    ),
                    "error": prev.get("error"),
                }
            )

    now_vn = datetime.now(VN_TZ)
    updated["date"] = now_vn.strftime("%Y-%m-%d")
    updated["updated_at"] = now_vn.isoformat(timespec="seconds")
    updated["shops_status"] = new_status
    summary = updated.setdefault("summary", {})
    summary["total_components"] = len(updated.get("components", []))
    summary["tracked_with_price"] = tracked_with_price
    summary["price_drops"] = price_drops
    summary["price_increases"] = price_increases
    summary["shops_checked"] = len(new_status)
    summary["shops_healthy"] = sum(1 for s in new_status if s.get("ok"))
    return updated


def filter_watchlist(
    watchlist: list[dict[str, Any]],
    ids: list[str] | None = None,
    category: str | None = None,
    limit: int | None = None,
) -> list[dict[str, Any]]:
    items = watchlist
    if ids:
        id_set = set(ids)
        items = [it for it in items if it["id"] in id_set]
    if category:
        cat_low = category.lower()
        items = [it for it in items if it["category"].lower() == cat_low]
    if limit is not None and limit > 0:
        items = items[:limit]
    return items


def open_search_tabs_in_browser(
    shop_keys: list[str],
    items: list[dict[str, Any]],
) -> None:
    print(
        f"Opening {len(items) * len(shop_keys)} search tab(s) in your default browser..."
    )
    for item in items:
        for shop_key in shop_keys:
            url = build_search_url(shop_key, item["query"])
            print(f"  - [{CF_SHOPS[shop_key]['name']}] {item['name']} -> {url}")
            webbrowser.open_new_tab(url)


def push_data_changes() -> None:
    status_proc = subprocess.run(
        ["git", "status", "--porcelain", "data/latest.json", "data/history"],
        cwd=ROOT_DIR,
        capture_output=True,
        text=True,
        check=True,
    )
    if not status_proc.stdout.strip():
        print("No changes in data/ to commit or push.")
        return

    subprocess.run(
        ["git", "add", "data/latest.json", "data/history"],
        cwd=ROOT_DIR,
        check=True,
    )
    subprocess.run(
        [
            "git",
            "commit",
            "-m",
            "data: sync local Nguyễn Công PC & HACOM prices",
        ],
        cwd=ROOT_DIR,
        check=True,
    )
    subprocess.run(["git", "push", "origin", "main"], cwd=ROOT_DIR, check=True)
    print("Pushed updated prices to origin/main.")


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Sync Nguyễn Công PC & HACOM prices into data/latest.json cleanly without WAF bypass."
    )
    parser.add_argument(
        "--shops",
        nargs="+",
        choices=list(CF_SHOPS.keys()),
        default=list(CF_SHOPS.keys()),
        help="Shops to sync (default: nguyencongpc hacom).",
    )
    parser.add_argument(
        "--ids",
        nargs="+",
        help="Optional watchlist component IDs to filter.",
    )
    parser.add_argument(
        "--category",
        help="Optional category filter (CPU, VGA, Mainboard, RAM, SSD, PSU, Cooler, Case).",
    )
    parser.add_argument(
        "--limit",
        type=int,
        help="Optional limit on number of components to inspect/open.",
    )
    parser.add_argument(
        "--open-browser",
        action="store_true",
        help="Open retailer search pages in your desktop browser instead of scraping.",
    )
    parser.add_argument(
        "--import-html-dir",
        type=Path,
        help="Import offers from locally saved HTML pages in DIR.",
    )
    parser.add_argument(
        "--import-file",
        type=Path,
        help="Import offers from a structured JSON file.",
    )
    parser.add_argument(
        "--push",
        action="store_true",
        help="Git add/commit/push updated data/latest.json and data/history/.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    if not WATCHLIST_PATH.exists():
        print(f"Error: Watchlist not found at {WATCHLIST_PATH}", file=sys.stderr)
        return 1
    if not LATEST_PATH.exists():
        print(
            f"Error: {LATEST_PATH} not found. Run `python3 scripts/update_pc_data.py` first.",
            file=sys.stderr,
        )
        return 1

    watchlist: list[dict[str, Any]] = json.loads(
        WATCHLIST_PATH.read_text(encoding="utf-8")
    )
    target_items = filter_watchlist(
        watchlist, ids=args.ids, category=args.category, limit=args.limit
    )

    if args.open_browser:
        open_search_tabs_in_browser(args.shops, target_items or watchlist[:5])
        print(
            "\nSau khi lưu trang HTML (Ctrl+S) vào thư mục ./cf_html/, chạy:\n"
            "  python3 scripts/sync_cf_shops.py --import-html-dir ./cf_html"
        )
        return 0

    cf_candidates_by_shop: dict[str, dict[str, list[dict[str, Any]]]] = {}
    shop_status_updates: dict[str, tuple[bool, str | None]] = {}
    replace_all_for_shops: set[str] = set()

    if args.import_html_dir:
        cf_candidates_by_shop, shop_status_updates = import_candidates_from_html_dir(
            args.import_html_dir, watchlist, args.shops
        )
    elif args.import_file:
        cf_candidates_by_shop, shop_status_updates = import_candidates_from_json_file(
            args.import_file, watchlist, args.shops
        )
    else:
        for shop_key in args.shops:
            shop_name = CF_SHOPS[shop_key]["name"]
            print(f"Syncing {shop_name} for {len(target_items)} component(s)...")
            matched, ok, err = scrape_cf_shop_watchlist(shop_key, target_items)
            shop_status_updates[shop_name] = (ok, err)
            if ok:
                cf_candidates_by_shop[shop_name] = matched
                if not args.ids and not args.category and not args.limit:
                    replace_all_for_shops.add(shop_name)
                print(
                    f"  [OK] {shop_name}: matched {sum(1 for v in matched.values() if v)} components."
                )
            else:
                print(f"  [BLOCKED/SKIPPED] {shop_name}: {err}")

    snapshot = json.loads(LATEST_PATH.read_text(encoding="utf-8"))
    merged = merge_cf_offers_into_snapshot(
        snapshot=snapshot,
        watchlist=watchlist,
        cf_candidates_by_shop=cf_candidates_by_shop,
        shop_status_updates=shop_status_updates,
        replace_all_for_shops=replace_all_for_shops,
    )

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    HISTORY_DIR.mkdir(parents=True, exist_ok=True)
    serialized = json.dumps(merged, ensure_ascii=False, indent=2) + "\n"
    LATEST_PATH.write_text(serialized, encoding="utf-8")
    (HISTORY_DIR / f"{merged['date']}.json").write_text(serialized, encoding="utf-8")

    summary = merged["summary"]
    print(
        f"\nSaved {LATEST_PATH.name}: {summary['tracked_with_price']}/{summary['total_components']} components, "
        f"{summary['shops_healthy']}/{summary['shops_checked']} healthy shops."
    )

    blocked_shops = [
        name for name, (ok, _) in shop_status_updates.items() if not ok
    ]
    if blocked_shops:
        print(
            "\nLưu ý: Các shop sau đang bật Cloudflare hoặc chưa có dữ liệu HTML hợp lệ: "
            + ", ".join(blocked_shops)
        )
        print(
            "Để cập nhật thủ công từ trình duyệt của bạn (không vượt Cloudflare):\n"
            "  1) Mở link tìm kiếm trên trình duyệt: python3 scripts/sync_cf_shops.py --open-browser --limit 10\n"
            "  2) Lưu trang HTML kết quả tìm kiếm (Ctrl+S) vào ./cf_html/ (đặt tên chứa nguyencongpc hoặc hacom)\n"
            "  3) Nhập lại vào hệ thống: python3 scripts/sync_cf_shops.py --import-html-dir ./cf_html --push"
        )

    if args.push:
        push_data_changes()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
