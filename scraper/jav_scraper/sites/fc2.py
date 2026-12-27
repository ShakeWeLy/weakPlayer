"""FC2 / FC2PPVDB site scraper.

Dedicated scraper for ``FC2-PPV-xxxxxxx`` numbers, querying FC2 Contents Market
first and falling back to FC2PPVDB for archived/delisted videos.
"""

from __future__ import annotations

import logging
import re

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
from ..exceptions import MovieNotFound, NetworkError, SiteBlocked
from ..models import MovieInfo, NumberType, ParsedNumber

logger = logging.getLogger("jav_scraper.sites.fc2")


@register_site
class FC2Scraper(BaseSiteScraper):
    name = "fc2"
    base_url = "https://adult.contents.fc2.com"
    mirrors = ("https://fc2ppvdb.com",)
    default_headers = {
        "Accept-Language": "ja,zh-CN;q=0.8,en;q=0.6",
    }
    supported_types = (NumberType.FC2,)

    @staticmethod
    def _parse_hhmmss_minutes(text: str | None) -> int | None:
        """Convert duration like '01:12:30' or '45:20' or '45分' into integer minutes."""
        if not text:
            return None
        parts = re.findall(r"\d+", text)
        if ":" in text and len(parts) == 3:
            h, m, _ = map(int, parts)
            return h * 60 + m
        if ":" in text and len(parts) == 2:
            m, _ = map(int, parts)
            return m
        return extract_int(text)

    async def fetch_movie(self, parsed: ParsedNumber) -> MovieInfo | None:
        fc2_id = parsed.digits
        last_exc: Exception | None = None

        # 1. Official FC2 Adult Contents Market
        fc2_url = f"{self.active_base_urls[0]}/article/{fc2_id}/"
        try:
            resp = await self.get(fc2_url, allow_404=True)
            if resp.status_code == 200 and "お探しの商品が見つかりません" not in resp.text:
                movie = self.parse_fc2_html(resp.text, parsed.number, str(resp.url))
                if movie:
                    return movie
        except (SiteBlocked, NetworkError) as exc:
            last_exc = exc
            logger.warning("[%s] Official FC2 failed: %s", self.name, exc)

        # 2. Fallback to FC2PPVDB
        ppvdb_base = self.mirrors[0]
        ppvdb_url = f"{ppvdb_base}/articles/{fc2_id}"
        try:
            resp = await self.get(ppvdb_url, allow_404=True)
            if resp.status_code == 200:
                movie = self.parse_fc2ppvdb_html(resp.text, parsed.number, str(resp.url))
                if movie:
                    return movie
        except (SiteBlocked, NetworkError) as exc:
            last_exc = exc
            logger.warning("[%s] FC2PPVDB failed: %s", self.name, exc)

        if last_exc:
            raise last_exc
        raise MovieNotFound(self.name, parsed.number)

    def parse_fc2_html(self, html_text: str, number: str, url: str) -> MovieInfo | None:
        """Parse an official ``adult.contents.fc2.com/article/{id}/`` page."""
        tree = parse_html(html_text, site=self.name, url=url)

        title = xpath_first(
            tree,
            "//div[@class='items_article_headerInfo']/h3 | //meta[@property='og:title']/@content",
        )
        if not title:
            return None

        cover = normalize_url(
            xpath_first(
                tree,
                "//div[@class='items_article_MainitemThumb']//img/@src | "
                "//meta[@property='og:image']/@content",
            ),
            url,
        )

        seller = xpath_first(
            tree,
            "//div[@class='items_article_headerInfo']//li[contains(., 'by')]/a | "
            "//a[contains(@href, '/users/')]",
        )
        release_date = normalize_date(
            xpath_first(tree, "//div[@class='items_article_Releasedate']/p")
        )
        runtime = self._parse_hhmmss_minutes(
            xpath_first(tree, "//p[@class='items_article_info']")
        )
        genres = xpath_list(tree, "//section[@class='items_article_TagArea']//a[@class='tag tagTag']")
        score = extract_float(
            xpath_first(tree, "//a[@class='items_article_Stars']//span | //span[@class='items_article_Rate']")
        )
        plot = xpath_first(tree, "//section[@class='items_article_Explain']//p | //meta[@name='description']/@content")

        preview_pics = dedupe_preserve_order(
            u
            for raw in tree.xpath("//ul[@data-feed='sample-images']//a/@href | //ul[@data-feed='sample-images']//img/@src")
            if (u := normalize_url(str(raw), url))
        )

        return MovieInfo(
            number=number,
            title=title,
            origin_title=title,
            cover=cover,
            plot=clean_text(plot),
            studio=seller,
            publisher="FC2-PPV",
            genres=genres,
            runtime=runtime,
            release_date=release_date,
            score=score,
            preview_pics=preview_pics,
            source=self.name,
            uncensored=True,
            url=url,
        )

    def parse_fc2ppvdb_html(self, html_text: str, number: str, url: str) -> MovieInfo | None:
        """Parse an ``fc2ppvdb.com/articles/{id}`` fallback page."""
        tree = parse_html(html_text, site=self.name, url=url)

        title = xpath_first(tree, "//h2/a | //h1 | //title")
        if not title:
            return None

        cover = normalize_url(
            xpath_first(tree, "//img[contains(@class, 'object-cover')]/@src | //meta[@property='og:image']/@content"),
            url,
        )
        actors = xpath_list(tree, "//div[contains(., '女優')]//a[contains(@href, '/actresses/')]")
        seller = xpath_first(tree, "//div[contains(., '販売者')]//a")
        genres = xpath_list(tree, "//a[contains(@href, '/tags/')]")
        release_date = normalize_date(
            xpath_first(tree, "//div[contains(., '販売日')]/span | //div[contains(., '販売日')]")
        )
        runtime = self._parse_hhmmss_minutes(
            xpath_first(tree, "//div[contains(., '収録時間')]/span | //div[contains(., '収録時間')]")
        )

        return MovieInfo(
            number=number,
            title=title,
            origin_title=title,
            cover=cover,
            actors=actors,
            studio=seller,
            publisher="FC2-PPV",
            genres=genres,
            runtime=runtime,
            release_date=release_date,
            source=self.name,
            uncensored=True,
            url=url,
        )


def parse_data(number: str, config: ScraperConfig | None = None) -> MovieInfo | None:
    """Unified site-level entry point for FC2 / FC2PPVDB."""
    return run_site_parse_data(FC2Scraper, number, config=config)
