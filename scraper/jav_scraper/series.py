"""Series catalog fetcher: resolves a series page from seed movie numbers and enumerates all works."""

from __future__ import annotations

import asyncio
import logging
import re
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Sequence
from urllib.parse import urlparse

from .base import (
    AsyncHttpClient,
    dedupe_preserve_order,
    normalize_date,
    normalize_url,
    parse_html,
    xpath_first,
)
from .config import ScraperConfig
from .parser import parse_number
from .sites.javbus import JavBusScraper
from .sites.javdb import JavDBScraper

logger = logging.getLogger("jav_scraper.series")


@dataclass
class SeriesCatalogEntry:
    number: str
    title: str | None = None
    cover_url: str | None = None
    cover_path: str | None = None
    release_date: str | None = None
    url: str | None = None
    source: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _norm_number(raw: str) -> str:
    cleaned = raw.strip().upper()
    if not cleaned:
        return ""
    try:
        return parse_number(cleaned).number
    except Exception:
        return cleaned


def _number_key(raw: str) -> str:
    return re.sub(r"[^A-Za-z0-9]", "", raw).upper()


def parse_javbus_series_page(html_text: str, page_url: str) -> tuple[list[SeriesCatalogEntry], str | None]:
    """Parse one page of a JavBus ``/series/<id>`` listing."""
    tree = parse_html(html_text, site="javbus", url=page_url)
    entries: list[SeriesCatalogEntry] = []
    boxes = tree.xpath("//a[contains(@class, 'movie-box')]")
    for box in boxes:
        href = normalize_url(xpath_first(box, "./@href"), page_url)
        img_src = normalize_url(xpath_first(box, ".//div[contains(@class,'photo-frame')]//img/@src"), page_url)
        title = xpath_first(box, ".//div[contains(@class,'photo-frame')]//img/@title")
        if not title:
            title = xpath_first(box, ".//div[contains(@class,'photo-info')]/span/text()")
        dates = [
            (d.text_content() or "").strip()
            for d in box.xpath(".//div[contains(@class,'photo-info')]//date")
            if (d.text_content() or "").strip()
        ]
        raw_num = dates[0] if dates else ""
        if not raw_num and href:
            raw_num = href.rstrip("/").rsplit("/", 1)[-1]
        number = _norm_number(raw_num)
        if not number:
            continue
        release_date = normalize_date(dates[1]) if len(dates) >= 2 else None
        if title:
            title = re.sub(rf"^{re.escape(number)}\s+", "", title, flags=re.IGNORECASE).strip()
        entries.append(
            SeriesCatalogEntry(
                number=number,
                title=title or None,
                cover_url=img_src,
                release_date=release_date,
                url=href,
                source="javbus",
            )
        )

    next_href = xpath_first(tree, "//a[@id='next']/@href")
    next_url = normalize_url(next_href, page_url) if next_href else None
    return entries, next_url


def parse_javdb_series_page(html_text: str, page_url: str) -> tuple[list[SeriesCatalogEntry], str | None]:
    """Parse one page of a JavDB ``/series/<id>`` listing."""
    tree = parse_html(html_text, site="javdb", url=page_url)
    entries: list[SeriesCatalogEntry] = []
    boxes = tree.xpath("//div[contains(@class, 'movie-list')]//a[contains(@class, 'box')]")
    for box in boxes:
        href = normalize_url(xpath_first(box, "./@href"), page_url)
        raw_num = xpath_first(box, ".//div[contains(@class, 'video-title')]/strong")
        full_title = xpath_first(box, ".//div[contains(@class, 'video-title')]")
        img_src = normalize_url(
            xpath_first(box, ".//div[contains(@class,'cover')]//img/@data-src | .//div[contains(@class,'cover')]//img/@src"),
            page_url,
        )
        meta_date = xpath_first(box, ".//div[contains(@class, 'meta')]")
        number = _norm_number(raw_num or "")
        if not number:
            continue
        title = full_title
        if title and raw_num:
            title = re.sub(rf"^{re.escape(raw_num)}\s+", "", title, flags=re.IGNORECASE).strip()
        entries.append(
            SeriesCatalogEntry(
                number=number,
                title=title or None,
                cover_url=img_src,
                release_date=normalize_date(meta_date),
                url=href,
                source="javdb",
            )
        )

    next_href = xpath_first(tree, "//a[contains(@class,'pagination-next')]/@href")
    next_url = normalize_url(next_href, page_url) if next_href else None
    return entries, next_url


async def _fetch_from_javbus(
    http: AsyncHttpClient,
    config: ScraperConfig,
    seed_numbers: Sequence[str],
    max_pages: int,
) -> tuple[str | None, list[SeriesCatalogEntry]]:
    site = JavBusScraper(http, config)
    series_url: str | None = None

    for base in site.active_base_urls:
        for seed in seed_numbers[:4]:
            num = _norm_number(seed)
            if not num:
                continue
            try:
                resp = await site.get(f"{base}/{num}", allow_404=True)
                if resp.status_code != 200:
                    continue
                tree = parse_html(resp.text, site="javbus", url=str(resp.url))
                href = xpath_first(tree, "//div[contains(@class,'info')]//a[contains(@href, '/series/')]/@href")
                if href:
                    series_url = normalize_url(href, str(resp.url))
                    break
            except Exception as exc:
                logger.debug("[series/javbus] Seed %s on %s failed: %s", num, base, exc)
                continue
        if series_url:
            break

    if not series_url:
        return None, []

    collected: list[SeriesCatalogEntry] = []
    seen_keys: set[str] = set()
    cur_url: str | None = series_url
    visited_pages: set[str] = set()

    for _ in range(max(1, max_pages)):
        if not cur_url or cur_url in visited_pages:
            break
        visited_pages.add(cur_url)
        try:
            resp = await site.get(cur_url, allow_404=True)
            if resp.status_code != 200:
                break
            page_entries, next_url = parse_javbus_series_page(resp.text, str(resp.url))
            for entry in page_entries:
                k = _number_key(entry.number)
                if k and k not in seen_keys:
                    seen_keys.add(k)
                    collected.append(entry)
            cur_url = next_url
        except Exception as exc:
            logger.warning("[series/javbus] Page %s failed: %s", cur_url, exc)
            break

    return series_url, collected


