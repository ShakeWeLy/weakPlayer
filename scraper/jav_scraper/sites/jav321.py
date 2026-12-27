"""JAV321 (jav321.com) site scraper.

DMM mirror with high-resolution covers, Japanese plots, preview images, and trailer URLs.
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
from ..exceptions import MovieNotFound
from ..models import MovieInfo, NumberType, ParsedNumber

logger = logging.getLogger("jav_scraper.sites.jav321")


@register_site
class Jav321Scraper(BaseSiteScraper):
    name = "jav321"
    base_url = "https://www.jav321.com"
    default_headers = {
        "Referer": "https://www.jav321.com/",
    }
    supported_types = (
        NumberType.CENSORED,
        NumberType.CID,
        NumberType.AMATEUR,
    )

    async def fetch_movie(self, parsed: ParsedNumber) -> MovieInfo | None:
        base = self.active_base_urls[0]
        search_url = f"{base}/search"
        resp = await self.post(search_url, data={"sn": parsed.number}, allow_404=True)
        if resp.status_code == 404 or "/video/" not in str(resp.url):
            raise MovieNotFound(self.name, parsed.number, url=str(resp.url))

        movie = self.parse_detail_html(resp.text, parsed.number, str(resp.url))
        if not movie:
            raise MovieNotFound(self.name, parsed.number, url=str(resp.url))
        return movie

    def parse_detail_html(self, html_text: str, number: str, url: str) -> MovieInfo | None:
        """Parse a JAV321 video detail HTML page into ``MovieInfo``."""
        tree = parse_html(html_text, site=self.name, url=url)

        # Use direct text node first so trailing <small> number/actor suffix is excluded
        title = (
            xpath_first(tree, "//div[@class='panel-heading']/h3/text()")
            or xpath_first(tree, "//div[@class='panel-heading']/h3")
        )
        if not title:
            return None

        # Cover image (prefer full landscape `pl.jpg` or first preview image)
        poster = normalize_url(
            xpath_first(tree, "//div[@class='panel-body']//img[@class='img-responsive']/@src"),
            url,
        )
        cover = re.sub(r"ps\.jpg$", "pl.jpg", poster) if poster else None

        info_text = tree.xpath("string(//div[@class='col-md-9'])") or ""

        def _regex_field(label: str) -> str | None:
            m = re.search(rf"{label}\s*[:：]\s*([^\n\r<]+)", info_text)
            return clean_text(m.group(1)) if m else None

        actors = xpath_list(tree, "//div[@class='col-md-9']//a[contains(@href, '/star/')]")
        genres = xpath_list(tree, "//div[@class='col-md-9']//a[contains(@href, '/genre/')]")
        studio = xpath_first(tree, "//div[@class='col-md-9']//a[contains(@href, '/company/')]")
        series = xpath_first(tree, "//div[@class='col-md-9']//a[contains(@href, '/series/')]")
        release_date = normalize_date(_regex_field("发行日期") or _regex_field("配信開始日"))
        runtime = extract_int(_regex_field("播放时长") or _regex_field("収録時間"))
        score = extract_float(_regex_field("平均评分") or _regex_field("評価"))

        plot = xpath_first(
            tree,
            "//div[@class='panel-body']/div[@class='row'][last()]/div[@class='col-md-12']",
        )

        preview_pics = dedupe_preserve_order(
            u
            for raw in tree.xpath("//div[@class='col-xs-12 col-md-12']//img/@src")
            if (u := normalize_url(str(raw), url))
        )
        if not cover and preview_pics:
            cover = preview_pics[0]

        preview_video = normalize_url(
            xpath_first(tree, "//video[@id='vjs_sample_player']/source/@src | //video/source/@src"),
            url,
        )

        return MovieInfo(
            number=number,
            title=title,
            origin_title=title,
            cover=cover,
            poster=poster,
            plot=clean_text(plot),
            actors=actors,
            studio=studio,
            series=series,
            genres=genres,
            runtime=runtime,
            release_date=release_date,
            score=score,
            preview_pics=preview_pics,
            preview_video=preview_video,
            source=self.name,
            uncensored=False,
            url=url,
        )


def parse_data(number: str, config: ScraperConfig | None = None) -> MovieInfo | None:
    """Unified site-level entry point for JAV321."""
    return run_site_parse_data(Jav321Scraper, number, config=config)
