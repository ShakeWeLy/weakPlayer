"""Usage examples for jav_scraper (sync, async, custom config, and custom site plugin)."""

from __future__ import annotations

import asyncio
import logging

from jav_scraper import (
    AsyncJavScraper,
    BaseSiteScraper,
    MovieInfo,
    NumberType,
    ParsedNumber,
    ScraperConfig,
    SiteConfig,
    async_scrape,
    register_site,
    scrape,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")


def example_sync() -> None:
    """1. Simplest synchronous call."""
    config = ScraperConfig(
        proxy="http://127.0.0.1:7890",  # Optional: HTTP or SOCKS5 proxy
        cache_enabled=True,
        sites={
            "javdb": SiteConfig(cookies={"_jdb_session": "<optional_user_cookie>"}),
        },
    )

    result = scrape(
        "[hhd800.com]@SSIS-001-C_1080p.mp4",
        config=config,
        download_cover_to="./covers/",
    )

    # Full dictionary
    print(result.to_dict())

    # Only non-empty fields as formatted JSON
    print(result.to_json(omit_empty=True))

    # Inspect which site provided each field
    print("Field sources:", result.field_sources)


async def example_async_batch() -> None:
    """2. Async batch scraping with a shared HTTP connection pool."""
    config = ScraperConfig(proxy="http://127.0.0.1:7890", cache_enabled=True)
    numbers = ["SSIS-001", "IPX-123", "200GANA-2345", "FC2-PPV-1234567"]

    async with AsyncJavScraper(config) as scraper:
        tasks = [scraper.scrape(num) for num in numbers]
        results = await asyncio.gather(*tasks, return_exceptions=True)
        for num, res in zip(numbers, results):
            if isinstance(res, Exception):
                print(f"{num}: FAILED -> {res}")
            else:
                print(f"{num}: {res.title} (sources={res.source})")


def example_custom_plugin() -> None:
    """3. Registering a custom site plugin dynamically."""

    @register_site
    class MyCustomSite(BaseSiteScraper):
        name = "my_custom_site"
        base_url = "https://example.invalid"
        supported_types = (NumberType.CENSORED,)

        async def fetch_movie(self, parsed: ParsedNumber) -> MovieInfo | None:
            return MovieInfo(
                number=parsed.number,
                title=f"Custom Title for {parsed.number}",
                source=self.name,
            )

    print("Registered custom plugin:", MyCustomSite.name)


if __name__ == "__main__":
    print("Run example_sync() or asyncio.run(example_async_batch()) with a configured proxy.")
    example_custom_plugin()
