"""JavLibrary (javlibrary.com) site scraper.

Authoritative user ratings (10-point scale) and curated Chinese/Japanese metadata.
"""

from __future__ import annotations

import logging
import re
from urllib.parse import quote

from ..base import (
    BaseSiteScraper,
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

logger = logging.getLogger("jav_scraper.sites.javlibrary")


@register_site
class JavLibraryScraper(BaseSiteScraper):
    name = "javlibrary"
    base_url = "https://www.javlibrary.com/cn"
    mirrors = (
        "https://www.javlibrary.com/tw",
        "https://www.javlibrary.com/ja",
    )
    default_cookies = {
        "over18": "18",
    }
    supported_types = (
        NumberType.CENSORED,
        NumberType.CID,
    )

    async def fetch_movie(self, parsed: ParsedNumber) -> MovieInfo | None:
        last_exc: Exception | None = None
        for base in self.active_base_urls:
            search_url = f"{base}/vl_searchbyid.php?keyword={quote(parsed.number)}"
            try:
                resp = await self.get(search_url, allow_404=True)
                if resp.status_code == 404:
                    continue
                # JavLibrary redirects directly to detail page `?v=...` when exact match exists
                if "?v=" in str(resp.url):
                    movie = self.parse_detail_html(resp.text, parsed.number, str(resp.url))
                    if movie:
                        return movie
                    continue

                # Otherwise pick exact match from search results list
                tree = parse_html(resp.text, site=self.name, url=str(resp.url))
                target_upper = parsed.number.upper()
                detail_href: str | None = None
                for video in tree.xpath("//div[@class='videos']//div[@class='video']/a"):
                    vid_id = xpath_first(video, ".//div[@class='id']")
                    href = xpath_first(video, "./@href")
                    if vid_id and vid_id.upper() == target_upper and href:
                        detail_href = normalize_url(href, str(resp.url))
                        break
                if not detail_href:
                    continue

                detail_resp = await self.get(detail_href, allow_404=True)
                if detail_resp.status_code == 200:
                    movie = self.parse_detail_html(detail_resp.text, parsed.number, str(detail_resp.url))
                    if movie:
                        return movie
            except SiteBlocked as exc:
                last_exc = exc
                continue

        if last_exc:
            raise last_exc
        raise MovieNotFound(self.name, parsed.number)

    def parse_detail_html(self, html_text: str, number: str, url: str) -> MovieInfo | None:
        """Parse a JavLibrary detail page HTML into ``MovieInfo``."""
        tree = parse_html(html_text, site=self.name, url=url)

        title = xpath_first(tree, "//div[@id='video_title']//h3/a | //h3[@class='post-title']/a")
        if not title:
            return None
        title = re.sub(rf"^{re.escape(number)}\s+", "", title, flags=re.IGNORECASE).strip()

        cover = normalize_url(xpath_first(tree, "//img[@id='video_jacket_img']/@src"), url)
        release_date = normalize_date(xpath_first(tree, "//div[@id='video_date']//td[@class='text']"))
        runtime = extract_int(xpath_first(tree, "//div[@id='video_length']//span[@class='text']"))
        director = xpath_first(tree, "//div[@id='video_director']//span[@class='director']/a")
        studio = xpath_first(tree, "//div[@id='video_maker']//span[@class='maker']/a")
        publisher = xpath_first(tree, "//div[@id='video_label']//span[@class='label']/a")
        score = extract_float(xpath_first(tree, "//div[@id='video_review']//span[@class='score']"))

        genres = xpath_list(tree, "//div[@id='video_genres']//span[@class='genre']/a")
        actors = xpath_list(tree, "//div[@id='video_cast']//span[@class='star']/a")

        return MovieInfo(
            number=number,
            title=title,
            cover=cover,
            actors=actors,
            director=director,
            studio=studio,
            publisher=publisher,
            genres=genres,
            runtime=runtime,
            release_date=release_date,
            score=score,
            source=self.name,
            uncensored=False,
            url=url,
        )


def parse_data(number: str, config: ScraperConfig | None = None) -> MovieInfo | None:
    """Unified site-level entry point for JavLibrary."""
    return run_site_parse_data(JavLibraryScraper, number, config=config)