async def _fetch_from_javdb(
    http: AsyncHttpClient,
    config: ScraperConfig,
    seed_numbers: Sequence[str],
    max_pages: int,
) -> tuple[str | None, list[SeriesCatalogEntry]]:
    site = JavDBScraper(http, config)
    series_url: str | None = None

    for base in site.active_base_urls:
        for seed in seed_numbers[:3]:
            try:
                parsed = parse_number(seed)
                detail_url = await site._search_detail_url(base, parsed)
                if not detail_url:
                    continue
                resp = await site.get(detail_url, allow_404=True)
                if resp.status_code != 200 or site._is_login_wall(resp.text):
                    continue
                tree = parse_html(resp.text, site="javdb", url=str(resp.url))
                href = xpath_first(
                    tree,
                    "//nav[contains(@class,'movie-panel-info')]//a[contains(@href, '/series/')]/@href",
                )
                if href:
                    series_url = normalize_url(href, str(resp.url))
                    break
            except Exception as exc:
                logger.debug("[series/javdb] Seed %s failed: %s", seed, exc)
                continue
        if series_url:
            break

    if not series_url:
        return None, []

    collected: list[SeriesCatalogEntry] = []
    seen_keys: set[str] = set()
    cur_url: str | None = series_url
    visited_pages: set[str] = set()

    for _ in range(max(1, max_pages)):
        if not cur_url or cur_url in visited_pages:
            break
        visited_pages.add(cur_url)
        try:
            resp = await site.get(cur_url, allow_404=True)
            if resp.status_code != 200 or site._is_login_wall(resp.text):
                break
            page_entries, next_url = parse_javdb_series_page(resp.text, str(resp.url))
            for entry in page_entries:
                k = _number_key(entry.number)
                if k and k not in seen_keys:
                    seen_keys.add(k)
                    collected.append(entry)
            cur_url = next_url
        except Exception as exc:
            logger.warning("[series/javdb] Page %s failed: %s", cur_url, exc)
            break

    return series_url, collected


async def _download_catalog_covers(
    http: AsyncHttpClient,
    entries: list[SeriesCatalogEntry],
    dest_dir: str | Path,
    referer: str | None,
) -> None:
    base_dir = Path(dest_dir)
    base_dir.mkdir(parents=True, exist_ok=True)
    sem = asyncio.Semaphore(6)

    async def _one(entry: SeriesCatalogEntry) -> None:
        if not entry.cover_url:
            return
        safe_num = "".join(c if c.isalnum() or c in "-_" else "_" for c in entry.number).strip("_") or "item"
        ext = Path(urlparse(entry.cover_url).path).suffix.lower()
        if ext not in {".jpg", ".jpeg", ".png", ".webp"}:
            ext = ".jpg"
        target = base_dir / f"{safe_num}_series{ext}"
        if target.exists() and target.stat().st_size > 512:
            entry.cover_path = str(target.resolve())
            return
        async with sem:
            try:
                content = await http.download_bytes(
                    entry.cover_url,
                    site=entry.source or "series",
                    referer=entry.url or referer,
                )
                if content and len(content) > 512:
                    target.write_bytes(content)
                    entry.cover_path = str(target.resolve())
            except Exception as exc:
                logger.debug("Skipping series cover %s: %s", entry.number, exc)

    await asyncio.gather(*(_one(e) for e in entries))


async def fetch_series_catalog(
    series_name: str,
    seed_numbers: Sequence[str],
    config: ScraperConfig | None = None,
    *,
    download_covers_dir: str | Path | None = None,
    max_pages: int = 12,
) -> dict[str, Any]:
    """Fetch all movies belonging to a series using seed numbers from local works."""
    cfg = config or ScraperConfig()
    seeds = dedupe_preserve_order(s.strip() for s in seed_numbers if s and s.strip())
    if not seeds:
        return {
            "ok": False,
            "error": "该系列暂无本地番号可作为种子定位官方系列页",
            "series_name": series_name,
            "items": [],
        }

    async with AsyncHttpClient(cfg) as http:
        series_url, entries = await _fetch_from_javbus(http, cfg, seeds, max_pages)
        source = "javbus" if entries else None

        if not entries:
            series_url, entries = await _fetch_from_javdb(http, cfg, seeds, max_pages)
            source = "javdb" if entries else None

        if not entries:
            return {
                "ok": False,
                "error": f"未能在 JavBus / JavDB 找到系列「{series_name}」的完整作品列表（可能该站点未建系列页或需要代理）",
                "series_name": series_name,
                "items": [],
            }

        if download_covers_dir:
            await _download_catalog_covers(http, entries, download_covers_dir, series_url)

    return {
        "ok": True,
        "series_name": series_name,
        "series_url": series_url,
        "source": source,
        "items": [e.to_dict() for e in entries],
    }
