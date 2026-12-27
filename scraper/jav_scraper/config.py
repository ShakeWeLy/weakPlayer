"""Configuration dataclasses and loader (JSON / TOML)."""

from __future__ import annotations

import json
import tomllib
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .models import NumberType

# Default site order per number type
DEFAULT_SITE_PRIORITY: dict[str, list[str]] = {
    NumberType.CENSORED.value: [
        "fanza",
        "javdb",
        "javbus",
        "javlibrary",
        "jav321",
        "mgstage",
    ],
    NumberType.CID.value: [
        "fanza",
        "jav321",
        "javdb",
        "javbus",
        "javlibrary",
    ],
    NumberType.AMATEUR.value: [
        "mgstage",
        "javdb",
        "javbus",
        "fanza",
        "jav321",
    ],
    NumberType.UNCENSORED.value: [
        "javbus",
        "javdb",
        "avsox",
    ],
    NumberType.FC2.value: [
        "fc2",
        "javdb",
        "avsox",
    ],
}

# Field-level priority for merging results from multiple sites
DEFAULT_FIELD_PRIORITY: dict[str, list[str]] = {
    "title": ["javdb", "javbus", "javlibrary", "fanza", "jav321", "mgstage", "avsox", "fc2"],
    "origin_title": ["fanza", "mgstage", "jav321", "javlibrary", "javdb", "javbus", "fc2", "avsox"],
    "cover": ["fanza", "jav321", "mgstage", "javbus", "javdb", "javlibrary", "avsox", "fc2"],
    "poster": ["fanza", "mgstage", "jav321", "javdb", "javbus", "avsox", "fc2"],
    "plot": ["fanza", "mgstage", "jav321", "javdb", "javbus", "fc2", "javlibrary"],
    "actors": ["javdb", "fanza", "javbus", "javlibrary", "mgstage", "jav321", "avsox", "fc2"],
    "director": ["fanza", "javdb", "javbus", "javlibrary", "mgstage", "jav321", "avsox", "fc2"],
    "studio": ["fanza", "javdb", "javbus", "javlibrary", "mgstage", "jav321", "avsox", "fc2"],
    "publisher": ["fanza", "mgstage", "javdb", "javbus", "javlibrary", "jav321", "avsox", "fc2"],
    "series": ["fanza", "mgstage", "javdb", "javbus", "javlibrary", "jav321", "avsox", "fc2"],
    "genres": ["javdb", "fanza", "javbus", "javlibrary", "mgstage", "jav321", "avsox", "fc2"],
    "runtime": ["fanza", "mgstage", "jav321", "javdb", "javbus", "javlibrary", "avsox", "fc2"],
    "release_date": ["fanza", "mgstage", "jav321", "javdb", "javbus", "javlibrary", "avsox", "fc2"],
    "score": ["javlibrary", "javdb", "fanza", "mgstage", "fc2"],
    "preview_pics": ["fanza", "mgstage", "jav321", "javbus", "javdb", "fc2"],
    "preview_video": ["fanza", "mgstage", "jav321", "javdb", "fc2"],
    "magnet": ["javbus", "javdb", "fc2", "avsox"],
}


@dataclass
class SiteConfig:
    """Per-site override settings."""

    enabled: bool = True
    base_url: str | None = None
    mirrors: list[str] = field(default_factory=list)
    cookies: dict[str, str] = field(default_factory=dict)
    headers: dict[str, str] = field(default_factory=dict)
    proxy: str | None = None
    timeout: float | None = None
    min_interval: float | None = None


@dataclass
class ScraperConfig:
    """Global configuration for ``JavScraper`` / ``AsyncJavScraper``."""

    # Network & anti-blocking
    proxy: str | None = None  # e.g. "http://127.0.0.1:7890" or "socks5://127.0.0.1:1080"
    timeout: float = 15.0
    max_retries: int = 2
    retry_backoff: float = 1.0
    min_interval: float = 0.5  # minimum seconds between requests to the same domain
    jitter: float = 0.3  # random jitter added to request interval
    max_concurrency: int = 6
    verify_ssl: bool = True
    user_agents: list[str] = field(default_factory=list)

    # Site selection & merge rules
    enabled_sites: list[str] | None = None  # None => all registered sites enabled
    disabled_sites: list[str] = field(default_factory=list)
    site_priority: dict[str, list[str]] = field(
        default_factory=lambda: {k: list(v) for k, v in DEFAULT_SITE_PRIORITY.items()}
    )
    field_priority: dict[str, list[str]] = field(
        default_factory=lambda: {k: list(v) for k, v in DEFAULT_FIELD_PRIORITY.items()}
    )
    sites: dict[str, SiteConfig] = field(default_factory=dict)

    # Cache
    cache_enabled: bool = False
    cache_dir: str = ".jav_scraper_cache"
    cache_ttl: int = 86400 * 7  # 7 days

    def get_site_config(self, site_name: str) -> SiteConfig:
        """Return the ``SiteConfig`` for a site, creating defaults if unset."""
        return self.sites.get(site_name, SiteConfig())

    @classmethod
    def from_dict(cls, raw: dict[str, Any]) -> ScraperConfig:
        """Construct ``ScraperConfig`` from a plain dictionary."""
        data = dict(raw)
        raw_sites = data.pop("sites", {}) or {}
        sites = {
            name: SiteConfig(**cfg) if isinstance(cfg, dict) else cfg
            for name, cfg in raw_sites.items()
        }
        valid = cls.__dataclass_fields__.keys()
        filtered = {k: v for k, v in data.items() if k in valid}
        cfg = cls(**filtered)
        cfg.sites = sites
        return cfg

    @classmethod
    def from_file(cls, path: str | Path) -> ScraperConfig:
        """Load configuration from a ``.json`` or ``.toml`` file."""
        file_path = Path(path)
        suffix = file_path.suffix.lower()
        if suffix == ".json":
            raw = json.loads(file_path.read_text(encoding="utf-8"))
        elif suffix == ".toml":
            raw = tomllib.loads(file_path.read_text(encoding="utf-8"))
        else:
            raise ValueError(f"Unsupported config format: {suffix} (use .json or .toml)")
        return cls.from_dict(raw)
