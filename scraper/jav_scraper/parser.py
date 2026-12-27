"""JAV number extraction, normalization, classification, and CID conversion."""

from __future__ import annotations

import os
import re

from .exceptions import InvalidNumberError
from .models import NumberType, ParsedNumber

# Amateur / MGStage prefixes (commonly hosted on mgstage.com)
AMATEUR_PREFIXES: frozenset[str] = frozenset(
    {
        "SIRO",
        "200GANA",
        "259LUXU",
        "300MIUM",
        "300MAAN",
        "300NTK",
        "390JAC",
        "261ARA",
        "230ORE",
        "277DCV",
        "345SIMM",
        "348NTR",
        "326EVA",
        "336KNB",
        "420STH",
        "435MFC",
        "459TEN",
        "534IND",
        "GANA",
        "LUXU",
        "MIUM",
        "MAAN",
        "NTK",
        "ARA",
        "ORE",
        "SIMM",
        "SCR",
        "DTI",
    }
)

# Known uncensored studio prefixes
UNCENSORED_PREFIXES: frozenset[str] = frozenset(
    {
        "HEYZO",
        "CARIB",
        "CARIBBEAN",
        "CARIBBEANCOM",
        "1PON",
        "1PONDO",
        "PACO",
        "PACOPACOMAMA",
        "10MU",
        "10MUSUME",
        "KIN8",
        "KIN8TENGOKU",
        "CWP",
        "CWPBD",
        "CW3D2BD",
        "DSAM",
        "DSAMBD",
        "KWP",
        "KWPBD",
        "LAF",
        "LAFBD",
        "MCBD",
        "MKBD",
        "MKD",
        "SMD",
        "S2M",
        "S2MBD",
        "SKY",
        "SKYHD",
        "SMBD",
        "XXX-AV",
    }
)

# Noise tokens commonly found in downloaded filenames
_NOISE_PATTERNS: tuple[re.Pattern[str], ...] = (
    # Website domains & promotional prefixes like [hhd800.com]@, sis001.com_, javbus.com-
    re.compile(r"https?://\S+", re.IGNORECASE),
    re.compile(r"(?:www\.)?[a-z0-9-]+\.(?:com|net|org|tv|cc|me|xyz|info|biz|la|top|vip|club)\s*[@_\-\]]*", re.IGNORECASE),
    # Bracketed Chinese/Japanese/release tags e.g. 【高清无码】 [中文字幕] (1080p)
    re.compile(r"[\[【\(（][^\]】\)）]{0,40}(?:字幕|无码|有码|高清|破解|流出|合集|4k|1080p|720p|fhd|hd|uhd|uncensored|leaked|sub|ch|hhd|jav)[^\]】\)）]{0,40}[\]】\)）]", re.IGNORECASE),
    # Standalone quality / codec tags
    re.compile(r"(?<![A-Za-z0-9])(?:2160p|1080p|720p|480p|4k|8k|fhd|uhd|hd|x264|x265|h264|h265|hevc|avc|mp4|mkv|avi|wmv|mov|ts|rmvb|iso|uncensored|leaked|hacked|chinesesub|chs|cht)(?![A-Za-z0-9])", re.IGNORECASE),
)

_CHINESE_SUB_PATTERN = re.compile(
    r"(?:[-_\s](?:c|ch|uc|sub|chs|cht)|中文字幕|中文|字幕)(?=$|[-_.\s\]】\)])",
    re.IGNORECASE,
)
_PART_PATTERN = re.compile(r"[-_\s]?(cd\d+|part\d+|disc\d+|[a-d])$", re.IGNORECASE)

# ---- Number format regexes (ordered from most specific to general) ----
_FC2_RE = re.compile(r"FC2[\s_-]*(?:PPV[\s_-]*)?(\d{5,8})", re.IGNORECASE)
_HEYZO_RE = re.compile(r"(HEYZO)[\s_-]*(\d{3,5})", re.IGNORECASE)
_XXX_AV_RE = re.compile(r"(XXX-AV)[\s_-]*(\d{4,6})", re.IGNORECASE)
# Date-based uncensored numbers: 010123-001 (1Pondo/Carib) or 010123_001 (10musume/Pacopacomama)
_DATE_UNCENSORED_RE = re.compile(r"(?<!\d)(\d{6})([-_])(\d{2,4})(?!\d)")
# Tokyo-Hot: n0123, k1234, red-123, cz001
_TOKYO_HOT_RE = re.compile(r"(?<![A-Za-z0-9])([nk])(\d{4})(?!\d)", re.IGNORECASE)
# Specific numeric-prefix amateur labels: 200GANA-2345, 300MIUM-123, 259LUXU-1234, T28-123, S2MBD-001
_ALNUM_PREFIX_RE = re.compile(r"(?<![A-Za-z0-9])(\d{2,3}[A-Z]{2,6}|[A-Z]\d[A-Z]{1,4}|T28|S2M(?:BD)?|R18)[\s_-]+(\d{2,5})(?!\d)", re.IGNORECASE)
# Standard JAV: SSIS-001, IPX-123, ABW-123, PRED-456
_STANDARD_HYPHEN_RE = re.compile(r"(?<![A-Za-z0-9])([A-Z]{2,6})[\s_-]+(\d{2,5})(?!\d)", re.IGNORECASE)
# DMM CID formats: h_086ebod00123, 1fsdss00123, ssis00001, midv00123
_DMM_CID_EXPLICIT_RE = re.compile(r"(?<![A-Za-z0-9])(?:h_\d{3,4}|[0-9]{1,3})?([a-z]{2,6})(00\d{3,4})(?!\d)", re.IGNORECASE)
# Compact standard without hyphen: ssis001, ipx123, 200gana2345
_COMPACT_ALNUM_RE = re.compile(r"(?<![A-Za-z0-9])(\d{2,3}[A-Z]{2,6}|[A-Z]{2,6})(\d{3,5})(?!\d)", re.IGNORECASE)


