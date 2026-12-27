"""Main public scraper orchestrator (async and sync APIs)."""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Sequence
from pathlib import Path
from urllib.parse import urlparse

from . import sites as _builtin_sites  # noqa: F401 - ensures built-in sites are registered
from .base import AsyncHttpClient, BaseSiteScraper, site_registry
from .cache import FileCache
from .config import ScraperConfig
from .exceptions import JavScraperError, MovieNotFound
from .merger import MetadataMerger
from .models import MovieInfo, ParsedNumber, SiteResult
from .parser import parse_number

logger = logging.getLogger("jav_scraper.scraper")


class AsyncJavScraper:
    """Asynchronous multi-site JAV metadata scraper.

    Coordinates number parsing, site selection by number type, concurrent site
    execution with fault isolation, field-level merging, optional caching, and
    optional cover image downloading.
    """

    def __init__(
        self,
        config: ScraperConfig | None = None,
        *,
        merger: MetadataMerger | None = None,
        cache: FileCache | None = None,
    ) -> None:
        self.config = config or ScraperConfig()
        self.merger = merger or MetadataMerger(self.config.field_priority)
        self.cache = cache or (
            FileCache(self.config.cache_dir, ttl=self.config.cache_ttl)
            if self.config.cache_enabled
            else None
        )
        self.http = AsyncHttpClient(self.config)
        self._last_site_results: list[SiteResult] = []

    @property
    def last_site_results(self) -> list[SiteResult]:
        """Detailed per-site outcomes from the most recent ``scrape`` call (useful for debugging)."""
        return list(self._last_site_results)

    async def aclose(self) -> None:
        await self.http.aclose()

    async def __aenter__(self) -> AsyncJavScraper:
        return self

    async def __aexit__(self, *_: object) -> None:
        await self.aclose()

    def select_sites(
        self,
        parsed: ParsedNumber,
        sites: Sequence[str] | None = None,
    ) -> list[type[BaseSiteScraper]]:
        """Select ordered site scraper classes for ``parsed`` respecting config and overrides."""
        if sites is not None:
            candidate_names = [s.lower() for s in sites]
        else:
            candidate_names = list(
                self.config.site_priority.get(
                    parsed.number_type.value,
                    site_registry.list_sites(),
                )
            )
            # Append any custom-registered sites not explicitly listed in default priority
            for registered in site_registry.list_sites():
                if registered not in candidate_names:
                    candidate_names.append(registered)

        enabled_set = (
            {s.lower() for s in self.config.enabled_sites}
            if self.config.enabled_sites is not None
            else None
        )
        disabled_set = {s.lower() for s in self.config.disabled_sites}

        selected: list[type[BaseSiteScraper]] = []
        for name in candidate_names:
            if name in disabled_set:
                continue
            if enabled_set is not None and name not in enabled_set:
                continue
            if not self.config.get_site_config(name).enabled:
                continue
            cls = site_registry.get(name)
            if cls is None:
                logger.warning("Requested site %r is not registered; skipping", name)
                continue
            if parsed.number_type not in cls.supported_types:
                continue
            selected.append(cls)
        return selected

    async def _run_single_site(
        self,
        scraper_cls: type[BaseSiteScraper],
        parsed: ParsedNumber,
        semaphore: asyncio.Semaphore,
    ) -> SiteResult:
        site_name = scraper_cls.name
        started = time.perf_counter()
        async with semaphore:
            scraper = scraper_cls(self.http, self.config)
            try:
                movie = await scraper.fetch_and_parse(parsed)
                elapsed = (time.perf_counter() - started) * 1000
                if movie is None:
                    logger.info("[%s] No data returned for %s (%.0f ms)", site_name, parsed.number, elapsed)
                    return SiteResult(
                        site=site_name,
                        error=f"No data for {parsed.number}",
                        error_type="MovieNotFound",
                        elapsed_ms=elapsed,
                    )
                logger.info("[%s] Scraped %s successfully (%.0f ms)", site_name, parsed.number, elapsed)
                return SiteResult(site=site_name, movie=movie, elapsed_ms=elapsed)
            except JavScraperError as exc:
                elapsed = (time.perf_counter() - started) * 1000
                logger.warning("[%s] Failed for %s (%.0f ms): %s", site_name, parsed.number, elapsed, exc)
                return SiteResult(
                    site=site_name,
                    error=str(exc),
                    error_type=type(exc).__name__,
                    elapsed_ms=elapsed,
                )
            except Exception as exc:
                elapsed = (time.perf_counter() - started) * 1000
                logger.exception("[%s] Unexpected error for %s", site_name, parsed.number)
                return SiteResult(
                    site=site_name,
                    error=str(exc),
                    error_type=type(exc).__name__,
                    elapsed_ms=elapsed,
                )

    async def scrape(
        self,
        raw_number: str,
        *,
        sites: Sequence[str] | None = None,
        use_cache: bool = True,
        download_cover_to: str | Path | None = None,
    ) -> MovieInfo:
        """Scrape and merge metadata for ``raw_number`` concurrently across matching sites.

        Args:
            raw_number: JAV number or raw video filename (e.g. ``"SSIS-001"``).
            sites: Optional explicit list of site names to query.
            use_cache: Read/write local cache when ``config.cache_enabled`` is True.
            download_cover_to: Optional file path or directory to save the cover image.

        Raises:
            InvalidNumberError: If ``raw_number`` cannot be recognized.
            MovieNotFound: If every queried site failed to find metadata.
        """
        parsed = parse_number(raw_number)
        logger.info("Scraping %s (type=%s, raw=%r)", parsed.number, parsed.number_type.value, raw_number)

        if use_cache and self.cache is not None and sites is None:
            cached = self.cache.get(parsed.number)
            if cached is not None:
                self._last_site_results = []
                if download_cover_to and cached.cover:
                    await self.download_cover(cached, download_cover_to)
                return cached

        selected_classes = self.select_sites(parsed, sites=sites)
        if not selected_classes:
            raise MovieNotFound("all", parsed.number)

        semaphore = asyncio.Semaphore(max(1, self.config.max_concurrency))
        tasks = [self._run_single_site(cls, parsed, semaphore) for cls in selected_classes]
        results = await asyncio.gather(*tasks)
        self._last_site_results = list(results)

        successful = [r.movie for r in results if r.ok and r.movie is not None]
        if not successful:
            summary = "; ".join(f"{r.site}: {r.error_type or 'Error'}" for r in results)
            raise MovieNotFound("all", f"{parsed.number} ({summary})")

        site_order = [cls.name for cls in selected_classes]
        merged = self.merger.merge(successful, parsed=parsed, site_order=site_order)

        if use_cache and self.cache is not None and sites is None:
            self.cache.set(parsed.number, merged)

        if download_cover_to and merged.cover:
            await self.download_cover(merged, download_cover_to)

        return merged

    async def download_cover(
        self,
        movie: MovieInfo,
        dest: str | Path,
        *,
        use_poster: bool = False,
    ) -> Path:
        """Download ``movie.cover`` (or ``movie.poster``) to a local file or directory."""
        img_url = movie.poster if (use_poster and movie.poster) else movie.cover
        if not img_url:
            raise ValueError(f"No cover URL available for {movie.number}")

        target = Path(dest)
        if target.is_dir() or str(dest).endswith(("/", "\\")) or not target.suffix:
            target.mkdir(parents=True, exist_ok=True)
            ext = Path(urlparse(img_url).path).suffix or ".jpg"
            suffix = "_poster" if use_poster else "_cover"
            target = target / f"{movie.number}{suffix}{ext}"
        else:
            target.parent.mkdir(parents=True, exist_ok=True)

        referer = movie.url
        content = await self.http.download_bytes(img_url, site="cover", referer=referer)
        target.write_bytes(content)
        logger.info("Downloaded cover for %s -> %s (%d bytes)", movie.number, target, len(content))
        return target

    async def download_actor_photos(
        self,
        movie: MovieInfo,
        dest_dir: str | Path,
    ) -> dict[str, str]:
        """Download actor headshots into ``dest_dir`` (best-effort, skips failures/existing files)."""
        if not movie.actors_photo:
            return {}
        base_dir = Path(dest_dir)
        base_dir.mkdir(parents=True, exist_ok=True)
        local_map: dict[str, str] = {}
        for actor, photo_url in movie.actors_photo.items():
            if not actor or not photo_url:
                continue
            safe_name = "".join(c if c.isalnum() or c in "-_" else "_" for c in actor).strip("_") or "actor"
            ext = Path(urlparse(photo_url).path).suffix or ".jpg"
            target = base_dir / f"{safe_name}{ext}"
            if target.exists() and target.stat().st_size > 0:
                local_map[actor] = str(target.resolve())
                continue
            try:
                content = await self.http.download_bytes(photo_url, site="actor", referer=movie.url)
                if content:
                    target.write_bytes(content)
                    local_map[actor] = str(target.resolve())
            except Exception as exc:
                logger.debug("Skipping actor photo %s (%s): %s", actor, photo_url, exc)
        return local_map

    async def download_preview_pics(
        self,
        movie: MovieInfo,
        dest_dir: str | Path,
        *,
        max_count: int = 12,
    ) -> list[str]:
        """Download official preview stills into ``dest_dir`` (best-effort, concurrent, skips existing).

        Returns a list matching ``movie.preview_pics`` where successfully downloaded items are
        resolved local file paths and undownloaded/extra items keep their original remote URLs.
        """
        if not movie.preview_pics:
            return []
        base_dir = Path(dest_dir)
        base_dir.mkdir(parents=True, exist_ok=True)
        safe_num = "".join(c if c.isalnum() or c in "-_" else "_" for c in movie.number).strip("_") or "movie"
        limit = max(0, max_count)
        sem = asyncio.Semaphore(4)

        async def _fetch_one(idx: int, url: str) -> str:
            if not url or idx >= limit:
                return url
            ext = Path(urlparse(url).path).suffix.lower()
            if ext not in {".jpg", ".jpeg", ".png", ".webp", ".gif"}:
                ext = ".jpg"
            target = base_dir / f"{safe_num}_{idx + 1:02d}{ext}"
            if target.exists() and target.stat().st_size > 1024:
                return str(target.resolve())
            async with sem:
                try:
                    content = await self.http.download_bytes(url, site="preview", referer=movie.url)
                    if content and len(content) > 512:
                        target.write_bytes(content)
                        return str(target.resolve())
                except Exception as exc:
                    logger.debug("Skipping preview pic %s #%d (%s): %s", movie.number, idx + 1, url, exc)
            return url

        results = await asyncio.gather(
            *(_fetch_one(i, u) for i, u in enumerate(movie.preview_pics))
        )
        return list(results)


