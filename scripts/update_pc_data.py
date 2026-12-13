#!/usr/bin/env python3
"""Daily PC hardware news & Vietnamese retail component price scraper (Zero-LLM).

Fetches:
- Latest 15 hardware news articles (prioritizing last 24h) from VideoCardz & TechPowerUp RSS.
- Live component prices across 10 open major Vietnamese PC retailers (MemoryZone,
  GearVN, Tin Học Ngôi Sao, An Phát PC, TITEK, Hoàng Hà PC, KCCShop, Phong Vũ,
  TNC Store, Minh An Computer) for items configured in scripts/watchlist.json.

Outputs:
- data/latest.json
- data/history/YYYY-MM-DD.json (using Asia/Ho_Chi_Minh date)
"""

from __future__ import annotations

import calendar
import hashlib
import html
import json
import re
import threading
import unicodedata
import urllib.parse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable

import feedparser
import requests
from bs4 import BeautifulSoup

ROOT_DIR = Path(__file__).resolve().parent.parent
WATCHLIST_PATH = ROOT_DIR / "scripts" / "watchlist.json"
DATA_DIR = ROOT_DIR / "data"
HISTORY_DIR = DATA_DIR / "history"
LATEST_PATH = DATA_DIR / "latest.json"

VN_TZ = timezone(timedelta(hours=7))
REQUEST_TIMEOUT = 15
MAX_NEWS_ITEMS = 15

DEFAULT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7",
}

NEWS_SOURCES = [
    {
        "name": "VideoCardz",
        "urls": [
            "https://videocardz.com/feed",
            "https://videocardz.com/rss-feed",
        ],
    },
    {
        "name": "TechPowerUp",
        "urls": [
            "https://www.techpowerup.com/rss/news",
        ],
    },
]

GLOBAL_EXCLUDE_PHRASES = [
    "pc gaming",
    "pc gvn",
    "pc pv ",
    "pc tnc",
    "pc gigabyte",
    "hhpc ",
    "ttk ",
    "ttk-",
    "bộ pc",
    "bộ máy",
    "máy tính bộ",
    "máy tính để bàn",
    "máy bộ",
    "laptop",
    "macbook",
    "notebook",
    "mini pc",
    "workstation",
    "server",
    "combo",
    "[cũ]",
    "hàng cũ",
    "2nd",
    "like new",
    "đã qua sử dụng",
    "qua sử dụng",
    " qsd",
    "màn hình gaming",
    "màn hình máy tính",
    "màn hình cong",
    "màn hình đồ họa",
    "màn hình văn phòng",
    "màn hình lcd",
    "balo",
    "ghế",
    "chuột",
    "bàn phím",
    "tai nghe",
    "ups ",
    "ổ cắm",
    "adapter",
    "box ổ cứng",
    "caddy",
    "di động",
    "portable",
    "external",
    "handheld",
    "giá đỡ",
    "dây nối",
    "cáp nguồn",
    "dây nguồn",
    "cable",
    "fan case",
]

