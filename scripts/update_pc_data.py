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
MIN_SANITY_PRICE_VND = 10_000

UNAVAILABLE_MARKERS = (
    "liên hệ",
    "hết hàng",
    "tạm hết",
    "hàng sắp về",
    "ngừng kinh doanh",
    "ngừng bán",
    "sold out",
    "out of stock",
)


def is_unavailable_text(text: str | None) -> bool:
    low = (text or "").lower()
    return any(marker in low for marker in UNAVAILABLE_MARKERS)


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
    "thanh lý",
    "trưng bày",
    "refurbished",
    "balo",
    "ghế",
    "chuột",
    "bàn phím",
    "tai nghe",
    "ups ",
    "ổ cắm",
    "adapter",
    "box ổ cứng",
    "box đựng",
    "hộp đựng ổ cứng",
    "enclosure",
    "dock ổ cứng",
    "docking",
    "caddy",
    "di động",
    "portable",
    "external",
    "handheld",
    "dây riser",
    "cáp riser",
    "riser",
    "giá đỡ",
    "giá đỡ vga",
    "chân đỡ vga",
    "giá đỡ card",
    "chống xệ",
    "vga holder",
    "gpu holder",
    "gpu bracket",
    "block tản nước",
    "waterblock",
    "water block",
    "gpu block",
    "dây nối",
    "dây nối dài",
    "cáp nối dài",
    "dây nguồn nối dài",
    "extension cable",
    "sleeved cable",
    "bộ dây",
    "cáp nguồn",
    "dây nguồn",
    "cable",
    "miếng dán",
    "lưới lọc",
    "fan case",
    "cũ 99",
    "99%",
    "trôi bảo hành",
    "trôi bh",
    "(cũ)",
    " - cũ",
    "hàng lướt",
    "open box",
    "openbox",
    "đã sử dụng",
    "ai box",
    "egpu",
    "demo",
    "xả kho hàng lỗi",
]

NON_MONITOR_EXCLUDE_PHRASES = [
    "màn hình gaming",
    "màn hình máy tính",
    "màn hình cong",
    "màn hình đồ họa",
    "màn hình văn phòng",
    "màn hình lcd",
]

