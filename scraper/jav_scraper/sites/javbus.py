"""JavBus (javbus.com and mirrors) site scraper.

Fast direct number URLs, strong uncensored support, actor headshots, and rich magnet links.
"""

from __future__ import annotations

import logging
import random
import re

from ..base import (
    BaseSiteScraper,
    dedupe_preserve_order,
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

logger = logging.getLogger("jav_scraper.sites.javbus")


@register_site
class JavBusScraper(BaseSiteScraper):
    name = "javbus"
    base_url = "https://www.javbus.com"
    mirrors = (
        "https://www.busjav.blog",
        "https://www.javsee.cfd",
    )
    default_cookies = {
        "existmag": "mag",
    }
    default_headers = {
        "Accept-Language": "zh-CN,zh;q=0.9,ja;q=0.7",
    }
    supported_types = (
        NumberType.CENSORED,
        NumberType.CID,
        NumberType.AMATEUR,
        NumberType.UNCENSORED,
    )

    async def _fetch_magnets(self, base: str, detail_url: str, html_text: str) -> list[str]:
        """Query JavBus AJAX magnet endpoint using ``gid``, ``uc``, and ``img`` variables."""
        gid_m = re.search(r"var\s+gid\s*=\s*(\d+)\s*;", html_text)
        uc_m = re.search(r"var\s+uc\s*=\s*(\d+)\s*;", html_text)
        img_m = re.search(r"var\s+img\s*=\s*['\"]([^'\"]+)['\"]\s*;", html_text)
        if not gid_m:
            return []

        params = {
            "gid": gid_m.group(1),
            "lang": "zh",
            "img": img_m.group(1) if img_m else "",
            "uc": uc_m.group(1) if uc_m else "0",
            "floor": str(random.randint(100, 999)),
        }
        try:
            resp = await self.get(
                f"{base}/ajax/uncledatoolsbyajax.php",
                params=params,
                headers={"Referer": detail_url, "X-Requested-With": "XMLHttpRequest"},
                allow_404=True,
            )
            if resp.status_code != 200 or not resp.text.strip():
                return []
            tree = parse_html(f"<table>{resp.text}</table>", site=self.name, url=str(resp.url))
            return dedupe_preserve_order(
                str(m).strip()
                for m in tree.xpath("//a[starts-with(@href, 'magnet:')]/@href")
            )
        except Exception as exc:
            logger.debug("[%s] Magnet AJAX fetch skipped: %s", self.name, exc)
            return []

    async def fetch_movie(self, parsed: ParsedNumber) -> MovieInfo | None:
        last_exc: Exception | None = None
        for base in self.active_base_urls:
            detail_url = f"{base}/{parsed.number}"
            try:
                resp = await self.get(detail_url, allow_404=True)
                if resp.status_code == 404:
                    # Site is reachable and definitively returned 404; no need to hit mirrors
                    raise MovieNotFound(self.name, parsed.number, url=detail_url)
                movie = self.parse_detail_html(resp.text, parsed.number, str(resp.url), parsed.uncensored)
                if movie:
                    magnets = await self._fetch_magnets(base, str(resp.url), resp.text)
                    if magnets:
                        movie.magnets = magnets
                        movie.magnet = magnets[0]
                    return movie
                raise MovieNotFound(self.name, parsed.number, url=detail_url)
            except (SiteBlocked, NetworkError) as exc:
                last_exc = exc
                logger.warning("[%s] Mirror %s failed: %s", self.name, base, exc)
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
        """Parse a JavBus detail page HTML into ``MovieInfo``."""
        tree = parse_html(html_text, site=self.name, url=url)

        title = xpath_first(tree, "//div[contains(@class, 'container')]/h3 | //h3")
        if not title:
            return None
        title = re.sub(rf"^{re.escape(number)}\s+", "", title, flags=re.IGNORECASE).strip()

        cover = normalize_url(
            xpath_first(
                tree,
                "//a[contains(@class, 'bigImage')]/@href | "
                "//a[contains(@class, 'bigImage')]/img/@src",
            ),
            url,
        )
        # Poster thumbnail (small cover) if derivable from JavBus convention
        poster: str | None = None
        if cover and "/cover/" in cover and cover.endswith("_b.jpg"):
            poster = cover.replace("/cover/", "/thumb/").replace("_b.jpg", ".jpg")

        def _info_text(labels: tuple[str, ...]) -> str | None:
            for lbl in labels:
                # Handles `<p><span class="header">發行日期:</span> 2021-02-19</p>`
                p_nodes = tree.xpath(
                    f"//div[contains(@class,'info')]//p[span[contains(@class,'header') and contains(normalize-space(.), '{lbl}')]]"
                )
                if p_nodes:
                    link_val = xpath_first(p_nodes[0], "./a")
                    if link_val:
                        return link_val
                    full = (p_nodes[0].text_content() or "").strip()
                    after = full.split(":", 1)[-1].split("：", 1)[-1].strip()
                    if after:
                        return after
            return None

        release_date = normalize_date(_info_text(("發行日期", "发行日期", "Release Date")))
        runtime = extract_int(_info_text(("長度", "长度", "Length")))
        director = _info_text(("導演", "导演", "Director"))
        studio = _info_text(("製作商", "制作商", "Studio"))
        publisher = _info_text(("發行商", "发行商", "Label"))
        series = _info_text(("系列", "Series"))

        genres = xpath_list(
            tree,
            "//div[contains(@class, 'info')]//span[@class='genre']//a[not(contains(@href, '/star/'))]",
        )

        # Actors and headshots
        actors: list[str] = []
        actors_photo: dict[str, str] = {}
        star_boxes = tree.xpath("//div[@id='star-div']//a[@class='avatar-box']")
        for box in star_boxes:
            name = xpath_first(box, ".//span | .//img/@title")
            photo = normalize_url(xpath_first(box, ".//img/@src"), url)
            if name and name not in actors:
                actors.append(name)
            if name and photo and "nowprinting" not in photo.lower():
                actors_photo[name] = photo

        if not actors:
            actors = xpath_list(tree, "//div[contains(@class,'star-name')]/a")

        preview_pics = dedupe_preserve_order(
            u
            for raw in tree.xpath("//div[@id='sample-waterfall']//a[@class='sample-box']/@href")
            if (u := normalize_url(str(raw), url))
        )

        # Inline magnets if rendered statically
        magnets = dedupe_preserve_order(
            str(m).strip()
            for m in tree.xpath("//table[@id='magnet-table']//a[starts-with(@href, 'magnet:')]/@href")
        )

        uc_match = re.search(r"var\s+uc\s*=\s*(\d+)\s*;", html_text)
        uncensored = default_uncensored or (uc_match is not None and uc_match.group(1) == "1")

        return MovieInfo(
            number=number,
            title=title,
            cover=cover,
            poster=poster,
            actors=actors,
            actors_photo=actors_photo,
            director=director,
            studio=studio,
            publisher=publisher,
            series=series,
            genres=genres,
            runtime=runtime,
            release_date=release_date,
            preview_pics=preview_pics,
            magnet=magnets[0] if magnets else None,
            magnets=magnets,
            source=self.name,
            uncensored=uncensored,
            url=url,
        )


def parse_data(number: str, config: ScraperConfig | None = None) -> MovieInfo | None:
    """Unified site-level entry point for JavBus."""
    return run_site_parse_data(JavBusScraper, number, config=config)