CATEGORY_RULES: dict[str, dict[str, list[str]]] = {
    "CPU": {
        "require_any": ["cpu", "vi xử lý", "ryzen", "core i", "core ultra", "pentium", "celeron"],
        "forbid_any": ["mainboard", "bo mạch chủ", "card màn hình", "vga ", "nguồn", "vỏ case", "case máy tính", "thùng máy", "tản nhiệt"],
    },
    "VGA": {
        "require_any": ["card màn hình", "vga", "card đồ họa", "geforce", "radeon", "rtx", "rx "],
        "forbid_any": ["mainboard", "bo mạch chủ", "nguồn", "psu", "vỏ case", "case máy tính", "thùng máy", "tản nhiệt"],
    },
    "Mainboard": {
        "require_any": ["mainboard", "bo mạch chủ", "main "],
        "forbid_any": ["card màn hình", "vga ", "vỏ case", "case máy tính", "thùng máy", "tản nhiệt"],
    },
    "RAM": {
        "require_any": ["ram"],
        "forbid_any": ["vga", "card màn hình", "ssd", "hdd", "sodimm", "so-dimm", "macbook", "vỏ case", "case máy tính", "thùng máy", "tản nhiệt"],
    },
    "SSD": {
        "require_any": ["ssd", "ổ cứng"],
        "forbid_any": ["hdd", "card màn hình", "màn hình", "vỏ case", "case máy tính", "thùng máy", "tản nhiệt"],
    },
    "PSU": {
        "require_any": ["nguồn", "psu"],
        "forbid_any": ["dây nguồn", "cáp nguồn", "sạc", "adapter", "ups", "màn hình", "vỏ case", "case máy tính", "thùng máy", "tản nhiệt"],
    },
    "Cooler": {
        "require_any": [
            "tản nhiệt",
            "cooler",
            "aio",
            "liquid",
            "water",
            "tản khí",
            "tản nước",
            "assassin",
            "ak400",
            "ak620",
            "frozn",
            "notte",
            "ls520",
            "lt720",
            "nautilus",
        ],
        "forbid_any": [
            "mainboard",
            "bo mạch chủ",
            "vga",
            "card màn hình",
            "nguồn",
            "psu",
            "vỏ case",
            "vỏ máy",
            "thùng máy",
            "case máy tính",
            "keo tản nhiệt",
            "kem tản nhiệt",
            "thermal paste",
            "pad tản nhiệt",
            "quạt tản nhiệt",
            "fan case",
            "ram ",
        ],
    },
    "Case": {
        "require_any": ["case", "vỏ máy", "vỏ case", "thùng máy", "chassis"],
        "forbid_any": [
            "nút custom",
            "pixel",
            "quạt",
            "fan case",
            "tản nhiệt",
            "aio",
            "mainboard",
            "bo mạch chủ",
            "vga",
            "card màn hình",
            "nguồn",
            "psu",
            "tai nghe",
            "bàn phím",
            "chuột",
            "giá đỡ",
            "dây riser",
            "phụ kiện",
        ],
    },
}

_thread_local = threading.local()


def get_session() -> requests.Session:
    if not hasattr(_thread_local, "session"):
        session = requests.Session()
        session.headers.update(DEFAULT_HEADERS)
        _thread_local.session = session
    return _thread_local.session


def parse_vnd_price(raw_text: str | int | float | None) -> int:
    if raw_text is None:
        return 0
    if isinstance(raw_text, (int, float)):
        return int(raw_text)
    chunks = re.findall(r"\d{1,3}(?:[.,]\d{3})+", raw_text)
    if chunks:
        parsed = [int(re.sub(r"[.,]", "", chunk)) for chunk in chunks]
        valid = [p for p in parsed if p > 0]
        if valid:
            return min(valid)
    digits = re.sub(r"[^\d]", "", raw_text)
    if not digits:
        return 0
    try:
        return int(digits)
    except ValueError:
        return 0


def normalize_url(base_url: str, href: str) -> str:
    href = (href or "").strip()
    if not href:
        return base_url
    if href.startswith("//"):
        return f"https:{href}"
    return urllib.parse.urljoin(base_url, href)


def clean_summary(raw_html: str, max_len: int = 215) -> str:
    text = BeautifulSoup(raw_html or "", "lxml").get_text(" ", strip=True)
    text = html.unescape(text)
    text = re.sub(r"Keep on reading:.*$", "", text, flags=re.IGNORECASE).strip()
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) <= max_len:
        return text
    truncated = text[: max_len - 1].rsplit(" ", 1)[0].rstrip(".,;:")
    return f"{truncated}…"


