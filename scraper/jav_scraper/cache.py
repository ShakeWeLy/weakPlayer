"""Lightweight JSON file cache with TTL for scraped metadata."""

from __future__ import annotations

import json
import logging
import re
import time
from pathlib import Path

from .models import MovieInfo

logger = logging.getLogger("jav_scraper.cache")


class FileCache:
    """Stores ``MovieInfo`` snapshots as JSON files on disk with TTL expiration."""

    def __init__(self, cache_dir: str | Path = ".jav_scraper_cache", ttl: int = 86400 * 7) -> None:
        self.cache_dir = Path(cache_dir)
        self.ttl = ttl

    def _key_path(self, key: str) -> Path:
        safe = re.sub(r"[^A-Za-z0-9._-]", "_", key.upper())
        return self.cache_dir / f"{safe}.json"

    def get(self, key: str) -> MovieInfo | None:
        path = self._key_path(key)
        if not path.exists():
            return None
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
            cached_at = float(payload.get("cached_at", 0))
            if self.ttl > 0 and (time.time() - cached_at) > self.ttl:
                logger.debug("Cache expired for %s", key)
                path.unlink(missing_ok=True)
                return None
            data = payload.get("data")
            if isinstance(data, dict):
                logger.debug("Cache hit for %s", key)
                return MovieInfo.from_dict(data)
        except Exception as exc:  # pragma: no cover - defensive
            logger.warning("Failed to read cache %s: %s", path, exc)
        return None

    def set(self, key: str, movie: MovieInfo) -> None:
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        path = self._key_path(key)
        payload = {
            "cached_at": time.time(),
            "data": movie.to_dict(omit_empty=False, include_field_sources=True),
        }
        try:
            path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        except Exception as exc:  # pragma: no cover - defensive
            logger.warning("Failed to write cache %s: %s", path, exc)

    def delete(self, key: str) -> bool:
        path = self._key_path(key)
        if path.exists():
            path.unlink()
            return True
        return False

    def clear(self) -> int:
        if not self.cache_dir.exists():
            return 0
        count = 0
        for item in self.cache_dir.glob("*.json"):
            item.unlink(missing_ok=True)
            count += 1
        return count
