"""Unified data models for JAV metadata scraping."""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field
from enum import Enum
from typing import Any


class NumberType(str, Enum):
    """Classification of a JAV identification number."""

    CENSORED = "censored"
    UNCENSORED = "uncensored"
    FC2 = "fc2"
    AMATEUR = "amateur"
    CID = "cid"


@dataclass(slots=True)
class ParsedNumber:
    """Normalized representation of a parsed JAV number."""

    number: str
    raw: str
    number_type: NumberType
    prefix: str = ""
    digits: str = ""
    cid_candidates: list[str] = field(default_factory=list)
    uncensored: bool = False
    has_chinese_sub: bool = False
    part: str | None = None


@dataclass
class MovieInfo:
    """Unified movie metadata returned by individual site scrapers and the merger.

    Field aliases (``dvdid``, ``outline``, ``maker``, ``label``, ``tags``, ``rating``)
    are exposed as properties for seamless interoperability.
    """

    number: str = ""
    title: str | None = None
    origin_title: str | None = None
    cover: str | None = None
    poster: str | None = None
    plot: str | None = None
    actors: list[str] = field(default_factory=list)
    actors_photo: dict[str, str] = field(default_factory=dict)
    director: str | None = None
    studio: str | None = None
    publisher: str | None = None
    series: str | None = None
    genres: list[str] = field(default_factory=list)
    runtime: int | None = None
    release_date: str | None = None
    score: float | None = None
    preview_pics: list[str] = field(default_factory=list)
    preview_video: str | None = None
    magnet: str | None = None
    magnets: list[str] = field(default_factory=list)
    source: str | None = None
    uncensored: bool = False
    url: str | None = None

    # Provenance tracking: maps each populated field name -> site name
    field_sources: dict[str, str] = field(default_factory=dict)

    # ---- Convenient compatibility aliases ----
    @property
    def dvdid(self) -> str:
        return self.number

    @dvdid.setter
    def dvdid(self, value: str) -> None:
        self.number = value

    @property
    def outline(self) -> str | None:
        return self.plot

    @outline.setter
    def outline(self, value: str | None) -> None:
        self.plot = value

    @property
    def maker(self) -> str | None:
        return self.studio

    @maker.setter
    def maker(self, value: str | None) -> None:
        self.studio = value

    @property
    def label(self) -> str | None:
        return self.publisher

    @label.setter
    def label(self, value: str | None) -> None:
        self.publisher = value

    @property
    def tags(self) -> list[str]:
        return self.genres

    @tags.setter
    def tags(self, value: list[str]) -> None:
        self.genres = value

    @property
    def rating(self) -> float | None:
        return self.score

    @rating.setter
    def rating(self, value: float | None) -> None:
        self.score = value

    # ---- Serialization helpers ----
    @staticmethod
    def _is_empty(value: Any) -> bool:
        if value is None:
            return True
        if isinstance(value, (str, list, dict)) and len(value) == 0:
            return True
        return False

    def to_dict(
        self,
        *,
        omit_empty: bool = False,
        include_field_sources: bool = True,
    ) -> dict[str, Any]:
        """Convert to a JSON-serializable dictionary.

        Args:
            omit_empty: If True, drop keys whose values are None, "", [], or {}.
                Boolean fields (``uncensored``) are always kept.
            include_field_sources: Whether to include the ``field_sources`` mapping.
        """
        data = asdict(self)
        if not include_field_sources:
            data.pop("field_sources", None)
        if omit_empty:
            data = {
                k: v
                for k, v in data.items()
                if isinstance(v, bool) or not self._is_empty(v)
            }
        return data

    def to_json(
        self,
        *,
        omit_empty: bool = False,
        include_field_sources: bool = True,
        indent: int | None = 2,
    ) -> str:
        """Serialize movie metadata to a UTF-8 JSON string."""
        return json.dumps(
            self.to_dict(
                omit_empty=omit_empty,
                include_field_sources=include_field_sources,
            ),
            ensure_ascii=False,
            indent=indent,
        )

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> MovieInfo:
        """Reconstruct a ``MovieInfo`` from a dictionary (e.g., cache hit)."""
        valid_fields = cls.__dataclass_fields__.keys()
        filtered = {k: v for k, v in data.items() if k in valid_fields}
        return cls(**filtered)

    def populate_field_sources(self, site_name: str) -> None:
        """Mark all currently non-empty metadata fields as originating from ``site_name``."""
        skip = {"source", "field_sources", "url"}
        for name in self.__dataclass_fields__:
            if name in skip:
                continue
            val = getattr(self, name)
            if isinstance(val, bool):
                # Only record uncensored when True or explicitly set by site
                if val:
                    self.field_sources.setdefault(name, site_name)
            elif not self._is_empty(val):
                self.field_sources.setdefault(name, site_name)


@dataclass(slots=True)
class SiteResult:
    """Outcome of querying a single site scraper."""

    site: str
    movie: MovieInfo | None = None
    error: str | None = None
    error_type: str | None = None
    elapsed_ms: float = 0.0

    @property
    def ok(self) -> bool:
        return self.movie is not None and self.error is None