def fetch_news() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    now_utc = datetime.now(timezone.utc)
    cutoff_utc = now_utc - timedelta(hours=24)
    collected: list[dict[str, Any]] = []
    seen_urls: set[str] = set()
    sources_status: list[dict[str, Any]] = []

    for src in NEWS_SOURCES:
        source_name = src["name"]
        feed_ok = False
        last_error: str | None = None
        parsed_count = 0

        for url in src["urls"]:
            try:
                resp = requests.get(
                    url,
                    headers={
                        **DEFAULT_HEADERS,
                        "Accept": "application/rss+xml, application/xml, text/xml, */*",
                    },
                    timeout=REQUEST_TIMEOUT,
                )
                resp.raise_for_status()
                parsed = feedparser.parse(resp.content)
                entries = getattr(parsed, "entries", []) or []
                if not entries and getattr(parsed, "bozo", False):
                    raise ValueError(f"Malformed RSS from {url}")

                for entry in entries:
                    link = (entry.get("link") or "").strip()
                    title = html.unescape((entry.get("title") or "").strip())
                    if not link or not title or link in seen_urls:
                        continue

                    struct_time = (
                        entry.get("published_parsed")
                        or entry.get("updated_parsed")
                    )
                    if struct_time:
                        pub_dt = datetime.fromtimestamp(
                            calendar.timegm(struct_time), tz=timezone.utc
                        )
                    else:
                        pub_dt = now_utc

                    raw_desc = (
                        entry.get("summary")
                        or entry.get("description")
                        or ""
                    )
                    summary = clean_summary(raw_desc)
                    within_24h = pub_dt >= cutoff_utc
                    item_id = hashlib.sha1(link.encode("utf-8")).hexdigest()[:12]

                    seen_urls.add(link)
                    collected.append(
                        {
                            "id": item_id,
                            "title": title,
                            "summary": summary or title,
                            "source": source_name,
                            "url": link,
                            "published_at": pub_dt.isoformat(timespec="seconds"),
                            "within_24h": within_24h,
                        }
                    )
                    parsed_count += 1

                feed_ok = True
                last_error = None
                break
            except Exception as exc:
                last_error = str(exc)

        sources_status.append(
            {
                "name": source_name,
                "ok": feed_ok,
                "count": parsed_count,
                "error": None if feed_ok else (last_error or "Unknown RSS error"),
            }
        )

    collected.sort(key=lambda item: item["published_at"], reverse=True)
    recent_24h = [item for item in collected if item["within_24h"]]
    older_items = [item for item in collected if not item["within_24h"]]

    selected = recent_24h[:MAX_NEWS_ITEMS]
    if len(selected) < MAX_NEWS_ITEMS:
        selected.extend(older_items[: MAX_NEWS_ITEMS - len(selected)])

    return selected, sources_status


def scrape_memoryzone(query: str) -> list[dict[str, Any]]:
    base = "https://memoryzone.com.vn"
    url = (
        f"{base}/search?query={urllib.parse.quote(query)}"
        "&type=product&view=ega.smartsearch.json"
    )
    resp = get_session().get(url, timeout=REQUEST_TIMEOUT)
    resp.raise_for_status()
    raw = re.sub(r",\s*([\]}])", r"\1", resp.text)
    payload = json.loads(raw, strict=False)
    results = []
    for item in payload.get("results", []):
        title = html.unescape((item.get("title") or "").strip())
        price = parse_vnd_price(item.get("price"))
        item_url = normalize_url(base, item.get("url") or "")
        if title and price > 0:
            results.append(
                {
                    "shop": "MemoryZone",
                    "product_name": title,
                    "price": price,
                    "url": item_url,
                }
            )
    return results