def clean_filename(raw: str) -> tuple[str, bool, str | None]:
    """Strip directory paths, extensions, domains, and quality tags from a filename or number.

    Returns:
        ``(cleaned_text, has_chinese_sub, part_tag)``
    """
    text = raw.strip()
    # If it looks like a file path, take basename and strip video extension
    if "/" in text or "\\" in text:
        text = os.path.basename(text)
    text = re.sub(r"\.(?:mp4|mkv|avi|wmv|mov|flv|ts|m2ts|iso|rmvb|webm|nfo|jpg|png)$", "", text, flags=re.IGNORECASE)

    has_ch_sub = bool(_CHINESE_SUB_PATTERN.search(text))

    for pat in _NOISE_PATTERNS:
        text = pat.sub(" ", text)

    # Remove trailing -C / -UC / -cd1 suffixes without damaging actual numbers
    text = re.sub(r"[-_](?:uc|ch|c)(?=$|[-_\s.])", "", text, flags=re.IGNORECASE)
    text = text.strip(" -_.")
    part: str | None = None
    part_match = _PART_PATTERN.search(text)
    if part_match:
        # Avoid stripping a single trailing letter if preceded by nothing substantial
        candidate = part_match.group(1)
        if len(candidate) >= 2 or re.search(r"\d[-_][a-d]$", text, re.IGNORECASE):
            part = candidate.upper()
            text = text[: part_match.start()]

    # Replace remaining separators noise (brackets, @, etc.) with spaces
    text = re.sub(r"[\[\]【】()（）@]+", " ", text)
    text = re.sub(r"\s+", " ", text).strip(" -_.")
    return text, has_ch_sub, part


def number_to_cid_candidates(prefix: str, digits: str) -> list[str]:
    """Generate likely DMM Content ID (CID) strings from a standard prefix and number.

    Example: ``("SSIS", "001")`` -> ``["ssis00001", "ssis001", "1ssis00001"]``
    """
    p = prefix.lower()
    d = digits.lstrip("0") or "0"
    d5 = d.zfill(5)
    d3 = d.zfill(3)

    candidates: list[str] = []
    for item in (f"{p}{d5}", f"{p}{d3}", f"1{p}{d5}"):
        if item not in candidates:
            candidates.append(item)
    return candidates


