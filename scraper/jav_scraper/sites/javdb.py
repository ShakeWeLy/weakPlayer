"""JavDB (javdb.com) site scraper.

Strong Chinese titles, accurate ratings, complete cast lists, tags, and magnets.
Supports user-provided session cookies via ``ScraperConfig.sites['javdb'].cookies``.
"""

from __future__ import annotations

import logging
import re
from urllib.parse import quote

from ..base import (
    BaseSiteScraper,
    dedupe_preserve_order,
    extract_float,
    extract_int,
    normalize_date,
    normalize_url,
    parse_html,
    register_site,
    run_site_parse_data,
    xpath_first,
    xpath_list,
)
from ..config import ScraperConfig
from ..exceptions import MovieNotFound, SiteBlocked
from ..models import MovieInfo, NumberType, ParsedNumber

logger = logging.getLogger("jav_scraper.sites.javdb")


@register_site
class JavDBScraper(BaseSiteScraper):
    name = "javdb"
    base_url = "https://javdb.com"
    mirrors: tuple[str, ...] = ()
    default_cookies = {
        "over18": "1",
        "locale": "zh",
    }
    default_headers = {
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.6",
    }
    supported_types = (
        NumberType.CENSORED,
        NumberType.CID,
        NumberType.AMATEUR,
        NumberType.UNCENSORED,
        NumberType.FC2,
    )

    @staticmethod
    def _is_login_wall(html_text: str) -> bool:
        low = html_text[:6000].lower()
        return "/login" in low and ("請先登入" in html_text or "请先登录" in html_text or "sign in" in low)

    @staticmethod
    def _clean_number_key(text: str) -> str:
        return re.sub(r"[^A-Za-z0-9]", "", text).upper()

    async def _search_detail_url(self, base: str, parsed: ParsedNumber) -> str | None:
        query = quote(parsed.number)
        search_url = f"{base}/search?q={query}&f=all"
        resp = await self.get(search_url, allow_404=True)
        if resp.status_code == 404:
            return None
        if self._is_login_wall(resp.text):
            raise SiteBlocked(
                self.name,
                "Login required by JavDB (supply session cookie in config.sites['javdb'].cookies)",
                status_code=resp.status_code,
                url=str(resp.url),
            )

        tree = parse_html(resp.text, site=self.name, url=str(resp.url))
        target_key = self._clean_number_key(parsed.number)

        items = tree.xpath("//div[contains(@class, 'movie-list')]//a[contains(@class, 'box')]")
        fallback_href: str | None = None
        for item in items:
            href = xpath_first(item, "./@href")
            uid = xpath_first(item, ".//div[contains(@class, 'video-title')]/strong")
            if not href:
                continue
            if fallback_href is None:
                fallback_href = href
            if uid and self._clean_number_key(uid) == target_key:
                return normalize_url(href, base)

        return normalize_url(fallback_href, base) if fallback_href else None

    async def fetch_movie(self, parsed: ParsedNumber) -> MovieInfo | None:
        last_exc: Exception | None = None
        for base in self.active_base_urls:
            try:
                detail_url = await self._search_detail_url(base, parsed)
                if not detail_url:
                    continue
                resp = await self.get(detail_url, allow_404=True)
                if resp.status_code == 404:
                    continue
                if self._is_login_wall(resp.text):
                    raise SiteBlocked(
                        self.name,
                        "Detail page requires JavDB login cookie",
                        status_code=resp.status_code,
                        url=detail_url,
                    )
                movie = self.parse_detail_html(resp.text, parsed.number, str(resp.url), parsed.uncensored)
                if movie:
                    return movie
            except SiteBlocked as exc:
                last_exc = exc
                logger.warning("[%s] Mirror %s blocked: %s", self.name, base, exc)
                continue

        if last_exc:
            raise last_exc
        raise MovieNotFound(self.name, parsed.number)

    def parse_detail_html(
        self,
        html_text: str,
        number: str,
        url: str,
        default_uncensored: bool = False,
    ) -> MovieInfo | None:
        """Parse a JavDB detail page HTML into ``MovieInfo``."""
        tree = parse_html(html_text, site=self.name, url=url)

        title = xpath_first(
            tree,
            "//h2[contains(@class, 'title')]//strong[contains(@class, 'current-title')] | "
            "//h2[contains(@class, 'title')]/strong[last()]",
        )
        origin_title = xpath_first(
            tree,
            "//h2[contains(@class, 'title')]//span[contains(@class, 'origin-title')]",
        )
        if not title:
            return None

        # Strip leading number prefix if duplicated inside title
        title = re.sub(rf"^{re.escape(number)}\s+", "", title, flags=re.IGNORECASE).strip()

        cover = normalize_url(
            xpath_first(
                tree,
                "//img[contains(@class, 'video-cover')]/@src | "
                "//a[contains(@class, 'video-cover')]/@href | "
                "//meta[@property='og:image']/@content",
            ),
            url,
        )

        # Panel metadata blocks
        def _panel_text(labels: tuple[str, ...]) -> str | None:
            for lbl in labels:
                val = xpath_first(
                    tree,
                    f"//nav[contains(@class,'movie-panel-info')]//div[contains(@class,'panel-block')]"
                    f"[strong[contains(normalize-space(.), '{lbl}')]]/span[@class='value']",
                )
                if val and val != "N/A":
                    return val
            return None

        def _panel_links(labels: tuple[str, ...]) -> list[str]:
            for lbl in labels:
                vals = xpath_list(
                    tree,
                    f"//nav[contains(@class,'movie-panel-info')]//div[contains(@class,'panel-block')]"
                    f"[strong[contains(normalize-space(.), '{lbl}')]]/span[@class='value']//a",
                )
                if vals:
                    return vals
            return []

        release_date = normalize_date(_panel_text(("日期", "Released")))
        runtime = extract_int(_panel_text(("時長", "时长", "Duration")))
        director = _panel_text(("導演", "导演", "Director"))
        studio = _panel_text(("片商", "Maker"))
        publisher = _panel_text(("發行", "发行", "Publisher"))
        series = _panel_text(("系列", "Series"))
        genres = _panel_links(("類別", "类别", "Tags"))

        # Actors (filter female actors when symbol ♀ is present; otherwise include all)
        actor_block = tree.xpath(
            "//nav[contains(@class,'movie-panel-info')]//div[contains(@class,'panel-block')]"
            "[strong[contains(normalize-space(.), '演員') or contains(normalize-space(.), '演员') or contains(normalize-space(.), 'Actor')]]/span[@class='value']"
        )
        actors: list[str] = []
        if actor_block:
            female_links = (
                actor_block[0].xpath("./a[contains(@class, 'actor-female')]")
                or actor_block[0].xpath("./a[following-sibling::strong[1][contains(@class,'female')]]")
            )
            chosen = female_links or actor_block[0].xpath("./a")
            actors = dedupe_preserve_order(
                t for el in chosen if (t := (el.text_content() or "").strip()) and t != "N/A"
            )

        # Score: e.g. "4.35分, 由1234人評價"
        score_text = _panel_text(("評分", "评分", "Rating"))
        score = extract_float(score_text)

        # Preview images & trailer
        raw_pics = tree.xpath(
            "//div[contains(@class, 'preview-images')]//a[contains(@class, 'tile-item')]/@href | "
            "//div[contains(@class, 'preview-images')]//img/@src"
        )
        preview_pics = dedupe_preserve_order(
            u for raw in raw_pics if (u := normalize_url(str(raw), url))
        )
        preview_video = normalize_url(
            xpath_first(tree, "//video[@id='preview-video']/source/@src | //video/@src"),
            url,
        )

        # Magnets
        magnets = dedupe_preserve_order(
            str(m).strip()
            for m in tree.xpath("//div[@id='magnets-content']//a[starts-with(@href, 'magnet:')]/@href")
        )

        # Uncensored indicator (exclude "無碼破解" / "无码破解" leak tags on censored releases)
        uncensored = default_uncensored or any(
            g.strip().lower() in ("無碼", "无码", "uncensored") for g in genres
        )

        return MovieInfo(
            number=number,
            title=title,
            origin_title=origin_title,
            cover=cover,
            actors=actors,
            director=director,
            studio=studio,
            publisher=publisher,
            series=series,
            genres=genres,
            runtime=runtime,
            release_date=release_date,
            score=score,
            preview_pics=preview_pics,
            preview_video=preview_video,
            magnet=magnets[0] if magnets else None,
            magnets=magnets,
            source=self.name,
            uncensored=uncensored,
            url=url,
        )


def parse_data(number: str, config: ScraperConfig | None = None) -> MovieInfo | None:
    """Unified site-level entry point for JavDB."""
    return run_site_parse_data(JavDBScraper, number, config=config)
