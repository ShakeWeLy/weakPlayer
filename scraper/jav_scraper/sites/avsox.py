"""AVSOX site scraper.

Supplement source focused on uncensored and FC2 releases.
"""

from __future__ import annotations

import logging
import re
from urllib.parse import quote

from ..base import (
    BaseSiteScraper,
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

logger = logging.getLogger("jav_scraper.sites.avsox")


@register_site
class AvsoxScraper(BaseSiteScraper):
    name = "avsox"
    base_url = "https://avsox.click"
    mirrors = (
        "https://avsox.website",
        "https://avsox.host",
    )
    supported_types = (
        NumberType.UNCENSORED,
        NumberType.FC2,
    )

    @staticmethod
    def _clean_key(val: str) -> str:
        return re.sub(r"[^A-Za-z0-9]", "", val).upper()

    async def fetch_movie(self, parsed: ParsedNumber) -> MovieInfo | None:
        last_exc: Exception | None = None
        target_key = self._clean_key(parsed.number)
        query = parsed.digits if parsed.number_type == NumberType.FC2 else parsed.number

        for base in self.active_base_urls:
            search_url = f"{base}/cn/search/{quote(query)}"
            try:
                resp = await self.get(search_url, allow_404=True)
                if resp.status_code == 404:
                    continue
                tree = parse_html(resp.text, site=self.name, url=str(resp.url))
                detail_url: str | None = None
                for box in tree.xpath("//a[contains(@class, 'movie-box')]"):
                    href = xpath_first(box, "./@href")
                    code = xpath_first(box, ".//date[1]")
                    if not href:
                        continue
                    if code and (
                        self._clean_key(code) == target_key
                        or (parsed.number_type == NumberType.FC2 and parsed.digits in code)
                    ):
                        detail_url = normalize_url(href, base)
                        break

                if not detail_url:
                    continue

                detail_resp = await self.get(detail_url, allow_404=True)
                if detail_resp.status_code == 200:
                    movie = self.parse_detail_html(detail_resp.text, parsed.number, str(detail_resp.url))
                    if movie:
                        return movie
            except (SiteBlocked, NetworkError) as exc:
                last_exc = exc
                logger.warning("[%s] Mirror %s failed: %s", self.name, base, exc)
                continue

        if last_exc:
            raise last_exc
        raise MovieNotFound(self.name, parsed.number)

    def parse_detail_html(self, html_text: str, number: str, url: str) -> MovieInfo | None:
        """Parse an AVSOX detail page HTML into ``MovieInfo``."""
        tree = parse_html(html_text, site=self.name, url=url)

        title = xpath_first(tree, "//div[contains(@class, 'container')]/h3 | //h3")
        if not title:
            return None
        title = re.sub(rf"^{re.escape(number)}\s+", "", title, flags=re.IGNORECASE).strip()

        cover = normalize_url(
            xpath_first(tree, "//a[contains(@class, 'bigImage')]/@href | //a[contains(@class, 'bigImage')]/img/@src"),
            url,
        )

        def _info_text(labels: tuple[str, ...]) -> str | None:
            for lbl in labels:
                p_nodes = tree.xpath(
                    f"//div[contains(@class,'info')]//p[span[contains(@class,'header') and contains(normalize-space(.), '{lbl}')]]"
                )
                if p_nodes:
                    full = (p_nodes[0].text_content() or "").strip()
                    after = full.split(":", 1)[-1].split("：", 1)[-1].strip()
                    if after:
                        return after
            return None

        release_date = normalize_date(_info_text(("发行时间", "發行時間")))
        runtime = extract_int(_info_text(("长度", "長度")))
        studio = xpath_first(tree, "//div[contains(@class,'info')]//p[span[contains(.,'制作商') or contains(.,'製作商')]]/following-sibling::p[1]/a")
        series = xpath_first(tree, "//div[contains(@class,'info')]//p[span[contains(.,'系列')]]/following-sibling::p[1]/a")
        genres = xpath_list(tree, "//div[contains(@class,'info')]//span[@class='genre']/a")

        actors: list[str] = []
        actors_photo: dict[str, str] = {}
        for box in tree.xpath("//div[@id='avatar-waterfall']//a[@class='avatar-box']"):
            name = xpath_first(box, ".//span")
            photo = normalize_url(xpath_first(box, ".//img/@src"), url)
            if name and name not in actors:
                actors.append(name)
            if name and photo and "nowprinting" not in photo.lower():
                actors_photo[name] = photo

        return MovieInfo(
            number=number,
            title=title,
            cover=cover,
            actors=actors,
            actors_photo=actors_photo,
            studio=studio,
            series=series,
            genres=genres,
            runtime=runtime,
            release_date=release_date,
            source=self.name,
            uncensored=True,
            url=url,
        )


def parse_data(number: str, config: ScraperConfig | None = None) -> MovieInfo | None:
    """Unified site-level entry point for AVSOX."""
    return run_site_parse_data(AvsoxScraper, number, config=config)
