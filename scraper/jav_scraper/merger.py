"""Multi-source field-level metadata merging engine."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
import re
from typing import Any

from .base import dedupe_preserve_order
from .config import DEFAULT_FIELD_PRIORITY
from .models import MovieInfo, ParsedNumber

# Scalar & list fields resolved via priority pick
_PRIORITY_FIELDS: tuple[str, ...] = (
    "title",
    "origin_title",
    "cover",
    "poster",
    "plot",
    "actors",
    "director",
    "studio",
    "publisher",
    "series",
    "genres",
    "runtime",
    "release_date",
    "score",
    "preview_pics",
    "preview_video",
)


def _is_present(value: Any) -> bool:
    if value is None:
        return False
    if isinstance(value, (str, list, dict)):
        return len(value) > 0
    return True


class MetadataMerger:
    """Merges multiple ``MovieInfo`` records using per-field site priority rules.

    Every populated field records its exact origin site in ``MovieInfo.field_sources``.
    """

    def __init__(
        self,
        field_priority: Mapping[str, Sequence[str]] | None = None,
        *,
        union_genres: bool = False,
    ) -> None:
        self.field_priority: dict[str, list[str]] = {
            k: list(v) for k, v in (field_priority or DEFAULT_FIELD_PRIORITY).items()
        }
        self.union_genres = union_genres

    def _ordered_candidates(
        self,
        field_name: str,
        by_site: dict[str, MovieInfo],
        fallback_order: list[str],
    ) -> list[tuple[str, MovieInfo]]:
        priority = self.field_priority.get(field_name, [])
        order: list[str] = []
        for s in (*priority, *fallback_order):
            if s in by_site and s not in order:
                order.append(s)
        return [(s, by_site[s]) for s in order]

    def merge(
        self,
        movies: Sequence[MovieInfo],
        *,
        parsed: ParsedNumber | None = None,
        site_order: Sequence[str] | None = None,
    ) -> MovieInfo:
        """Merge a non-empty sequence of site ``MovieInfo`` objects into one unified ``MovieInfo``."""
        if not movies:
            raise ValueError("Cannot merge an empty list of MovieInfo objects")

        by_site: dict[str, MovieInfo] = {}
        fallback_order: list[str] = []
        for m in movies:
            site = (m.source or "unknown").lower()
            by_site[site] = m
            if site not in fallback_order:
                fallback_order.append(site)

        if site_order:
            ordered_sites = [s for s in site_order if s in by_site]
            for s in fallback_order:
                if s not in ordered_sites:
                    ordered_sites.append(s)
            fallback_order = ordered_sites

        merged = MovieInfo(number=parsed.number if parsed else movies[0].number)
        field_sources: dict[str, str] = {}

        # 1. Resolve standard priority fields
        for field_name in _PRIORITY_FIELDS:
            if field_name == "genres" and self.union_genres:
                combined_genres: list[str] = []
                contributors: list[str] = []
                for site, info in self._ordered_candidates("genres", by_site, fallback_order):
                    if info.genres:
                        combined_genres.extend(info.genres)
                        contributors.append(site)
                if combined_genres:
                    merged.genres = dedupe_preserve_order(combined_genres)
                    field_sources["genres"] = ",".join(contributors)
                continue

            for site, info in self._ordered_candidates(field_name, by_site, fallback_order):
                val = getattr(info, field_name)
                if _is_present(val):
                    # Copy mutable collections so merged object is independent
                    if isinstance(val, list):
                        val = list(val)
                    elif isinstance(val, dict):
                        val = dict(val)
                    setattr(merged, field_name, val)
                    field_sources[field_name] = site
                    break

        # If origin_title is still empty, fall back to a Japanese-priority title if available
        if not merged.origin_title:
            for site, info in self._ordered_candidates("origin_title", by_site, fallback_order):
                if info.title:
                    merged.origin_title = info.title
                    field_sources["origin_title"] = site
                    break

        # 2. Merge actor photos across all sites (higher priority wins per actor)
        merged_photos: dict[str, str] = {}
        photo_sites: list[str] = []
        for site, info in self._ordered_candidates("actors", by_site, fallback_order):
            if info.actors_photo:
                added = False
                for actor, photo_url in info.actors_photo.items():
                    if actor not in merged_photos and photo_url:
                        merged_photos[actor] = photo_url
                        added = True
                if added:
                    photo_sites.append(site)
        if merged_photos:
            merged.actors_photo = merged_photos
            field_sources["actors_photo"] = ",".join(photo_sites)

        # 3. Aggregate magnets across sites (priority order, deduplicated by BTIH infohash)
        all_magnets: list[str] = []
        seen_hashes: set[str] = set()
        primary_magnet_site: str | None = None
        for site, info in self._ordered_candidates("magnet", by_site, fallback_order):
            site_magnets = list(info.magnets)
            if info.magnet and info.magnet not in site_magnets:
                site_magnets.insert(0, info.magnet)
            if site_magnets:
                if primary_magnet_site is None:
                    primary_magnet_site = site
                for mag in site_magnets:
                    m_hash = re.search(r"btih:([A-Za-z0-9]+)", mag, re.IGNORECASE)
                    key = m_hash.group(1).lower() if m_hash else mag.strip()
                    if key not in seen_hashes:
                        seen_hashes.add(key)
                        all_magnets.append(mag)
        if all_magnets:
            merged.magnets = all_magnets
            merged.magnet = merged.magnets[0]
            assert primary_magnet_site is not None
            field_sources["magnet"] = primary_magnet_site
            field_sources["magnets"] = primary_magnet_site

        # 4. Uncensored flag
        uncensored = bool(parsed.uncensored) if parsed else False
        unc_source = "parser" if uncensored else None
        for site in fallback_order:
            if by_site[site].uncensored:
                uncensored = True
                unc_source = site
                break
        merged.uncensored = uncensored
        if unc_source:
            field_sources["uncensored"] = unc_source

        # 5. Primary URL & provenance metadata
        for site in fallback_order:
            if by_site[site].url:
                merged.url = by_site[site].url
                break

        merged.source = ",".join(fallback_order)
        merged.field_sources = field_sources
        return merged
