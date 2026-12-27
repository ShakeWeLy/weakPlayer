"""Unit tests for JAV number parsing and normalization."""

from __future__ import annotations

import pytest

from jav_scraper.exceptions import InvalidNumberError
from jav_scraper.models import NumberType
from jav_scraper.parser import normalize_number, parse_number


@pytest.mark.parametrize(
    ("raw", "expected_number", "expected_type", "expected_uncensored"),
    [
        ("SSIS-001", "SSIS-001", NumberType.CENSORED, False),
        ("ssis001", "SSIS-001", NumberType.CENSORED, False),
        ("[hhd800.com]@IPX-123-C_1080p.mp4", "IPX-123", NumberType.CENSORED, False),
        ("【高清无码】/downloads/ABW-456-UC-cd1.mkv", "ABW-456", NumberType.CENSORED, False),
        ("FC2-PPV-1234567", "FC2-PPV-1234567", NumberType.FC2, True),
        ("fc2ppv 7654321 [HD].mp4", "FC2-PPV-7654321", NumberType.FC2, True),
        ("200GANA-2345", "200GANA-2345", NumberType.AMATEUR, False),
        ("SIRO-4567.mp4", "SIRO-4567", NumberType.AMATEUR, False),
        ("300MIUM-888", "300MIUM-888", NumberType.AMATEUR, False),
        ("h_086ebod00123", "EBOD-123", NumberType.CID, False),
        ("ssis00001", "SSIS-001", NumberType.CID, False),
        ("010123-001", "010123-001", NumberType.UNCENSORED, True),
        ("010123_001.avi", "010123_001", NumberType.UNCENSORED, True),
        ("HEYZO-1234", "HEYZO-1234", NumberType.UNCENSORED, True),
        ("n1234", "n1234", NumberType.UNCENSORED, True),
    ],
)
def test_parse_number_variants(
    raw: str,
    expected_number: str,
    expected_type: NumberType,
    expected_uncensored: bool,
) -> None:
    parsed = parse_number(raw)
    assert parsed.number == expected_number
    assert parsed.number_type == expected_type
    assert parsed.uncensored is expected_uncensored


def test_parse_filename_flags_and_cid_candidates() -> None:
    parsed = parse_number("[hhd800.com]@SSIS-001-C-cd2_4K.mp4")
    assert parsed.number == "SSIS-001"
    assert parsed.has_chinese_sub is True
    assert parsed.part == "CD2"
    assert "ssis00001" in parsed.cid_candidates


def test_invalid_number_raises() -> None:
    with pytest.raises(InvalidNumberError):
        parse_number("")
    with pytest.raises(InvalidNumberError):
        normalize_number("just_some_random_file_without_code")
