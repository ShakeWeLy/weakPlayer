"""Unit tests for multi-source field-level merging and MovieInfo serialization."""

from __future__ import annotations

from jav_scraper.merger import MetadataMerger
from jav_scraper.models import MovieInfo
from jav_scraper.parser import parse_number


def test_field_priority_merge_and_provenance() -> None:
    fanza = MovieInfo(
        number="SSIS-001",
        title="日本語タイトル",
        origin_title="日本語タイトル",
        cover="https://pics.dmm.co.jp/digital/video/ssis00001/ssis00001pl.jpg",
        poster="https://pics.dmm.co.jp/digital/video/ssis00001/ssis00001ps.jpg",
        plot="完全な日本語あらすじ",
        actors=["三上悠亜"],
        studio="S1 NO.1 STYLE",
        runtime=120,
        release_date="2021-02-19",
        score=4.5,
        source="fanza",
    )
    javdb = MovieInfo(
        number="SSIS-001",
        title="中文标题测试",
        origin_title="日本語タイトル",
        cover="https://c0.jdbstatic.com/covers/ssis001.jpg",
        actors=["三上悠亚"],
        genres=["单体作品", "美少女"],
        score=4.35,
        magnet="magnet:?xt=urn:btih:DB111",
        magnets=["magnet:?xt=urn:btih:DB111"],
        source="javdb",
    )
    javbus = MovieInfo(
        number="SSIS-001",
        title="JavBus标题",
        cover="https://www.javbus.com/pics/cover/ssis001_b.jpg",
        actors=["三上悠亚"],
        actors_photo={"三上悠亚": "https://www.javbus.com/pics/actress/mikami.jpg"},
        magnet="magnet:?xt=urn:btih:BUS999",
        magnets=["magnet:?xt=urn:btih:BUS999", "magnet:?xt=urn:btih:DB111"],
        source="javbus",
    )
    javlibrary = MovieInfo(
        number="SSIS-001",
        title="JavLib标题",
        score=9.12,
        source="javlibrary",
    )

    merger = MetadataMerger()
    merged = merger.merge(
        [fanza, javdb, javbus, javlibrary],
        parsed=parse_number("SSIS-001"),
        site_order=["fanza", "javdb", "javbus", "javlibrary"],
    )

    # Field priority checks
    assert merged.title == "中文标题测试"
    assert merged.field_sources["title"] == "javdb"

    assert merged.origin_title == "日本語タイトル"
    assert merged.field_sources["origin_title"] == "fanza"

    assert merged.cover == fanza.cover
    assert merged.field_sources["cover"] == "fanza"

    assert merged.plot == "完全な日本語あらすじ"
    assert merged.field_sources["plot"] == "fanza"

    assert merged.score == 9.12
    assert merged.field_sources["score"] == "javlibrary"

    assert merged.magnet == "magnet:?xt=urn:btih:BUS999"
    assert merged.field_sources["magnet"] == "javbus"
    assert len(merged.magnets) == 2  # deduplicated

    assert merged.actors_photo == {"三上悠亚": "https://www.javbus.com/pics/actress/mikami.jpg"}
    assert merged.source == "fanza,javdb,javbus,javlibrary"

    # Compatibility alias checks
    assert merged.dvdid == "SSIS-001"
    assert merged.outline == "完全な日本語あらすじ"
    assert merged.maker == "S1 NO.1 STYLE"
    assert merged.rating == 9.12
    assert merged.tags == ["单体作品", "美少女"]

    # omit_empty serialization check
    compact = merged.to_dict(omit_empty=True)
    assert "director" not in compact
    assert "series" not in compact
    assert "title" in compact
    assert compact["uncensored"] is False