CATEGORY_RULES: dict[str, dict[str, list[str]]] = {
    "CPU": {
        "require_any": ["cpu", "vi xử lý", "ryzen", "core i", "core ultra", "pentium", "celeron"],
        "forbid_any": [
            "mainboard",
            "bo mạch chủ",
            "card màn hình",
            "vga ",
            "radeon",
            "rx 6600",
            "rx 6750",
            "rx 7600",
            "rx 7700",
            "rx 7800",
            "rx 9070",
            "rtx ",
            "nguồn",
            "vỏ case",
            "case máy tính",
            "thùng máy",
            "tản nhiệt",
        ],
    },
    "VGA": {
        "require_any": ["card màn hình", "vga", "card đồ họa", "geforce", "radeon", "rtx", "gtx", "rx "],
        "forbid_any": [
            "mainboard",
            "bo mạch chủ",
            "nguồn",
            "psu",
            "vỏ case",
            "case máy tính",
            "thùng máy",
            "tản nhiệt",
            "riser",
            "giá đỡ",
            "chân đỡ",
            "chống xệ",
            "holder",
            "bracket",
            "waterblock",
            "water block",
            "block tản",
            "ek-quantum",
            "bykski",
            "barrow",
            "dây nối dài",
            "cáp nối dài",
            "12vhpwr",
        ],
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
        "forbid_any": [
            "hdd",
            "card màn hình",
            "màn hình",
            "vỏ case",
            "case máy tính",
            "thùng máy",
            "tản nhiệt",
            "box",
            "vỏ đựng",
            "hộp đựng",
            "enclosure",
            "caddy",
            "dock",
            "adapter",
            "gắn ngoài",
            "tản nhiệt ssd",
        ],
    },
    "PSU": {
        "require_any": ["nguồn", "psu"],
        "forbid_any": [
            "dây nguồn",
            "cáp nguồn",
            "dây nối dài",
            "cáp nối dài",
            "extension",
            "sleeved",
            "bộ dây",
            "tester",
            "sạc",
            "adapter",
            "ups",
            "màn hình",
            "vỏ case",
            "case máy tính",
            "thùng máy",
            "tản nhiệt",
        ],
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
            "se-214",
            "se 214",
            "ag400",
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
    "Monitor": {
        "require_any": [
            "màn hình",
            "man hinh",
            "monitor",
            "lcd",
            "inch",
            "ips",
            "oled",
        ],
        "forbid_any": [
            "card màn hình",
            "vga ",
            "rtx ",
            "gtx ",
            "rx ",
            "arm màn hình",
            "tay nâng",
            "giá treo",
            "treo màn hình",
            "đèn treo màn hình",
            "lightbar",
            "tấm lọc",
            "kính cường lực",
            "bộ chia",
            "mainboard",
            "bo mạch chủ",
            "nguồn máy tính",
            "vỏ case",
            "tản nhiệt",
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
        raw_price = str(item.get("price") or "")
        if is_unavailable_text(raw_price):
            continue
        title = html.unescape((item.get("title") or "").strip())
        price = parse_vnd_price(item.get("price"))
        item_url = normalize_url(base, item.get("url") or "")
        if title and price >= MIN_SANITY_PRICE_VND:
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

    gearvn_stock: dict[str, bool] = {}
    for m in re.finditer(
        r'\\"slug\\":\\"([^\\"]+)\\"[^{}]*?\\"inStock\\":(true|false)', resp.text
    ):
        gearvn_stock.setdefault(m.group(1), m.group(2) == "true")
    if not gearvn_stock:
        for m in re.finditer(
            r'"slug":"([^"]+)"[^{}]*?"inStock":(true|false)', resp.text
        ):
            gearvn_stock.setdefault(m.group(1), m.group(2) == "true")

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
        slug = str(href).rstrip("/").split("/")[-1].split("?")[0]
        if gearvn_stock.get(slug) is False:
            continue
        price_text = price_el.get_text(" ", strip=True)
        if is_unavailable_text(price_text):
            continue
        title = name_el.get_text(" ", strip=True)
        price = parse_vnd_price(price_text)
        if title and price >= MIN_SANITY_PRICE_VND:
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
    containers = soup.select(".pdLoopItem")
    if not containers:
        containers = soup.select(".pdLoopDetail")
    for box in containers:
        if box.select_one(".new-loop-soldout, .soldout, .out-of-stock"):
            continue
        action_el = box.select_one(".new-loop-action")
        if action_el and is_unavailable_text(action_el.get_text(" ", strip=True)):
            continue
        link_el = box.select_one("h3.pdLoopName a") or box.select_one("a.productName")
        price_wrap = box.select_one("p.pdPrice")
        if not link_el or not price_wrap:
            continue
        for del_tag in price_wrap.find_all("del"):
            del_tag.decompose()
        active_span = price_wrap.find("span") or price_wrap
        price_text = active_span.get_text(" ", strip=True)
        if is_unavailable_text(price_text):
            continue
        title = link_el.get_text(" ", strip=True)
        price = parse_vnd_price(price_text)
        href = link_el.get("href") or ""
        if title and price >= MIN_SANITY_PRICE_VND and href:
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
    boxes = soup.select(".p-item")
    if not boxes:
        boxes = soup.select(".p-text")
    for box in boxes:
        if box.select_one(".btn-out-stock"):
            continue
        link_el = box.select_one("a.p-name")
        price_el = box.select_one("span.p-price")
        if not link_el or not price_el:
            continue
        price_text = price_el.get_text(" ", strip=True)
        if is_unavailable_text(price_text):
            continue
        title = link_el.get_text(" ", strip=True)
        if "${" in title:
            continue
        price = parse_vnd_price(price_text)
        href = link_el.get("href") or ""
        if title and price >= MIN_SANITY_PRICE_VND and href:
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
        btn_el = box.select_one(".p-btn-group")
        if btn_el and is_unavailable_text(btn_el.get_text(" ", strip=True)):
            continue
        link_el = box.select_one("h3.productName a")
        price_el = box.select_one(".p-price-group .p-price") or box.select_one(
            ".p-price"
        )
        if not link_el or not price_el:
            continue
        price_text = price_el.get_text(" ", strip=True)
        if is_unavailable_text(price_text):
            continue
        title = link_el.get_text(" ", strip=True)
        price = parse_vnd_price(price_text)
        href = link_el.get("href") or ""
        if title and price >= MIN_SANITY_PRICE_VND and href:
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
        qty_str = str(qty).strip() if qty is not None else ""
        if (
            qty == 0
            or qty_str == "0"
            or (qty_str.lstrip("-").isdigit() and int(qty_str) <= 0)
        ):
            continue
        title = html.unescape((item.get("productName") or "").strip())
        price = parse_vnd_price(item.get("price"))
        href = item.get("productUrl") or ""
        if title and price >= MIN_SANITY_PRICE_VND and href:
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
        if any(
            marker in card_text_lower
            for marker in ("hết hàng", "tạm hết", "ngừng kinh doanh")
        ):
            continue
        content = card.select_one(".p-content") or card
        name_el = content.select_one("h3.p-name")
        price_el = content.select_one("p.p-price") or content.select_one(".p-price")
        if not name_el or not price_el:
            continue
        price_text = price_el.get_text(" ", strip=True)
        if is_unavailable_text(price_text):
            continue
        link_el = (
            name_el.find_parent("a")
            or card.select_one("a.p-img")
            or content.select_one("a[href]")
        )
        href = link_el.get("href") if link_el else ""
        title = name_el.get_text(" ", strip=True)
        price = parse_vnd_price(price_text)
        if title and price >= MIN_SANITY_PRICE_VND and href:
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
        total_avail = p.get("totalAvailable")
        if total_avail is not None:
            try:
                if int(total_avail) <= 0:
                    continue
            except (TypeError, ValueError):
                pass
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
        if title and price >= MIN_SANITY_PRICE_VND:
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
        if card.select_one(".sold-out, .out-of-stock, .label-soldout"):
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
            if is_unavailable_text(price_txt):
                continue
            price = parse_vnd_price(price_txt)

        if price <= 0 and card.get("data-price"):
            raw_dp = parse_vnd_price(str(card.get("data-price")))
            price = raw_dp // 100 if raw_dp >= 10_000_000 and raw_dp % 100 == 0 else raw_dp

        if title and price >= MIN_SANITY_PRICE_VND and href:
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
        if btn_el:
            btn_txt = btn_el.get_text(" ", strip=True)
            if is_unavailable_text(btn_txt) or "đặt hàng" in btn_txt.lower():
                continue
        link_el = box.select_one("a.p-name")
        price_el = box.select_one("span.p-price")
        if not link_el or not price_el:
            continue
        price_text = price_el.get_text(" ", strip=True)
        if is_unavailable_text(price_text):
            continue
        title = link_el.get_text(" ", strip=True)
        price = parse_vnd_price(price_text)
        href = link_el.get("href") or ""
        if title and price >= MIN_SANITY_PRICE_VND and href:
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


def validate_ram_specs(title_lower: str, specs: dict[str, Any]) -> bool:
    ram_type = str(specs.get("ram_type") or "").lower()
    if ram_type:
        if not re.search(rf"(?<![a-z0-9]){re.escape(ram_type)}(?![a-z0-9])", title_lower):
            return False
        for other in ("ddr3", "ddr4", "ddr5"):
            if other != ram_type and re.search(
                rf"(?<![a-z0-9]){other}(?![a-z0-9])", title_lower
            ):
                return False

    target_gb = specs.get("capacity_gb")
    if target_gb is None:
        return True
    target_gb = int(target_gb)

    kit_totals: list[int] = []
    per_stick_sizes: set[int] = set()
    kit_spans: list[tuple[int, int]] = []

    p1 = re.compile(
        r"(?<![a-z0-9])([124])\s*[x*×]\s*(4|8|16|24|32|48|64)\s*(?:gb|g)?(?![a-z0-9])"
    )
    for m in p1.finditer(title_lower):
        sticks = int(m.group(1))
        per_stick = int(m.group(2))
        kit_totals.append(sticks * per_stick)
        per_stick_sizes.add(per_stick)
        kit_spans.append((m.start(), m.end()))

    p2 = re.compile(
        r"(?<![a-z0-9])(4|8|16|24|32|48|64)\s*(?:gb|g)\s*[x*×]\s*([124])(?![a-z0-9])"
    )
    for m in p2.finditer(title_lower):
        per_stick = int(m.group(1))
        sticks = int(m.group(2))
        kit_totals.append(per_stick * sticks)
        per_stick_sizes.add(per_stick)
        kit_spans.append((m.start(), m.end()))

    if kit_totals and any(total != target_gb for total in kit_totals):
        return False

    # Strip matched kit spans so e.g. "2x16GB" doesn't leave a stray standalone "16GB".
    chars = list(title_lower)
    for s, e in kit_spans:
        for idx in range(s, e):
            chars[idx] = " "
    stripped = "".join(chars)

    standalone = [
        int(val)
        for val in re.findall(
            r"(?<![a-z0-9x*×])(4|8|16|24|32|48|64|96|128)\s*(?:gb|g)(?![a-z0-9x*×])",
            stripped,
        )
    ]

    allowed_standalone = {target_gb} | (per_stick_sizes if kit_totals else set())
    if standalone:
        if any(sz not in allowed_standalone for sz in standalone):
            return False
        if target_gb not in standalone:
            return False
    elif not kit_totals:
        return False

    return True


def validate_ssd_specs(title_lower: str, specs: dict[str, Any]) -> bool:
    capacity_gb = specs.get("capacity_gb")
    if capacity_gb is not None:
        capacity_gb = int(capacity_gb)
        if capacity_gb == 500:
            if not re.search(
                r"(?<![a-z0-9])(?:480\s*g(?:b)?|500\s*g(?:b)?|512\s*g(?:b)?)(?![a-z0-9])",
                title_lower,
            ):
                return False
            if re.search(
                r"(?<![a-z0-9])(?:120\s*g(?:b)?|128\s*g(?:b)?|240\s*g(?:b)?|250\s*g(?:b)?|256\s*g(?:b)?|1\s*tb|1000\s*g(?:b)?|1024\s*g(?:b)?|2\s*tb|2000\s*g(?:b)?|2048\s*g(?:b)?|4\s*tb|4000\s*g(?:b)?|8\s*tb)(?![a-z0-9])",
                title_lower,
            ):
                return False

    capacity_tb = specs.get("capacity_tb")
    if capacity_tb is not None:
        capacity_tb = int(capacity_tb)
        if capacity_tb == 1:
            if not re.search(
                r"(?<![a-z0-9])(?:1\s*tb|1000\s*g(?:b)?|1024\s*g(?:b)?)(?![a-z0-9])",
                title_lower,
            ):
                return False
            if re.search(
                r"(?<![a-z0-9])(?:120\s*g(?:b)?|128\s*g(?:b)?|240\s*g(?:b)?|250\s*g(?:b)?|256\s*g(?:b)?|480\s*g(?:b)?|500\s*g(?:b)?|512\s*g(?:b)?|2\s*tb|2000\s*g(?:b)?|2048\s*g(?:b)?|4\s*tb|4000\s*g(?:b)?|8\s*tb)(?![a-z0-9])",
                title_lower,
            ):
                return False
        elif capacity_tb == 2:
            if not re.search(
                r"(?<![a-z0-9])(?:2\s*tb|2000\s*g(?:b)?|2048\s*g(?:b)?)(?![a-z0-9])",
                title_lower,
            ):
                return False
            if re.search(
                r"(?<![a-z0-9])(?:120\s*g(?:b)?|128\s*g(?:b)?|240\s*g(?:b)?|250\s*g(?:b)?|256\s*g(?:b)?|480\s*g(?:b)?|500\s*g(?:b)?|512\s*g(?:b)?|1\s*tb|1000\s*g(?:b)?|1024\s*g(?:b)?|4\s*tb|4000\s*g(?:b)?|8\s*tb)(?![a-z0-9])",
                title_lower,
            ):
                return False

    if specs.get("interface") == "nvme":
        if "sata" in title_lower:
            return False
        if not any(
            tok in title_lower for tok in ("nvme", "m.2", "m2", "pcie", "gen4", "gen 4")
        ):
            return False

    if specs.get("pcie_gen") == 4:
        if re.search(
            r"(?<![a-z0-9])(?:gen\s*3|pcie\s*3(?:\.0)?|3\.0\s*x\s*4|3x4|gen\s*5|pcie\s*5(?:\.0)?|5\.0\s*x\s*4|5x4)(?![a-z0-9])",
            title_lower,
        ):
            return False

    return True


def validate_vga_specs(title_lower: str, specs: dict[str, Any]) -> bool:
    gpu_model = str(specs.get("gpu_model") or "").lower().strip()
    if not gpu_model:
        return True
    if not re.search(rf"(?<![0-9]){re.escape(gpu_model)}(?![0-9])", title_lower):
        return False

    has_ti = bool(
        re.search(
            rf"(?:{re.escape(gpu_model)}\s*ti(?![a-z])|(?<![a-z0-9])ti(?![a-z0-9]))",
            title_lower,
        )
    )
    has_super = bool(
        re.search(
            rf"(?:{re.escape(gpu_model)}\s*(?:ti\s*)?super(?![a-z])|(?<![a-z0-9])super(?![a-z0-9]))",
            title_lower,
        )
    )
    has_xtx = bool(
        re.search(
            rf"(?:{re.escape(gpu_model)}\s*xtx(?![a-z])|(?<![a-z0-9])xtx(?![a-z0-9]))",
            title_lower,
        )
    )
    has_xt = (
        bool(
            re.search(
                rf"(?:{re.escape(gpu_model)}\s*xt(?![a-z])|(?<![a-z0-9])xt(?![a-z0-9]))",
                title_lower,
            )
        )
        and not has_xtx
    )
    has_gre = bool(
        re.search(
            rf"(?:{re.escape(gpu_model)}\s*gre(?![a-z])|(?<![a-z0-9])gre(?![a-z0-9]))",
            title_lower,
        )
    )

    if has_xtx:
        actual_suffix = "xtx"
    elif has_xt:
        actual_suffix = "xt"
    elif has_gre:
        actual_suffix = "gre"
    elif has_ti and has_super:
        actual_suffix = "ti super"
    elif has_ti:
        actual_suffix = "ti"
    elif has_super:
        actual_suffix = "super"
    else:
        actual_suffix = ""

    expected_suffix = str(specs.get("suffix") or "").lower().strip()
    if actual_suffix != expected_suffix:
        return False

    target_vram = specs.get("vram_gb")
    if target_vram is not None:
        target_vram = int(target_vram)
        found_vrams = {
            int(v)
            for v in re.findall(
                r"(?<![a-z0-9])o?(4|6|8|10|12|16|20|24|32)\s*(?:gddr[0-9x]*|gd[0-9x]*|gb|g)(?![a-z0-9])",
                title_lower,
            )
        }
        if any(v != target_vram for v in found_vrams):
            return False
        if specs.get("require_vram_explicit", True) and target_vram not in found_vrams:
            return False

    return True


def validate_psu_specs(title_lower: str, specs: dict[str, Any]) -> bool:
    target_watts = specs.get("watts")
    if target_watts is not None:
        target_watts = int(target_watts)
        watts_found = {
            int(w)
            for w in re.findall(r"(?<![a-z0-9])(\d{3,4})\s*w(?![a-z0-9])", title_lower)
        }
        if target_watts not in watts_found or watts_found != {target_watts}:
            return False

    efficiency = str(specs.get("efficiency") or "").lower().strip()
    if efficiency == "gold":
        if "gold" not in title_lower:
            return False
        if any(
            bad in title_lower
            for bad in (
                "bronze",
                "silver",
                "platinum",
                "titanium",
                "80 plus white",
                "80+ white",
            )
        ):
            return False
    elif efficiency == "bronze":
        if "bronze" not in title_lower:
            return False
        if any(
            bad in title_lower for bad in ("gold", "platinum", "titanium")
        ):
            return False

    return True


def validate_mainboard_specs(title_lower: str, specs: dict[str, Any]) -> bool:
    ram_type = str(specs.get("ram_type") or "").lower().strip()
    if not ram_type:
        return True

    has_ddr4 = bool(re.search(r"(?<![a-z0-9])(?:ddr4|d4)(?![a-z0-9])", title_lower))
    has_ddr5 = bool(re.search(r"(?<![a-z0-9])(?:ddr5|d5)(?![a-z0-9])", title_lower))

    if ram_type == "ddr4":
        if has_ddr5:
            return False
        if specs.get("require_ram_type_explicit") and not has_ddr4:
            return False
    elif ram_type == "ddr5":
        if has_ddr4:
            return False
        if specs.get("require_ram_type_explicit") and not has_ddr5:
            return False

    return True


def validate_monitor_specs(
    title_lower: str, title_compact: str, specs: dict[str, Any]
) -> bool:
    must_any = specs.get("must_include_any") or []
    if must_any and not any(
        token_matches(title_lower, title_compact, tok) for tok in must_any
    ):
        return False

    res = str(specs.get("resolution") or "").lower().strip()
    if res == "2k":
        if re.search(
            r"(?<![a-z0-9])(?:4k|uhd|3840\s*x\s*2160|full\s*hd|fhd|1080p)(?![a-z0-9])",
            title_lower,
        ):
            return False
    elif res == "4k":
        if "dual" not in title_lower and re.search(
            r"(?<![a-z0-9])(?:full\s*hd|fhd|1080p|2k|qhd|wqhd|1440p)(?![a-z0-9])",
            title_lower,
        ):
            return False
    elif res == "1080p":
        if re.search(
            r"(?<![a-z0-9])(?:4k|uhd|2160p|2k|qhd|wqhd|1440p)(?![a-z0-9])",
            title_lower,
        ):
            return False

    size_inch = specs.get("size_inch")
    if size_inch is not None:
        sz = int(size_inch)
        other_sizes = re.findall(
            r'(?<![a-z0-9.])(2[3457]|3[24])(?:\.\d)?\s*(?:"|inch)',
            title_lower,
        )
        for o in other_sizes:
            if abs(int(o) - sz) > 1:
                return False

    return True


def is_valid_candidate(candidate: dict[str, Any], item: dict[str, Any]) -> bool:
    title = unicodedata.normalize("NFC", candidate["product_name"])
    price = candidate["price"]
    title_lower = title.lower()
    title_compact = normalize_compact(title)

    min_price = item.get("min_price_vnd", item.get("min_price", 0))
    max_price = item.get("max_price_vnd", item.get("max_price", 10**12))
    if price < MIN_SANITY_PRICE_VND or price < min_price or price > max_price:
        return False

    if re.match(r"^(?:bộ\s+)?pc\b", title_lower):
        return False

    for phrase in GLOBAL_EXCLUDE_PHRASES:
        if phrase in title_lower:
            return False

    if item["category"] != "Monitor":
        for phrase in NON_MONITOR_EXCLUDE_PHRASES:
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

    specs = item.get("specs") or {}
    if specs:
        category = item["category"]
        if category == "RAM" and not validate_ram_specs(title_lower, specs):
            return False
        if category == "SSD" and not validate_ssd_specs(title_lower, specs):
            return False
        if category == "VGA" and not validate_vga_specs(title_lower, specs):
            return False
        if category == "PSU" and not validate_psu_specs(title_lower, specs):
            return False
        if category == "Mainboard" and not validate_mainboard_specs(title_lower, specs):
            return False
        if category == "Monitor" and not validate_monitor_specs(
            title_lower, title_compact, specs
        ):
            return False

    return True


def is_premium_variant(title_lower: str, item: dict[str, Any]) -> bool:
    category = item["category"]
    specs = item.get("specs") or {}
    item_name_lower = item.get("name", "").lower()

    if category == "VGA":
        luxury = (
            "rog strix",
            "astral",
            "suprim",
            "vanguard",
            "aorus xtreme",
            "aorus master",
            "waterforce",
            "liquid",
            "vulcan",
            "neptune",
            "kudan",
            "hof",
            "frieren",
            "matrix",
            "noctua",
            "amp extreme",
        )
        return any(tag in title_lower for tag in luxury)

    if category == "RAM":
        if any(tag in title_lower for tag in ("dominator", "royal", "xtreem")):
            return True
        if specs.get("prefer_dual_kit"):
            if re.search(
                r"(?<![a-z0-9])1\s*[x*×]\s*(?:32|64)\s*(?:gb|g)?(?![a-z0-9])",
                title_lower,
            ) or re.search(
                r"(?<![a-z0-9])(?:32|64)\s*(?:gb|g)\s*[x*×]\s*1(?![a-z0-9])",
                title_lower,
            ):
                return True
        return False

    if category == "Mainboard":
        luxury = (
            "rog strix",
            "maximus",
            "crosshair",
            "aorus master",
            "aorus xtreme",
            "godlike",
            "taichi",
            "proart",
            "creator",
        )
        return any(tag in title_lower for tag in luxury)

    if category == "Cooler":
        return any(
            tag in title_lower for tag in ("zero dark", "digital", "lcd", "vision")
        )

    if category == "Case":
        if any(tag in title_lower for tag in ("premium", "lite", "nano")):
            return True
        if "rgb" not in item_name_lower and "rgb" in title_lower:
            return True
        return False

    return False


def _strip_internal_fields(candidate: dict[str, Any]) -> dict[str, Any]:
    return {
        "shop": candidate["shop"],
        "product_name": candidate["product_name"],
        "price": candidate["price"],
        "url": candidate["url"],
    }


def select_consistent_shop_offers(
    shop_candidates: dict[str, list[dict[str, Any]]],
    item: dict[str, Any],
    max_spread: float = 1.20,
) -> list[dict[str, Any]]:
    non_empty_shops = {
        shop: cands for shop, cands in shop_candidates.items() if cands
    }
    if not non_empty_shops:
        return []

    if len(non_empty_shops) == 1:
        only_cands = next(iter(non_empty_shops.values()))
        best = min(
            only_cands, key=lambda c: (1 if c["_is_premium"] else 0, c["price"])
        )
        return [_strip_internal_fields(best)]

    def find_best_window(
        ratio: float,
    ) -> tuple[tuple[int, int, float, int], list[dict[str, Any]]] | None:
        all_prices = sorted(
            {c["price"] for cands in non_empty_shops.values() for c in cands}
        )
        ratio_pct = int(round(ratio * 100))
        best_score: tuple[int, int, float, int] | None = None
        best_chosen: list[dict[str, Any]] | None = None

        for low in all_prices:
            high = (low * ratio_pct) // 100
            chosen: list[dict[str, Any]] = []
            for cands in non_empty_shops.values():
                in_win = [c for c in cands if low <= c["price"] <= high]
                if in_win:
                    best_for_shop = min(
                        in_win,
                        key=lambda c: (1 if c["_is_premium"] else 0, c["price"]),
                    )
                    chosen.append(best_for_shop)

            if len(chosen) < 2:
                continue

            prices = sorted(c["price"] for c in chosen)
            mid_idx = len(prices) // 2
            median_price = (
                float(prices[mid_idx])
                if len(prices) % 2 == 1
                else (prices[mid_idx - 1] + prices[mid_idx]) / 2.0
            )
            std_count = sum(1 for c in chosen if not c["_is_premium"])
            score = (len(chosen), std_count, -median_price, -prices[0])
            if best_score is None or score > best_score:
                best_score = score
                best_chosen = chosen

        if best_score is None or best_chosen is None:
            return None
        return best_score, best_chosen

    result = find_best_window(max_spread)
    if result is None:
        result = find_best_window(1.25)

    if result is not None:
        _, chosen = result
        offers = [_strip_internal_fields(c) for c in chosen]
        offers.sort(key=lambda o: o["price"])
        return offers

    # Fallback when fewer than 2 shops fit even within 25%: pick single offer closest to median
    preferred_offers = [
        min(cands, key=lambda c: (1 if c["_is_premium"] else 0, c["price"]))
        for cands in non_empty_shops.values()
    ]
    prices = sorted(c["price"] for c in preferred_offers)
    mid_idx = len(prices) // 2
    median_price = (
        float(prices[mid_idx])
        if len(prices) % 2 == 1
        else (prices[mid_idx - 1] + prices[mid_idx]) / 2.0
    )
    closest = min(
        preferred_offers,
        key=lambda c: (
            abs(c["price"] - median_price),
            1 if c["_is_premium"] else 0,
            c["price"],
        ),
    )
    return [_strip_internal_fields(closest)]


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


def match_candidates_for_item(
    raw_candidates: list[dict[str, Any]],
    item: dict[str, Any],
) -> list[dict[str, Any]]:
    seen_keys: set[tuple[str, int]] = set()
    valid: list[dict[str, Any]] = []
    for cand in raw_candidates:
        if not is_valid_candidate(cand, item):
            continue
        dedup_key = (
            unicodedata.normalize("NFC", cand["product_name"]).strip().lower(),
            cand["price"],
        )
        if dedup_key in seen_keys:
            continue
        seen_keys.add(dedup_key)
        title_lower = unicodedata.normalize("NFC", cand["product_name"]).lower()
        enriched = {
            **cand,
            "_is_premium": is_premium_variant(title_lower, item),
        }
        valid.append(enriched)
    valid.sort(key=lambda c: (1 if c["_is_premium"] else 0, c["price"]))
    return valid


def scrape_shop_for_watchlist(
    shop_name: str,
    scraper_fn: Callable[[str], list[dict[str, Any]]],
    watchlist: list[dict[str, Any]],
) -> tuple[str, dict[str, list[dict[str, Any]]], bool, str | None]:
    unique_queries = list(dict.fromkeys(item["query"] for item in watchlist))
    query_cache: dict[str, list[dict[str, Any]]] = {}
    ok = False
    first_error: str | None = None

    with ThreadPoolExecutor(max_workers=2) as query_pool:
        future_map = {
            q: query_pool.submit(scraper_fn, q) for q in unique_queries
        }
        for q, future in future_map.items():
            try:
                query_cache[q] = future.result()
                ok = True
            except Exception as exc:
                if first_error is None:
                    first_error = str(exc)
                query_cache[q] = []

    matched_by_item: dict[str, list[dict[str, Any]]] = {
        item["id"]: match_candidates_for_item(
            query_cache.get(item["query"], []),
            item,
        )
        for item in watchlist
    }

    return shop_name, matched_by_item, ok, first_error


# ---------------------------------------------------------------------------
# Auto-Discovery: tự phát hiện CPU/VGA/Mainboard thế hệ mới trên các shop
# ---------------------------------------------------------------------------
DISCOVERY_QUERIES: dict[str, list[str]] = {
    "CPU": ["core ultra 200", "core ultra plus", "ryzen 9000", "ryzen 9000x3d"],
    "VGA": ["rtx 50", "rtx 5090", "rx 9070", "rx 9060"],
    "Mainboard": ["z890", "b860", "x870", "b850"],
}
DISCOVERY_MIN_SHOPS = 2
DISCOVERY_MAX_SPREAD = 1.5
DISCOVERY_PRICE_BOUNDS = {
    "CPU": (2_000_000, 40_000_000),
    "VGA": (3_000_000, 90_000_000),
    "Mainboard": (1_500_000, 30_000_000),
}
DISCOVERY_REJECT_RE = re.compile(
    r"laptop|notebook|\bcũ\b|\b2nd\b|used|like ?new|secondhand|"
    r"\bpc\b|combo|bundle|tản|water ?block|backplate|bracket|giá đỡ|"
    r"\bcáp\b|\bfan\b|ốp|sleeve|\bkit\b|mô hình|tem |decal|thùng máy"
)


def classify_new_part(title: str) -> dict[str, Any] | None:
    """Return a watchlist item template for a new-gen CPU/VGA/Mainboard title."""
    t = unicodedata.normalize("NFC", title).lower()
    if DISCOVERY_REJECT_RE.search(t):
        return None

    m = re.search(r"core\s*ultra\s*([3579])\s*(2\d{2}[a-z]{0,2})(\s+plus)?", t)
    if m:
        tier, model, plus = m.group(1), m.group(2), bool(m.group(3))
        suffix = " Plus" if plus else ""
        must_inc = ["ultra", model] + (["plus"] if plus else [])
        return {
            "id": f"cpu-core-ultra-{tier}-{model}{'-plus' if plus else ''}",
            "name": f"Intel Core Ultra {tier} {model.upper()}{suffix}",
            "category": "CPU",
            "spec_note": "LGA 1851 · DDR5 · Intel Core Ultra (Auto-Discovery)",
            "query": f"ultra {tier} {model}{' plus' if plus else ''}",
            "must_include": must_inc,
            "must_exclude": [] if plus else ["plus"],
        }
    m = re.search(r"ryzen\s*([3579])\s*(9\d{3}(?:x3d|x|f|g|xt)?)\b", t)
    if m:
        tier, model = m.group(1), m.group(2)
        return {
            "id": f"cpu-ryzen-{tier}-{model}",
            "name": f"AMD Ryzen {tier} {model.upper()}",
            "category": "CPU",
            "spec_note": "Socket AM5 · DDR5 · Zen 5 (Auto-Discovery)",
            "query": f"ryzen {tier} {model}",
            "must_include": ["ryzen", model],
            "must_exclude": [],
        }
    m = re.search(r"rtx\s*(50[5-9]0)\s*(ti|super)?", t)
    if m:
        model, suf = m.group(1), m.group(2) or ""
        vm = re.search(r"(\d{1,2})\s*gb", t)
        vram = int(vm.group(1)) if vm else 0
        if vram < 6 or vram > 48:
            return None
        sfx_id = f"-{suf}" if suf else ""
        return {
            "id": f"vga-rtx-{model}{sfx_id}-{vram}gb",
            "name": f"NVIDIA GeForce RTX {model}{' ' + suf.capitalize() if suf else ''} {vram}GB",
            "category": "VGA",
            "spec_note": f"{vram}GB · Blackwell · DLSS 4 (Auto-Discovery)",
            "query": f"rtx {model}{' ' + suf if suf else ''} {vram}gb",
            "must_include": [model, f"{vram}gb"] + ([suf] if suf else []),
            "must_exclude": [x for x in ("ti", "super") if x != suf] if not suf else [x for x in ("ti", "super") if x != suf],
        }
    m = re.search(r"rx\s*(9[0-9]{2}0)\s*(xt|gre)?", t)
    if m:
        model, suf = m.group(1), m.group(2) or ""
        vm = re.search(r"(\d{1,2})\s*gb", t)
        vram = int(vm.group(1)) if vm else 0
        if vram < 6 or vram > 48:
            return None
        sfx_id = f"-{suf}" if suf else ""
        return {
            "id": f"vga-rx-{model}{sfx_id}-{vram}gb",
            "name": f"AMD Radeon RX {model}{' ' + suf.upper() if suf else ''} {vram}GB",
            "category": "VGA",
            "spec_note": f"{vram}GB · RDNA 4 · FSR 4 (Auto-Discovery)",
            "query": f"rx {model}{' ' + suf if suf else ''} {vram}gb",
            "must_include": [model, f"{vram}gb"] + ([suf] if suf else []),
            "must_exclude": [x for x in ("xt", "gre") if x != suf],
        }
    m = re.search(r"\b(z890|b860|h810|x870e|x870|b850|b840)(?:m|i)?\b", t)
    if m and re.search(r"mainboard|bo mạch chủ|main\b", t):
        chip = m.group(1)
        return {
            "id": f"mb-discovered-{chip}",
            "name": f"Mainboard chipset {chip.upper()} (giá rẻ nhất)",
            "category": "Mainboard",
            "spec_note": f"Chipset {chip.upper()} · Auto-Discovery",
            "query": chip,
            "must_include": [chip],
            "must_exclude": [],
        }
    return None


def discover_new_components(
    watchlist: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Scan new-product listings of all shops; return new watchlist items
    listed with real prices by >= DISCOVERY_MIN_SHOPS distinct shops."""
    jobs = [
        (shop, fn, cat, q)
        for shop, fn in SHOPS
        for cat, qs in DISCOVERY_QUERIES.items()
        for q in qs
    ]

    def run(job):
        shop, fn, cat, q = job
        try:
            return cat, fn(q)
        except Exception:
            return cat, []

    found: dict[str, dict[str, Any]] = {}
    offers_by_key: dict[str, dict[str, dict[str, Any]]] = {}
    with ThreadPoolExecutor(max_workers=10) as pool:
        for cat, cands in pool.map(run, jobs):
            for cand in cands:
                tpl = classify_new_part(cand["product_name"])
                if not tpl or tpl["category"] != cat:
                    continue
                lo, hi = DISCOVERY_PRICE_BOUNDS[cat]
                if not lo <= cand["price"] <= hi:
                    continue
                probe = {**tpl, "min_price_vnd": lo, "max_price_vnd": hi}
                if not is_valid_candidate(cand, probe):
                    continue
                # Skip anything already tracked in the watchlist
                if any(is_valid_candidate(cand, w) for w in watchlist):
                    continue
                found[tpl["id"]] = tpl
                shop_map = offers_by_key.setdefault(tpl["id"], {})
                cur = shop_map.get(cand["shop"])
                if cur is None or cand["price"] < cur["price"]:
                    shop_map[cand["shop"]] = cand

    known_ids = {w["id"] for w in watchlist}
    new_items: list[dict[str, Any]] = []
    for key, tpl in found.items():
        if key in known_ids:
            continue
        prices = sorted(c["price"] for c in offers_by_key[key].values())
        if len(prices) < DISCOVERY_MIN_SHOPS:
            continue
        if prices[-1] / prices[0] > DISCOVERY_MAX_SPREAD:
            continue
        median = prices[len(prices) // 2]
        tpl["min_price_vnd"] = int(median * 0.6 // 100_000 * 100_000)
        tpl["max_price_vnd"] = int(median * 1.6 // 100_000 * 100_000)
        new_items.append(tpl)
    return new_items


def main() -> None:
    if not WATCHLIST_PATH.exists():
        raise FileNotFoundError(f"Watchlist not found at {WATCHLIST_PATH}")

    watchlist: list[dict[str, Any]] = json.loads(
        WATCHLIST_PATH.read_text(encoding="utf-8")
    )

    # 0. Auto-Discovery: tự thêm linh kiện thế hệ mới có >= 2 shop niêm yết
    try:
        discovered = discover_new_components(watchlist)
    except Exception as exc:  # never break the daily run
        print(f"Auto-Discovery failed: {exc}")
        discovered = []
    if discovered:
        watchlist.extend(discovered)
        WATCHLIST_PATH.write_text(
            json.dumps(watchlist, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        print(
            "Auto-Discovery added: "
            + ", ".join(d["name"] for d in discovered)
        )

    now_vn = datetime.now(VN_TZ)
    today_str = now_vn.strftime("%Y-%m-%d")
    updated_at_str = now_vn.isoformat(timespec="seconds")

    previous_prices = load_previous_prices(today_str)

    # 1. Fetch RSS news
    news_items, news_sources_status = fetch_news()

    # 2. Scrape all shops concurrently (each shop handled independently with try/except)
    shop_results: dict[str, dict[str, list[dict[str, Any]]]] = {}
    shop_health: dict[str, tuple[bool, str | None]] = {}

    with ThreadPoolExecutor(max_workers=len(SHOPS)) as executor:
        futures = [
            executor.submit(scrape_shop_for_watchlist, shop_name, fn, watchlist)
            for shop_name, fn in SHOPS
        ]
        for fut in futures:
            shop_name, matched_map, shop_ok, err = fut.result()
            shop_results[shop_name] = matched_map
            shop_health[shop_name] = (shop_ok, err)

    # 3. Assemble component price comparisons with <=20% cross-shop consensus + price diff
    components_out: list[dict[str, Any]] = []
    final_matched_counts: dict[str, int] = {shop_name: 0 for shop_name, _ in SHOPS}
    price_drops = 0
    price_increases = 0
    tracked_with_price = 0

    for item in watchlist:
        item_id = item["id"]
        shop_candidates = {
            shop_name: shop_results.get(shop_name, {}).get(item_id, [])
            for shop_name, _ in SHOPS
        }
        offers = select_consistent_shop_offers(shop_candidates, item, max_spread=1.20)
        for offer in offers:
            final_matched_counts[offer["shop"]] = (
                final_matched_counts.get(offer["shop"], 0) + 1
            )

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

    shops_status = [
        {
            "name": shop_name,
            "ok": shop_health.get(shop_name, (False, None))[0],
            "matched_items": final_matched_counts.get(shop_name, 0),
            "error": (
                None
                if shop_health.get(shop_name, (False, None))[0]
                else shop_health.get(shop_name, (False, "Unknown error"))[1]
            ),
        }
        for shop_name, _ in SHOPS
    ]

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