def parse_number(raw: str) -> ParsedNumber:
    """Extract, normalize, and classify a JAV number from raw user input or a filename.

    Examples:
        >>> parse_number("ssis-001").number
        'SSIS-001'
        >>> parse_number("[hhd800.com]@IPX-123-C_1080p.mp4").number
        'IPX-123'
        >>> parse_number("fc2ppv 1234567").number
        'FC2-PPV-1234567'
        >>> parse_number("h_086ebod00123").number
        'EBOD-123'
    """
    if not raw or not raw.strip():
        raise InvalidNumberError(raw, "Empty input")

    cleaned, has_ch_sub, part = clean_filename(raw)

    # 1. FC2
    m = _FC2_RE.search(cleaned)
    if m:
        digits = m.group(1)
        return ParsedNumber(
            number=f"FC2-PPV-{digits}",
            raw=raw,
            number_type=NumberType.FC2,
            prefix="FC2-PPV",
            digits=digits,
            uncensored=True,
            has_chinese_sub=has_ch_sub,
            part=part,
        )

    # 2. HEYZO
    m = _HEYZO_RE.search(cleaned)
    if m:
        digits = m.group(2).zfill(4)
        return ParsedNumber(
            number=f"HEYZO-{digits}",
            raw=raw,
            number_type=NumberType.UNCENSORED,
            prefix="HEYZO",
            digits=digits,
            uncensored=True,
            has_chinese_sub=has_ch_sub,
            part=part,
        )

    # 3. XXX-AV
    m = _XXX_AV_RE.search(cleaned)
    if m:
        digits = m.group(2)
        return ParsedNumber(
            number=f"XXX-AV-{digits}",
            raw=raw,
            number_type=NumberType.UNCENSORED,
            prefix="XXX-AV",
            digits=digits,
            uncensored=True,
            has_chinese_sub=has_ch_sub,
            part=part,
        )

    # 4. Date-based uncensored (1Pondo, Caribbeancom, 10musume, Pacopacomama)
    m = _DATE_UNCENSORED_RE.search(cleaned)
    if m:
        date_part, sep, seq_part = m.group(1), m.group(2), m.group(3)
        return ParsedNumber(
            number=f"{date_part}{sep}{seq_part}",
            raw=raw,
            number_type=NumberType.UNCENSORED,
            prefix=date_part,
            digits=seq_part,
            uncensored=True,
            has_chinese_sub=has_ch_sub,
            part=part,
        )

    # 5. Alphanumeric prefix with separator (200GANA-2345, T28-123, S2MBD-001)
    m = _ALNUM_PREFIX_RE.search(cleaned)
    if m:
        prefix = m.group(1).upper()
        digits = m.group(2)
        if prefix in UNCENSORED_PREFIXES:
            ntype = NumberType.UNCENSORED
            unc = True
        elif prefix in AMATEUR_PREFIXES or prefix[0].isdigit():
            ntype = NumberType.AMATEUR
            unc = False
        else:
            ntype = NumberType.CENSORED
            unc = False
        return ParsedNumber(
            number=f"{prefix}-{digits}",
            raw=raw,
            number_type=ntype,
            prefix=prefix,
            digits=digits,
            cid_candidates=number_to_cid_candidates(prefix, digits) if not unc else [],
            uncensored=unc,
            has_chinese_sub=has_ch_sub,
            part=part,
        )

    # 6. Standard hyphenated or space-separated (SSIS-001, IPX 123, SIRO-4567)
    m = _STANDARD_HYPHEN_RE.search(cleaned)
    if m:
        prefix = m.group(1).upper()
        digits = m.group(2)
        if prefix in UNCENSORED_PREFIXES:
            ntype = NumberType.UNCENSORED
            unc = True
        elif prefix in AMATEUR_PREFIXES:
            ntype = NumberType.AMATEUR
            unc = False
        else:
            ntype = NumberType.CENSORED
            unc = False
        return ParsedNumber(
            number=f"{prefix}-{digits}",
            raw=raw,
            number_type=ntype,
            prefix=prefix,
            digits=digits,
            cid_candidates=number_to_cid_candidates(prefix, digits) if not unc else [],
            uncensored=unc,
            has_chinese_sub=has_ch_sub,
            part=part,
        )

    # 7. Explicit DMM CID (h_086ebod00123, ssis00001, 1fsdss00123)
    m = _DMM_CID_EXPLICIT_RE.search(cleaned)
    if m:
        full_cid = m.group(0).lower()
        prefix = m.group(1).upper()
        raw_digits = m.group(2)
        # Convert 5-digit zero-padded CID number to standard 3+ digits (00001 -> 001, 00123 -> 123)
        trimmed = raw_digits.lstrip("0") or "0"
        digits = trimmed.zfill(3)
        cids = [full_cid] + [c for c in number_to_cid_candidates(prefix, digits) if c != full_cid]
        return ParsedNumber(
            number=f"{prefix}-{digits}",
            raw=raw,
            number_type=NumberType.CID,
            prefix=prefix,
            digits=digits,
            cid_candidates=cids,
            uncensored=False,
            has_chinese_sub=has_ch_sub,
            part=part,
        )

    # 8. Tokyo-Hot (n1234, k1234)
    m = _TOKYO_HOT_RE.search(cleaned)
    if m:
        prefix = m.group(1).lower()
        digits = m.group(2)
        return ParsedNumber(
            number=f"{prefix}{digits}",
            raw=raw,
            number_type=NumberType.UNCENSORED,
            prefix=prefix.upper(),
            digits=digits,
            uncensored=True,
            has_chinese_sub=has_ch_sub,
            part=part,
        )

    # 9. Compact standard without hyphen (ssis001, 200gana2345)
    m = _COMPACT_ALNUM_RE.search(cleaned)
    if m:
        prefix = m.group(1).upper()
        digits = m.group(2)
        if prefix in UNCENSORED_PREFIXES:
            ntype = NumberType.UNCENSORED
            unc = True
        elif prefix in AMATEUR_PREFIXES or prefix[0].isdigit():
            ntype = NumberType.AMATEUR
            unc = False
        else:
            ntype = NumberType.CENSORED
            unc = False
        return ParsedNumber(
            number=f"{prefix}-{digits}",
            raw=raw,
            number_type=ntype,
            prefix=prefix,
            digits=digits,
            cid_candidates=number_to_cid_candidates(prefix, digits) if not unc else [],
            uncensored=unc,
            has_chinese_sub=has_ch_sub,
            part=part,
        )

    raise InvalidNumberError(raw)


def normalize_number(raw: str) -> str:
    """Convenience helper returning only the normalized JAV number string."""
    return parse_number(raw).number
