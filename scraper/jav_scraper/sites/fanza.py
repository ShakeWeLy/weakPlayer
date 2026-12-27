"""FANZA / DMM (dmm.co.jp) site scraper.

Authoritative Japanese source: highest-resolution watermark-free covers, full
Japanese plot descriptions, preview images, and trailer URLs.
"""

from __future__ import annotations

import logging
import re
from urllib.parse import quote

from ..base import (
    BaseSiteScraper,
    clean_text,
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

logger = logging.getLogger("jav_scraper.sites.fanza")


@register_site
class FanzaScraper(BaseSiteScraper):
    name = "fanza"
    base_url = "https://www.dmm.co.jp"
    default_cookies = {
        "age_check_done": "1",
    }
    default_headers = {
        "Accept-Language": "ja,en-US;q=0.8,en;q=0.6",
        "Referer": "https://www.dmm.co.jp/digital/videoa/",
    }
    supported_types = (
        NumberType.CENSORED,
        NumberType.CID,
        NumberType.AMATEUR,
    )

    # Candidate detail URL templates (digital videoa first, then mono dvd)
    _DETAIL_TEMPLATES: tuple[str, ...] = (
        "{base}/digital/videoa/-/detail/=/cid={cid}/",
        "{base}/mono/dvd/-/detail/=/cid={cid}/",
    )

    @staticmethod
    def _upgrade_preview_url(url: str) -> str:
        """Upgrade FANZA thumbnail URL `xxx-1.jpg` -> HD `xxxjp-1.jpg`."""
        if "jp-" in url:
            return url
        return re.sub(r"-(\d+\.jpg)$", r"jp-\1", url)

    @staticmethod
    def _derive_cover_and_poster(raw_cover: str | None) -> tuple[str | None, str | None]:
        """Given a FANZA image URL (ps.jpg or pl.jpg), return (hd_cover_pl, poster_ps)."""
        if not raw_cover:
            return None, None
        cover = re.sub(r"p[st]\.jpg$", "pl.jpg", raw_cover)
        poster = re.sub(r"pl\.jpg$", "ps.jpg", cover)
        return cover, poster

    async def _search_detail_url(self, parsed: ParsedNumber) -> str | None:
        """Fallback search on FANZA when direct CID templates do not match."""
        base = self.active_base_urls[0]
        query = quote(parsed.number)
        search_url = f"{base}/search/=/searchstr={query}/"
        resp = await self.get(search_url, allow_404=True)
        if resp.status_code == 404:
            return None

        tree = parse_html(resp.text, site=self.name, url=str(resp.url))
        links = tree.xpath(
            "//ul[@id='list']//p[@class='tmb']/a/@href | "
            "//a[contains(@href, '/detail/=/cid=')]/@href"
        )
        prefix_digits = f"{parsed.prefix.lower()}{parsed.digits.lstrip('0')}"
        for href in links:
            full = normalize_url(str(href), base)
            if not full:
                continue
            low = full.lower()
            if "/detail/=/cid=" in low and (
                any(cid in low for cid in parsed.cid_candidates) or prefix_digits in low
            ):
                return full
        return normalize_url(str(links[0]), base) if links else None

    async def fetch_movie(self, parsed: ParsedNumber) -> MovieInfo | None:
        base = self.active_base_urls[0]

        # 1. Try direct CID URLs first (fastest path)
        for cid in parsed.cid_candidates:
            for tmpl in self._DETAIL_TEMPLATES:
                url = tmpl.format(base=base, cid=cid)
                resp = await self.get(url, allow_404=True)
                final_url = str(resp.url)
                if "not-available-in-your-region" in final_url or "/age_check/" in final_url:
                    raise SiteBlocked(
                        self.name,
                        "FANZA region/age-check redirect (use a Japan proxy)",
                        status_code=resp.status_code,
                        url=final_url,
                    )
                if resp.status_code == 200 and "/detail/=/cid=" in final_url:
                    movie = self.parse_detail_html(resp.text, parsed.number, final_url)
                    if movie:
                        return movie

        # 2. Fallback to FANZA search
        detail_url = await self._search_detail_url(parsed)
        if not detail_url:
            raise MovieNotFound(self.name, parsed.number)

        resp = await self.get(detail_url, allow_404=True)
        if resp.status_code == 404:
            raise MovieNotFound(self.name, parsed.number, url=detail_url)

        movie = self.parse_detail_html(resp.text, parsed.number, str(resp.url))
        if not movie:
            raise MovieNotFound(self.name, parsed.number, url=detail_url)
        return movie

    def parse_detail_html(self, html_text: str, number: str, url: str) -> MovieInfo | None:
        """Parse a FANZA detail page HTML string into ``MovieInfo``."""
        tree = parse_html(html_text, site=self.name, url=url)

        title = xpath_first(tree, "//h1[@id='title'] | //h1[contains(@class, 'item')]")
        if not title:
            return None

        # Cover & poster
        raw_cover = xpath_first(
            tree,
            "//a[@name='package-image']/@href | "
            "//div[@id='sample-video']//a/@href | "
            "//div[@id='sample-video']//img/@src | "
            "//meta[@property='og:image']/@content",
        )
        raw_cover = normalize_url(raw_cover, url)
        cover, poster = self._derive_cover_and_poster(raw_cover)

        # Plot / description
        plot = xpath_first(
            tree,
            "//div[contains(@class, 'mg-b20') and contains(@class, 'lh4')]//p | "
            "//div[contains(@class, 'mg-b20') and contains(@class, 'lh4')] | "
            "//p[@class='mg-b20']",
        )

        # Metadata table rows (`<table class="mg-b20">`)
        def _table_value(label: str) -> str | None:
            return xpath_first(
                tree,
                f"//table[contains(@class,'mg-b20')]//tr[td[contains(normalize-space(.), '{label}')]]/td[2]",
            )

        def _table_links(label: str) -> list[str]:
            items = xpath_list(
                tree,
                f"//table[contains(@class,'mg-b20')]//tr[td[contains(normalize-space(.), '{label}')]]/td[2]//a",
            )
            return [x for x in items if x != "----"]

        release_raw = _table_value("配信開始日") or _table_value("発売日")
        runtime_raw = _table_value("収録時間")
        director = _table_value("監督")
        series = _table_value("シリーズ")
        studio = _table_value("メーカー")
        publisher = _table_value("レーベル")

        actors = xpath_list(tree, "//span[@id='performer']//a") or _table_links("出演者")
        genres = _table_links("ジャンル")

        # Clean placeholder dashes
        def _clean_dash(val: str | None) -> str | None:
            return None if not val or val == "----" else val

        # Rating (FANZA uses 0-5 scale, e.g., "4.5" or image `45.gif`)
        score_text = xpath_first(
            tree,
            "//p[contains(@class, 'd-review__average')]//strong | "
            "//div[contains(@class, 'review')]//span[contains(@class, 'average')]",
        )
        score = extract_float(score_text)

        # Preview pictures
        raw_thumbs = tree.xpath(
            "//div[@id='sample-image-block']//a/@href | "
            "//div[@id='sample-image-block']//img/@data-lazy | "
            "//div[@id='sample-image-block']//img/@src"
        )
        preview_pics = dedupe_preserve_order(
            self._upgrade_preview_url(u)
            for raw in raw_thumbs
            if (u := normalize_url(str(raw), url)) and not u.endswith("now_printing.jpg")
        )

        # Preview video (if embedded in page data/onclick)
        preview_video: str | None = None
        m_vid = re.search(r"https?://[^\"'\\]+\.(?:mp4|m3u8)", html_text)
        if m_vid:
            preview_video = m_vid.group(0)

        return MovieInfo(
            number=number,
            title=title,
            origin_title=title,
            cover=cover,
            poster=poster,
            plot=clean_text(plot),
            actors=actors,
            director=_clean_dash(director),
            studio=_clean_dash(studio),
            publisher=_clean_dash(publisher),
            series=_clean_dash(series),
            genres=genres,
            runtime=extract_int(runtime_raw),
            release_date=normalize_date(release_raw),
            score=score,
            preview_pics=preview_pics,
            preview_video=preview_video,
            source=self.name,
            uncensored=False,
            url=url,
        )


def parse_data(number: str, config: ScraperConfig | None = None) -> MovieInfo | None:
    """Unified site-level entry point for FANZA / DMM."""
    return run_site_parse_data(FanzaScraper, number, config=config)