def scrape_gearvn(query: str) -> list[dict[str, Any]]:
    base = "https://gearvn.com"
    url = f"{base}/search?type=product&q={urllib.parse.quote(query)}"
    resp = get_session().get(url, timeout=REQUEST_TIMEOUT)
    resp.raise_for_status()
    soup = BeautifulSoup(resp.text, "lxml")
    results = []
    for card in soup.select("a.product-card"):
        name_el = card.select_one("p.product-card-name")
        price_el = card.select_one("span.product-card-price-sale") or card.select_one(
            "span.product-card-price-original"
        )
        href = card.get("href") or ""
        if not name_el or not price_el or not href:
            continue
        title = name_el.get_text(" ", strip=True)
        price = parse_vnd_price(price_el.get_text())
        if title and price > 0:
            results.append(
                {
                    "shop": "GearVN",
                    "product_name": title,
                    "price": price,
                    "url": normalize_url(base, str(href)),
                }
            )
    return results


def scrape_tinhocngoisao(query: str) -> list[dict[str, Any]]:
    base = "https://tinhocngoisao.com"
    url = f"{base}/search?type=product&q={urllib.parse.quote(query)}"
    resp = get_session().get(url, timeout=REQUEST_TIMEOUT)
    resp.raise_for_status()
    soup = BeautifulSoup(resp.text, "lxml")
    results = []
    for box in soup.select(".pdLoopDetail"):
        link_el = box.select_one("h3.pdLoopName a") or box.select_one("a.productName")
        price_wrap = box.select_one("p.pdPrice")
        if not link_el or not price_wrap:
            continue
        for del_tag in price_wrap.find_all("del"):
            del_tag.decompose()
        active_span = price_wrap.find("span") or price_wrap
        title = link_el.get_text(" ", strip=True)
        price = parse_vnd_price(active_span.get_text())
        href = link_el.get("href") or ""
        if title and price > 0 and href:
            results.append(
                {
                    "shop": "Tin Học Ngôi Sao",
                    "product_name": title,
                    "price": price,
                    "url": normalize_url(base, str(href)),
                }
            )
    return results


def scrape_anphat(query: str) -> list[dict[str, Any]]:
    base = "https://www.anphatpc.com.vn"
    url = f"{base}/tim?q={urllib.parse.quote(query)}"
    resp = get_session().get(url, timeout=REQUEST_TIMEOUT)
    resp.raise_for_status()
    soup = BeautifulSoup(resp.text, "lxml")
    results = []
    for box in soup.select(".p-text"):
        link_el = box.select_one("a.p-name")
        price_el = box.select_one("span.p-price")
        if not link_el or not price_el:
            continue
        title = link_el.get_text(" ", strip=True)
        price = parse_vnd_price(price_el.get_text())
        href = link_el.get("href") or ""
        if title and price > 0 and href:
            results.append(
                {
                    "shop": "An Phát PC",
                    "product_name": title,
                    "price": price,
                    "url": normalize_url(base, str(href)),
                }
            )
    return results


def scrape_titek(query: str) -> list[dict[str, Any]]:
    base = "https://titekvn.com"
    url = f"{base}/search?type=product&q={urllib.parse.quote(query)}"
    resp = get_session().get(url, timeout=REQUEST_TIMEOUT)
    resp.raise_for_status()
    soup = BeautifulSoup(resp.text, "lxml")
    results = []
    for box in soup.select(".pro_content"):
        link_el = box.select_one("h3.productName a")
        price_el = box.select_one(".p-price-group .p-price") or box.select_one(
            ".p-price"
        )
        if not link_el or not price_el:
            continue
        price_text = price_el.get_text(" ", strip=True)
        price_lower = price_text.lower()
        if "hết hàng" in price_lower or "liên hệ" in price_lower:
            continue
        title = link_el.get_text(" ", strip=True)
        price = parse_vnd_price(price_text)
        href = link_el.get("href") or ""
        if title and price > 0 and href:
            results.append(
                {
                    "shop": "TITEK",
                    "product_name": title,
                    "price": price,
                    "url": normalize_url(base, str(href)),
                }
            )
    return results


