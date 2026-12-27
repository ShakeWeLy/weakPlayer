"""Command-line interface for jav_scraper (``python -m jav_scraper``).

Supports:
- Single lookup: ``python -m jav_scraper SSIS-001 --omit-empty``
- Batch JSONL streaming (for desktop integrations like weakPlayer):
  ``python -m jav_scraper --batch-stdin --download-cover ./covers --download-actors ./actors``
- Environment health check: ``python -m jav_scraper --check``
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from . import __version__
from .base import site_registry
from .config import ScraperConfig, SiteConfig
from .exceptions import JavScraperError
from .models import MovieInfo
from .parser import parse_number
from .scraper import AsyncJavScraper
from .series import fetch_series_catalog


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="jav_scraper",
        description="Multi-site JAV metadata scraper with intelligent field merging.",
    )
    parser.add_argument(
        "number",
        nargs="?",
        help="JAV number or filename (e.g. SSIS-001, FC2-PPV-1234567). Optional when using --batch-stdin or --check.",
    )
    parser.add_argument("-c", "--config", help="Path to JSON or TOML configuration file")
    parser.add_argument("-p", "--proxy", help="HTTP/SOCKS proxy URL (e.g. http://127.0.0.1:7897)")
    parser.add_argument(
        "-s",
        "--sites",
        help=f"Comma-separated site list (available: {', '.join(site_registry.list_sites())})",
    )
    parser.add_argument("--javdb-cookie", help="Raw Cookie header or _jdb_session value for JavDB")
    parser.add_argument("--timeout", type=float, help="Per-request HTTP timeout in seconds")
    parser.add_argument("--omit-empty", action="store_true", help="Omit empty/null fields from JSON output")
    parser.add_argument("--no-sources", action="store_true", help="Hide field_sources debug mapping")
    parser.add_argument("--cache", action="store_true", help="Enable local disk cache")
    parser.add_argument("--cache-dir", help="Custom directory for disk cache")
    parser.add_argument("--no-cache", action="store_true", help="Force bypass cache for this run")
    parser.add_argument("--download-cover", metavar="PATH", help="Download cover image to file or directory")
    parser.add_argument("--download-poster", metavar="PATH", help="Download vertical poster image to file or directory")
    parser.add_argument("--download-actors", metavar="DIR", help="Download actor headshots into directory")
    parser.add_argument("--download-previews", metavar="DIR", help="Download preview still images into directory")
    parser.add_argument("--max-previews", type=int, default=12, help="Max preview images to download per movie (default: 12)")
    parser.add_argument(
        "--json-envelope",
        action="store_true",
        help="Wrap single result in {ok, data, local_cover, local_poster, local_actors_photo, local_preview_pics} envelope",
    )
    parser.add_argument(
        "--batch-stdin",
        action="store_true",
        help="Read JSONL {id, input} items from stdin and emit one JSONL result line per video",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Print scraper version and registered sites as JSON and exit",
    )
    parser.add_argument(
        "--fetch-series",
        metavar="SERIES_NAME",
        help="Fetch all works in a series using --seed-numbers and print JSON envelope",
    )
    parser.add_argument(
        "--seed-numbers",
        help="Comma-separated local JAV numbers belonging to the series (for --fetch-series)",
    )
    parser.add_argument(
        "--max-pages",
        type=int,
        default=12,
        help="Max pages to paginate when running --fetch-series (default: 12)",
    )
    parser.add_argument("-v", "--verbose", action="store_true", help="Enable verbose debug logging")
    return parser


def _parse_cookie_string(raw: str) -> dict[str, str]:
    cookies: dict[str, str] = {}
    cleaned = raw.strip()
    if not cleaned:
        return cookies
    if "=" not in cleaned:
        cookies["_jdb_session"] = cleaned
        return cookies
    for part in cleaned.split(";"):
        if "=" in part:
            k, v = part.split("=", 1)
            k, v = k.strip(), v.strip()
            if k:
                cookies[k] = v
    return cookies


def _build_config(args: argparse.Namespace) -> ScraperConfig:
    cfg = ScraperConfig.from_file(args.config) if args.config else ScraperConfig()
    if args.proxy:
        cfg.proxy = args.proxy
    if args.timeout:
        cfg.timeout = args.timeout
    if args.cache:
        cfg.cache_enabled = True
    if args.cache_dir:
        cfg.cache_dir = args.cache_dir
        cfg.cache_enabled = True
    if args.javdb_cookie:
        parsed_cookies = _parse_cookie_string(args.javdb_cookie)
        if parsed_cookies:
            existing = cfg.sites.get("javdb") or SiteConfig()
            existing.cookies.update(parsed_cookies)
            cfg.sites["javdb"] = existing
    return cfg


async def _download_assets(
    scraper: AsyncJavScraper,
    movie: MovieInfo,
    args: argparse.Namespace,
) -> tuple[str | None, str | None, dict[str, str], list[str]]:
    local_cover: str | None = None
    local_poster: str | None = None
    local_actors: dict[str, str] = {}
    local_previews: list[str] = []

    if args.download_cover and movie.cover:
        try:
            saved = await scraper.download_cover(movie, args.download_cover, use_poster=False)
            local_cover = str(saved.resolve())
        except Exception as exc:
            logging.getLogger("jav_scraper.cli").warning("Cover download failed: %s", exc)

    if args.download_poster and (movie.poster or movie.cover):
        try:
            saved = await scraper.download_cover(movie, args.download_poster, use_poster=True)
            local_poster = str(saved.resolve())
        except Exception as exc:
            logging.getLogger("jav_scraper.cli").warning("Poster download failed: %s", exc)

    if args.download_actors and movie.actors_photo:
        try:
            local_actors = await scraper.download_actor_photos(movie, args.download_actors)
        except Exception as exc:
            logging.getLogger("jav_scraper.cli").warning("Actor photo download failed: %s", exc)

    if args.download_previews and movie.preview_pics:
        try:
            local_previews = await scraper.download_preview_pics(
                movie,
                args.download_previews,
                max_count=args.max_previews,
            )
        except Exception as exc:
            logging.getLogger("jav_scraper.cli").warning("Preview pics download failed: %s", exc)

    return local_cover, local_poster, local_actors, local_previews


async def _run_single(
    cfg: ScraperConfig,
    args: argparse.Namespace,
    selected_sites: list[str] | None,
) -> int:
    async with AsyncJavScraper(config=cfg) as scraper:
        try:
            movie = await scraper.scrape(
                args.number,
                sites=selected_sites,
                use_cache=not args.no_cache,
            )
            local_cover, local_poster, local_actors, local_previews = await _download_assets(
                scraper, movie, args
            )
        except JavScraperError as exc:
            if args.json_envelope:
                payload = {
                    "ok": False,
                    "error": str(exc),
                    "error_type": type(exc).__name__,
                }
                print(json.dumps(payload, ensure_ascii=False))
                return 1
            print(f"Error: {exc}", file=sys.stderr)
            return 1

    if args.json_envelope:
        payload: dict[str, Any] = {
            "ok": True,
            "data": movie.to_dict(
                omit_empty=args.omit_empty,
                include_field_sources=not args.no_sources,
            ),
            "local_cover": local_cover,
            "local_poster": local_poster,
            "local_actors_photo": local_actors,
            "local_preview_pics": local_previews,
        }
        print(json.dumps(payload, ensure_ascii=False))
        return 0

    print(
        movie.to_json(
            omit_empty=args.omit_empty,
            include_field_sources=not args.no_sources,
        )
    )
    return 0


async def _run_batch(
    cfg: ScraperConfig,
    args: argparse.Namespace,
    selected_sites: list[str] | None,
) -> int:
    raw_lines = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]
    jobs: list[tuple[str, str]] = []
    for idx, line in enumerate(raw_lines):
        if line.startswith("{"):
            try:
                obj = json.loads(line)
            except json.JSONDecodeError as exc:
                logging.getLogger("jav_scraper.cli").warning(
                    "Skipping malformed batch line %d: %s", idx, exc
                )
                continue
            job_id = str(obj.get("id", idx))
            raw_input = str(obj.get("input") or obj.get("number") or obj.get("path") or "")
            jobs.append((job_id, raw_input))
        else:
            jobs.append((line, line))

    if not jobs:
        return 0

    # Limit concurrent unique-number scrapes to stay polite across target sites
    job_sem = asyncio.Semaphore(4)
    print_lock = asyncio.Lock()
    inflight: dict[str, asyncio.Future[tuple[MovieInfo, str | None, str | None, dict[str, str], list[str]]]] = {}

    async with AsyncJavScraper(config=cfg) as scraper:
        async def _scrape_and_download(raw_input: str) -> tuple[MovieInfo, str | None, str | None, dict[str, str], list[str]]:
            async with job_sem:
                # Per-item deadline prevents any single stalled site from hanging the whole batch
                movie = await asyncio.wait_for(
                    scraper.scrape(
                        raw_input,
                        sites=selected_sites,
                        use_cache=not args.no_cache,
                    ),
                    timeout=max(30.0, cfg.timeout * 2.5),
                )
                local_cover, local_poster, local_actors, local_previews = await asyncio.wait_for(
                    _download_assets(scraper, movie, args),
                    timeout=40.0,
                )
                return movie, local_cover, local_poster, local_actors, local_previews

        async def _process(job_id: str, raw_input: str) -> None:
            try:
                parsed_num = parse_number(raw_input).number
            except Exception as exc:
                record: dict[str, Any] = {
                    "id": job_id,
                    "ok": False,
                    "error": str(exc),
                    "error_type": type(exc).__name__,
                }
                async with print_lock:
                    print(json.dumps(record, ensure_ascii=False), flush=True)
                return

            fut = inflight.get(parsed_num)
            if fut is None:
                fut = asyncio.ensure_future(_scrape_and_download(raw_input))
                inflight[parsed_num] = fut

            try:
                movie, local_cover, local_poster, local_actors, local_previews = await fut
                record = {
                    "id": job_id,
                    "ok": True,
                    "data": movie.to_dict(
                        omit_empty=args.omit_empty,
                        include_field_sources=not args.no_sources,
                    ),
                    "local_cover": local_cover,
                    "local_poster": local_poster,
                    "local_actors_photo": local_actors,
                    "local_preview_pics": local_previews,
                }
            except Exception as exc:
                record = {
                    "id": job_id,
                    "ok": False,
                    "error": str(exc),
                    "error_type": type(exc).__name__,
                }
            async with print_lock:
                print(json.dumps(record, ensure_ascii=False), flush=True)

        await asyncio.gather(*(_process(jid, raw) for jid, raw in jobs))

    return 0


def _force_utf8_stdio() -> None:
    # Frozen (PyInstaller) builds ignore PYTHONIOENCODING and default to the ANSI
    # code page on Windows (e.g. GBK), but the host app parses stdout as UTF-8.
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            reconfigure(encoding="utf-8")


def main(argv: Sequence[str] | None = None) -> int:
    _force_utf8_stdio()
    parser = build_parser()
    args = parser.parse_args(argv)

    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.WARNING,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        stream=sys.stderr,
    )

    if args.check:
        info = {
            "ok": True,
            "version": __version__,
            "sites": sorted(site_registry.list_sites()),
            "python": sys.executable,
            "project_dir": str(Path(__file__).resolve().parent.parent),
        }
        print(json.dumps(info, ensure_ascii=False))
        return 0

    cfg = _build_config(args)
    selected_sites = [s.strip() for s in args.sites.split(",") if s.strip()] if args.sites else None

    if args.fetch_series:
        seeds = [s.strip() for s in (args.seed_numbers or "").split(",") if s.strip()]
        res = asyncio.run(
            fetch_series_catalog(
                args.fetch_series,
                seeds,
                config=cfg,
                download_covers_dir=args.download_cover,
                max_pages=args.max_pages,
            )
        )
        print(json.dumps(res, ensure_ascii=False))
        return 0 if res.get("ok") else 1

    if args.batch_stdin:
        return asyncio.run(_run_batch(cfg, args, selected_sites))

    if not args.number:
        parser.error("the following arguments are required: number (or pass --batch-stdin / --check)")

    return asyncio.run(_run_single(cfg, args, selected_sites))


if __name__ == "__main__":
    raise SystemExit(main())
