"""MGStage (mgstage.com) site scraper.

Priority source for amateur series (SIRO, 200GANA, 259LUXU, 300MIUM, etc.) with HD covers and full Japanese plots.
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

logger = logging.getLogger("jav_scraper.sites.mgstage")


@register_site
class MGStageScraper(BaseSiteScraper):
    name = "mgstage"
    base_url = "https://www.mgstage.com"
    default_cookies = {
        "adc": "1",
    }
    default_headers = {
        "Accept-Language": "ja,en-US;q=0.8,en;q=0.6",
        "Referer": "https://www.mgstage.com/",
    }
    supported_types = (
        NumberType.AMATEUR,
        NumberType.CENSORED,
        NumberType.CID,
    )

    async def fetch_movie(self, parsed: ParsedNumber) -> MovieInfo | None:
        base = self.active_base_urls[0]
        detail_url = f"{base}/product/product_detail/{parsed.number}/"
        resp = await self.get(detail_url, allow_404=True)
        if resp.status_code == 404:
            raise MovieNotFound(self.name, parsed.number, url=detail_url)

        movie = self.parse_detail_html(resp.text, parsed.number, str(resp.url))
        if not movie:
            raise MovieNotFound(self.name, parsed.number, url=str(resp.url))
        return movie

    def parse_detail_html(self, html_text: str, number: str, url: str) -> MovieInfo | None:
        """Parse an MGStage product detail HTML page into ``MovieInfo``."""
        tree = parse_html(html_text, site=self.name, url=url)

        title = xpath_first(tree, "//h1[@class='tag'] | //div[@class='common_detail_cover']//h1")
        if not title:
            return None

        cover = normalize_url(
            xpath_first(
                tree,
                "//a[@id='EnlargeImage']/@href | "
                "//div[@class='detail_photo']//img/@src",
            ),
            url,
        )
        poster = cover.replace("pb_e_", "pf_o1_") if cover and "pb_e_" in cover else None

        plot = xpath_first(
            tree,
            "//p[@class='txt introduction'] | //div[@id='introduction']//p",
        )

        def _table_val(label: str) -> str | None:
            return xpath_first(
                tree,
                f"//table[@class='detail_data']//tr[th[contains(normalize-space(.), '{label}')]]/td",
            )

        def _table_links(label: str) -> list[str]:
            return xpath_list(
                tree,
                f"//table[@class='detail_data']//tr[th[contains(normalize-space(.), '{label}')]]/td//a",
            )

        actors = _table_links("出演")
        if not actors:
            raw_actor = _table_val("出演")
            if raw_actor:
                actors = [a.strip() for a in raw_actor.split() if a.strip()]

        studio = _table_val("メーカー")
        publisher = _table_val("レーベル")
        series = _table_val("シリーズ")
        runtime = extract_int(_table_val("収録時間"))
        release_date = normalize_date(_table_val("配信開始日") or _table_val("商品発売日"))
        genres = _table_links("ジャンル")

        score_text = xpath_first(tree, "//td[@class='review']//span | //div[@class='review']//strong")
        score = extract_float(score_text)

        preview_pics = dedupe_preserve_order(
            u
            for raw in tree.xpath("//dl[@id='sample-photo']//a[@class='sample_image']/@href | //dl[@id='sample-photo']//img/@src")
            if (u := normalize_url(str(raw), url))
        )

        preview_video: str | None = None
        m_vid = re.search(r"https?://[^\"'\\]+\.mp4", html_text)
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
            studio=studio,
            publisher=publisher,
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
    """Unified site-level entry point for MGStage."""
    return run_site_parse_data(MGStageScraper, number, config=config)