def scrape_hoanghapc(query: str) -> list[dict[str, Any]]:
    base = "https://hoanghapc.vn"
    url = f"{base}/ajax/get_json.php"
    params = {
        "action": "product",
        "action_type": "product-list",
        "show": 50,
        "page": 1,
        "sort": "price-asc",
        "q": query,
    }
    extra_headers = {
        "Accept": "application/json, text/javascript, */*; q=0.01",
        "X-Requested-With": "XMLHttpRequest",
        "Referer": f"{base}/",
        "Authorization": "Basic ssaaAS76DAs6faFFghs1",
    }
    resp = get_session().get(
        url, params=params, headers=extra_headers, timeout=REQUEST_TIMEOUT
    )
    resp.raise_for_status()
    payload = resp.json()
    results = []
    for item in payload.get("list", []):
        qty = item.get("quantity")
        if qty == 0 or str(qty) == "0":
            continue
        title = html.unescape((item.get("productName") or "").strip())
        price = parse_vnd_price(item.get("price"))
        href = item.get("productUrl") or ""
        if title and price > 0 and href:
            results.append(
                {
                    "shop": "Hoàng Hà PC",
                    "product_name": title,
                    "price": price,
                    "url": normalize_url(base, str(href)),
                }
            )
    return results


def scrape_kccshop(query: str) -> list[dict[str, Any]]:
    base = "https://kccshop.vn"
    url = f"{base}/tim?q={urllib.parse.quote(query)}"
    resp = get_session().get(url, timeout=REQUEST_TIMEOUT)
    resp.raise_for_status()
    soup = BeautifulSoup(resp.text, "lxml")
    results = []
    for card in soup.select("div.product.p-item"):
        card_text_lower = card.get_text(" ", strip=True).lower()
        if "hết hàng" in card_text_lower:
            continue
        content = card.select_one(".p-content") or card
        name_el = content.select_one("h3.p-name")
        price_el = content.select_one("p.p-price") or content.select_one(".p-price")
        if not name_el or not price_el:
            continue
        link_el = (
            name_el.find_parent("a")
            or card.select_one("a.p-img")
            or content.select_one("a[href]")
        )
        href = link_el.get("href") if link_el else ""
        title = name_el.get_text(" ", strip=True)
        price = parse_vnd_price(price_el.get_text(" ", strip=True))
        if title and price > 0 and href:
            results.append(
                {
                    "shop": "KCCShop",
                    "product_name": title,
                    "price": price,
                    "url": normalize_url(base, str(href)),
                }
            )
    return results


def scrape_phongvu(query: str) -> list[dict[str, Any]]:
    url = "https://discovery.tekoapis.com/api/v2/search-skus-v2"
    payload = {
        "terminalId": 4,
        "page": 1,
        "pageSize": 25,
        "query": query,
    }
    resp = get_session().post(url, json=payload, timeout=REQUEST_TIMEOUT)
    resp.raise_for_status()
    data = resp.json().get("data", {})
    products = data.get("products", []) or []
    results = []
    for p in products:
        if p.get("sellable") is False:
            continue
        title = html.unescape((p.get("name") or "").strip())
        raw_price = (
            p.get("latestPrice")
            or p.get("minLatestPrice")
            or p.get("supplierRetailPrice")
        )
        price = parse_vnd_price(raw_price)
        canonical = (p.get("canonical") or "").strip().lstrip("/")
        item_url = (
            f"https://phongvu.vn/{canonical}"
            if canonical
            else "https://phongvu.vn"
        )
        if title and price > 0:
            results.append(
                {
                    "shop": "Phong Vũ",
                    "product_name": title,
                    "price": price,
                    "url": item_url,
                }
            )
    return results