class JavScraper:
    """Synchronous facade around ``AsyncJavScraper`` for convenient scripting."""

    def __init__(
        self,
        config: ScraperConfig | None = None,
        *,
        merger: MetadataMerger | None = None,
        cache: FileCache | None = None,
    ) -> None:
        self.config = config or ScraperConfig()
        self.merger = merger
        self.cache = cache
        self.last_site_results: list[SiteResult] = []

    def scrape(
        self,
        raw_number: str,
        *,
        sites: Sequence[str] | None = None,
        use_cache: bool = True,
        download_cover_to: str | Path | None = None,
    ) -> MovieInfo:
        async def _run() -> MovieInfo:
            async with AsyncJavScraper(self.config, merger=self.merger, cache=self.cache) as client:
                try:
                    return await client.scrape(
                        raw_number,
                        sites=sites,
                        use_cache=use_cache,
                        download_cover_to=download_cover_to,
                    )
                finally:
                    self.last_site_results = client.last_site_results

        return asyncio.run(_run())

    def download_cover(
        self,
        movie: MovieInfo,
        dest: str | Path,
        *,
        use_poster: bool = False,
    ) -> Path:
        async def _run() -> Path:
            async with AsyncJavScraper(self.config, merger=self.merger, cache=self.cache) as client:
                return await client.download_cover(movie, dest, use_poster=use_poster)

        return asyncio.run(_run())


async def async_scrape(
    number: str,
    *,
    config: ScraperConfig | None = None,
    sites: Sequence[str] | None = None,
    use_cache: bool = True,
    download_cover_to: str | Path | None = None,
) -> MovieInfo:
    """Top-level async helper: ``result = await async_scrape("SSIS-001")``."""
    async with AsyncJavScraper(config=config) as client:
        return await client.scrape(
            number,
            sites=sites,
            use_cache=use_cache,
            download_cover_to=download_cover_to,
        )


def scrape(
    number: str,
    *,
    config: ScraperConfig | None = None,
    sites: Sequence[str] | None = None,
    use_cache: bool = True,
    download_cover_to: str | Path | None = None,
) -> MovieInfo:
    """Top-level sync helper: ``result = scrape("SSIS-001")``."""
    return JavScraper(config=config).scrape(
        number,
        sites=sites,
        use_cache=use_cache,
        download_cover_to=download_cover_to,
    )
