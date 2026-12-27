"""End-to-end tests for AsyncJavScraper, JavScraper, caching, fault isolation, and cover download."""

from __future__ import annotations

from pathlib import Path
import asyncio

import httpx
import pytest

from jav_scraper import AsyncJavScraper, JavScraper, MovieNotFound, ScraperConfig, site_registry
from tests.test_sites import FANZA_HTML, JAVBUS_HTML


def _make_mock_transport() -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)

        # FANZA direct CID match
        if "dmm.co.jp" in url and "cid=ssis00001" in url:
            return httpx.Response(200, text=FANZA_HTML, request=request)

        # JavDB simulated Cloudflare 403 block (tests fault isolation!)
        if "javdb" in url:
            return httpx.Response(
                403,
                text="<html><title>Just a moment...</title>cf-browser-verification</html>",
                headers={"server": "cloudflare"},
                request=request,
            )

        # JavBus direct hit
        if "javbus.com/SSIS-001" in url:
            return httpx.Response(200, text=JAVBUS_HTML, request=request)
        if "uncledatoolsbyajax.php" in url:
            return httpx.Response(
                200,
                text='<tr><td><a href="magnet:?xt=urn:btih:AJAXMAGNET1">HD</a></td></tr>',
                request=request,
            )

        # Mock cover image download
        if url.endswith("ssis00001pl.jpg"):
            return httpx.Response(200, content=b"\xff\xd8\xff\xe0MOCKJPEG", request=request)

        return httpx.Response(404, text="Not Found", request=request)

    return httpx.MockTransport(handler)


def test_async_scrape_fault_isolation_cache_and_cover(tmp_path: Path) -> None:
    async def _run() -> None:
        cfg = ScraperConfig(
            min_interval=0.0,
            jitter=0.0,
            max_retries=0,
            cache_enabled=True,
            cache_dir=str(tmp_path / "cache"),
        )
        transport = _make_mock_transport()

        async with AsyncJavScraper(cfg) as scraper:
            # Inject mock httpx client directly for offline testing
            scraper.http._clients[None] = httpx.AsyncClient(transport=transport, follow_redirects=True)

            cover_dir = tmp_path / "covers"
            movie = await scraper.scrape(
                "[hhd800.com]@SSIS-001-C_1080p.mp4",
                sites=["fanza", "javdb", "javbus"],
                download_cover_to=cover_dir,
            )

            # Merged output combines FANZA HD cover/plot + JavBus Chinese title/magnet/actor photo
            assert movie.number == "SSIS-001"
            assert movie.title == "JavBus 中文标题"
            assert movie.field_sources["title"] == "javbus"
            assert movie.cover == "https://pics.dmm.co.jp/digital/video/ssis00001/ssis00001pl.jpg"
            assert movie.field_sources["cover"] == "fanza"
            assert movie.plot == "これはテストのあらすじです。"
            assert movie.magnet == "magnet:?xt=urn:btih:AJAXMAGNET1"
            assert movie.field_sources["magnet"] == "javbus"

            # JavDB failed with SiteBlocked without breaking the overall scrape
            statuses = {r.site: r for r in scraper.last_site_results}
            assert statuses["fanza"].ok is True
            assert statuses["javbus"].ok is True
            assert statuses["javdb"].ok is False
            assert statuses["javdb"].error_type == "SiteBlocked"

            # Cover image was downloaded
            saved_cover = cover_dir / "SSIS-001_cover.jpg"
            assert saved_cover.exists()
            assert saved_cover.read_bytes().startswith(b"\xff\xd8\xff\xe0")

            # Verify cache write/read roundtrip
            assert scraper.cache is not None
            scraper.cache.set(movie.number, movie)
            cached = scraper.cache.get("SSIS-001")
            assert cached is not None
            assert cached.title == "JavBus 中文标题"

    asyncio.run(_run())


def test_all_eight_sites_registered() -> None:
    registered = set(site_registry.list_sites())
    expected = {"fanza", "javdb", "javbus", "javlibrary", "mgstage", "jav321", "avsox", "fc2"}
    assert expected.issubset(registered)


def test_all_sites_not_found_raises() -> None:
    async def _run() -> None:
        cfg = ScraperConfig(min_interval=0.0, jitter=0.0, max_retries=0)
        transport = httpx.MockTransport(lambda req: httpx.Response(404, text="404", request=req))

        async with AsyncJavScraper(cfg) as scraper:
            scraper.http._clients[None] = httpx.AsyncClient(transport=transport, follow_redirects=True)
            with pytest.raises(MovieNotFound):
                await scraper.scrape("ZZZZ-999", sites=["fanza", "javbus"])

    asyncio.run(_run())


def test_config_from_example_file() -> None:
    example = Path(__file__).resolve().parent.parent / "config.example.json"
    cfg = ScraperConfig.from_file(example)
    assert cfg.proxy == "http://127.0.0.1:7890"
    assert cfg.cache_enabled is True
    assert cfg.get_site_config("fanza").cookies["age_check_done"] == "1"
    assert isinstance(JavScraper(cfg), JavScraper)