def scrape_tncstore(query: str) -> list[dict[str, Any]]:
    base = "https://www.tncstore.vn"
    url = f"{base}/search?q={urllib.parse.quote(query)}"
    resp = get_session().get(url, timeout=REQUEST_TIMEOUT)
    resp.raise_for_status()
    soup = BeautifulSoup(resp.text, "lxml")
    results = []
    for card in soup.select(".tnc-store-search-product-item"):
        if str(card.get("data-available") or "1") == "0":
            continue
        link_el = card.select_one("a[href]")
        if not link_el:
            continue
        href = link_el.get("href") or ""
        title = html.unescape(
            (card.get("data-title") or link_el.get("title") or "").strip()
        )
        if not title:
            title = link_el.get_text(" ", strip=True)

        price = 0
        price_box = (
            card.select_one(".proloop-price")
            or card.select_one(".price-box")
            or card.select_one("[class*='price']")
        )
        if price_box:
            for del_tag in price_box.find_all(["del", "s"]):
                del_tag.decompose()
            price_txt = price_box.get_text(" ", strip=True)
            if "liên hệ" in price_txt.lower() or "hết hàng" in price_txt.lower():
                continue
            price = parse_vnd_price(price_txt)

        if price <= 0 and card.get("data-price"):
            raw_dp = parse_vnd_price(str(card.get("data-price")))
            price = raw_dp // 100 if raw_dp >= 10_000_000 and raw_dp % 100 == 0 else raw_dp

        if title and price > 0 and href:
            results.append(
                {
                    "shop": "TNC Store",
                    "product_name": title,
                    "price": price,
                    "url": normalize_url(base, str(href)),
                }
            )
    return results


def scrape_minhan(query: str) -> list[dict[str, Any]]:
    base = "https://minhancomputer.com"
    url = f"{base}/tim?q={urllib.parse.quote(query)}"
    resp = get_session().get(url, timeout=REQUEST_TIMEOUT)
    resp.raise_for_status()
    soup = BeautifulSoup(resp.text, "lxml")
    results = []
    for box in soup.select(".p-item .p-text"):
        btn_el = box.select_one(".p-button")
        if btn_el and "hết hàng" in btn_el.get_text(" ", strip=True).lower():
            continue
        link_el = box.select_one("a.p-name")
        price_el = box.select_one("span.p-price")
        if not link_el or not price_el:
            continue
        price_text = price_el.get_text(" ", strip=True)
        price_lower = price_text.lower()
        if "liên hệ" in price_lower or "hết hàng" in price_lower:
            continue
        title = link_el.get_text(" ", strip=True)
        price = parse_vnd_price(price_text)
        href = link_el.get("href") or ""
        if title and price > 0 and href:
            results.append(
                {
                    "shop": "Minh An Computer",
                    "product_name": title,
                    "price": price,
                    "url": normalize_url(base, str(href)),
                }
            )
    return results


SHOPS: list[tuple[str, Callable[[str], list[dict[str, Any]]]]] = [
    ("MemoryZone", scrape_memoryzone),
    ("GearVN", scrape_gearvn),
    ("Tin Học Ngôi Sao", scrape_tinhocngoisao),
    ("An Phát PC", scrape_anphat),
    ("TITEK", scrape_titek),
    ("Hoàng Hà PC", scrape_hoanghapc),
    ("KCCShop", scrape_kccshop),
    ("Phong Vũ", scrape_phongvu),
    ("TNC Store", scrape_tncstore),
    ("Minh An Computer", scrape_minhan),
]


def normalize_compact(text: str) -> str:
    return re.sub(r"[\s\-_/]+", "", text.lower())


def token_matches(title_lower: str, title_compact: str, token: str) -> bool:
    tok = token.lower().strip()
    if not tok:
        return True
    tok_compact = normalize_compact(tok)

    # Pure alphanumeric tokens like "ti", "xt", "8g", "16g", "750w" need boundaries
    # so "ti" does not match inside "edition", and "8g" does not match "128gb".
    if re.fullmatch(r"[a-z0-9]+", tok):
        if tok.endswith("g") and tok[:-1].isdigit():
            pattern = rf"(?<![a-z0-9]){re.escape(tok)}(?:b)?(?![a-z0-9])"
            return bool(re.search(pattern, title_lower))
        pattern = rf"(?<![a-z0-9]){re.escape(tok)}(?![a-z0-9])"
        return bool(re.search(pattern, title_lower))

    if tok in title_lower:
        return True
    if tok_compact and len(tok_compact) >= 4 and tok_compact in title_compact:
        return True
    return False


