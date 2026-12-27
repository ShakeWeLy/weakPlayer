"""jav_scraper — Extensible multi-site JAV metadata scraper."""

from __future__ import annotations

from .base import BaseSiteScraper, register_site, site_registry
from .cache import FileCache
from .config import DEFAULT_FIELD_PRIORITY, DEFAULT_SITE_PRIORITY, ScraperConfig, SiteConfig
from .exceptions import (
    InvalidNumberError,
    JavScraperError,
    MovieNotFound,
    MovieNotFoundError,
    NetworkError,
    ParseError,
    SiteBlocked,
    SiteBlockedError,
    SiteError,
)
from .merger import MetadataMerger
from .models import MovieInfo, NumberType, ParsedNumber, SiteResult
from .parser import normalize_number, parse_number
from .scraper import AsyncJavScraper, JavScraper, async_scrape, scrape

__version__ = "0.1.0"

__all__ = [
    "AsyncJavScraper",
    "BaseSiteScraper",
    "DEFAULT_FIELD_PRIORITY",
    "DEFAULT_SITE_PRIORITY",
    "FileCache",
    "InvalidNumberError",
    "JavScraper",
    "JavScraperError",
    "MetadataMerger",
    "MovieInfo",
    "MovieNotFound",
    "MovieNotFoundError",
    "NetworkError",
    "NumberType",
    "ParseError",
    "ParsedNumber",
    "ScraperConfig",
    "SiteBlocked",
    "SiteBlockedError",
    "SiteConfig",
    "SiteError",
    "SiteResult",
    "__version__",
    "async_scrape",
    "normalize_number",
    "parse_number",
    "register_site",
    "scrape",
    "site_registry",
]