def is_valid_candidate(candidate: dict[str, Any], item: dict[str, Any]) -> bool:
    title = unicodedata.normalize("NFC", candidate["product_name"])
    price = candidate["price"]
    title_lower = title.lower()
    title_compact = normalize_compact(title)

    if price < item["min_price"] or price > item["max_price"]:
        return False

    for phrase in GLOBAL_EXCLUDE_PHRASES:
        if phrase in title_lower:
            return False

    cat_rule = CATEGORY_RULES.get(item["category"], {})
    req_any = cat_rule.get("require_any", [])
    if req_any and not any(k in title_lower for k in req_any):
        return False
    for bad in cat_rule.get("forbid_any", []):
        if bad in title_lower:
            return False

    for tok in item.get("must_include", []):
        if not token_matches(title_lower, title_compact, tok):
            return False

    for tok in item.get("must_exclude", []):
        if token_matches(title_lower, title_compact, tok):
            return False

    return True


def load_previous_prices(today_str: str) -> dict[str, int]:
    """Load the most recent snapshot strictly prior to today_str for price diffing."""
    baseline_doc: dict[str, Any] | None = None

    if LATEST_PATH.exists():
        try:
            latest_doc = json.loads(LATEST_PATH.read_text(encoding="utf-8"))
            if latest_doc.get("date") and latest_doc["date"] < today_str:
                baseline_doc = latest_doc
        except Exception:
            pass

    if baseline_doc is None and HISTORY_DIR.exists():
        history_files = sorted(
            (p for p in HISTORY_DIR.glob("*.json") if p.stem < today_str),
            reverse=True,
        )
        for path in history_files:
            try:
                baseline_doc = json.loads(path.read_text(encoding="utf-8"))
                break
            except Exception:
                continue

    # If re-running on the very first day, preserve prior previous_price if present
    if baseline_doc is None and LATEST_PATH.exists():
        try:
            same_day_doc = json.loads(LATEST_PATH.read_text(encoding="utf-8"))
            return {
                comp["id"]: comp["previous_price"]
                for comp in same_day_doc.get("components", [])
                if comp.get("id") and isinstance(comp.get("previous_price"), int)
            }
        except Exception:
            return {}

    if not baseline_doc:
        return {}

    return {
        comp["id"]: comp["cheapest_price"]
        for comp in baseline_doc.get("components", [])
        if comp.get("id") and isinstance(comp.get("cheapest_price"), int)
    }


def scrape_shop_for_watchlist(
    shop_name: str,
    scraper_fn: Callable[[str], list[dict[str, Any]]],
    watchlist: list[dict[str, Any]],
) -> tuple[str, dict[str, dict[str, Any] | None], bool, str | None]:
    matched_by_item: dict[str, dict[str, Any] | None] = {}
    ok = False
    first_error: str | None = None

    for item in watchlist:
        try:
            raw_candidates = scraper_fn(item["query"])
            ok = True
            valid = [c for c in raw_candidates if is_valid_candidate(c, item)]
            if valid:
                valid.sort(key=lambda c: c["price"])
                matched_by_item[item["id"]] = valid[0]
            else:
                matched_by_item[item["id"]] = None
        except Exception as exc:
            if first_error is None:
                first_error = str(exc)
            matched_by_item[item["id"]] = None

    return shop_name, matched_by_item, ok, first_error


def main() -> None:
    if not WATCHLIST_PATH.exists():
        raise FileNotFoundError(f"Watchlist not found at {WATCHLIST_PATH}")

    watchlist: list[dict[str, Any]] = json.loads(
        WATCHLIST_PATH.read_text(encoding="utf-8")
    )

    now_vn = datetime.now(VN_TZ)
    today_str = now_vn.strftime("%Y-%m-%d")
    updated_at_str = now_vn.isoformat(timespec="seconds")

    previous_prices = load_previous_prices(today_str)

    # 1. Fetch RSS news
    news_items, news_sources_status = fetch_news()

    # 2. Scrape all shops concurrently (each shop handled independently with try/except)
    shop_results: dict[str, dict[str, dict[str, Any] | None]] = {}
    shops_status: list[dict[str, Any]] = []

    with ThreadPoolExecutor(max_workers=len(SHOPS)) as executor:
        futures = [
            executor.submit(scrape_shop_for_watchlist, shop_name, fn, watchlist)
            for shop_name, fn in SHOPS
        ]
        for fut in futures:
            shop_name, matched_map, shop_ok, err = fut.result()
            shop_results[shop_name] = matched_map
            matched_count = sum(1 for v in matched_map.values() if v is not None)
            shops_status.append(
                {
                    "name": shop_name,
                    "ok": shop_ok,
                    "matched_items": matched_count,
                    "error": None if shop_ok else err,
                }
            )

    # 3. Assemble component price comparisons + price diff vs previous day
    components_out: list[dict[str, Any]] = []
    price_drops = 0
    price_increases = 0
    tracked_with_price = 0

    for item in watchlist:
        item_id = item["id"]
        offers: list[dict[str, Any]] = []
        for shop_name, _ in SHOPS:
            offer = shop_results.get(shop_name, {}).get(item_id)
            if offer is not None:
                offers.append(offer)

        offers.sort(key=lambda o: o["price"])

        cheapest = offers[0] if offers else None
        cheapest_price = cheapest["price"] if cheapest else None
        prev_price = previous_prices.get(item_id)

        price_diff: int | None = None
        price_diff_percent: float | None = None
        if cheapest_price is not None:
            tracked_with_price += 1
            if prev_price is not None and prev_price > 0:
                price_diff = cheapest_price - prev_price
                price_diff_percent = round((price_diff / prev_price) * 100, 1)
                if price_diff < 0:
                    price_drops += 1
                elif price_diff > 0:
                    price_increases += 1

        components_out.append(
            {
                "id": item_id,
                "name": item["name"],
                "category": item["category"],
                "spec_note": item.get("spec_note", ""),
                "cheapest_price": cheapest_price,
                "previous_price": prev_price,
                "price_diff": price_diff,
                "price_diff_percent": price_diff_percent,
                "cheapest_shop": cheapest["shop"] if cheapest else None,
                "cheapest_product_name": cheapest["product_name"] if cheapest else None,
                "cheapest_url": cheapest["url"] if cheapest else None,
                "offers": offers,
            }
        )

    snapshot = {
        "date": today_str,
        "updated_at": updated_at_str,
        "timezone": "Asia/Ho_Chi_Minh",
        "summary": {
            "total_components": len(components_out),
            "tracked_with_price": tracked_with_price,
            "price_drops": price_drops,
            "price_increases": price_increases,
            "total_news": len(news_items),
            "shops_checked": len(SHOPS),
            "shops_healthy": sum(1 for s in shops_status if s["ok"]),
        },
        "shops_status": shops_status,
        "news_sources_status": news_sources_status,
        "components": components_out,
        "news": news_items,
    }

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    HISTORY_DIR.mkdir(parents=True, exist_ok=True)

    serialized = json.dumps(snapshot, ensure_ascii=False, indent=2) + "\n"
    LATEST_PATH.write_text(serialized, encoding="utf-8")
    (HISTORY_DIR / f"{today_str}.json").write_text(serialized, encoding="utf-8")

    print(
        f"[{updated_at_str}] Updated {tracked_with_price}/{len(components_out)} components "
        f"from {snapshot['summary']['shops_healthy']}/{len(SHOPS)} shops, "
        f"and {len(news_items)} hardware news articles."
    )


if __name__ == "__main__":
    main()
