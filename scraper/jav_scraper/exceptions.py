"""Custom exception hierarchy for jav_scraper."""

from __future__ import annotations


class JavScraperError(Exception):
    """Base exception for all jav_scraper errors."""


class InvalidNumberError(JavScraperError):
    """Raised when an input string cannot be recognized as a valid JAV number."""

    def __init__(self, raw_input: str, message: str | None = None) -> None:
        self.raw_input = raw_input
        super().__init__(message or f"Unable to parse valid JAV number from: {raw_input!r}")


class SiteError(JavScraperError):
    """Base exception for errors originating from a specific site."""

    def __init__(self, site: str, message: str, url: str | None = None) -> None:
        self.site = site
        self.url = url
        detail = f"[{site}] {message}"
        if url:
            detail += f" (url={url})"
        super().__init__(detail)


class MovieNotFound(SiteError):
    """Raised when a movie number is not found on a site."""

    def __init__(self, site: str, number: str, url: str | None = None) -> None:
        self.number = number
        super().__init__(site, f"Movie not found: {number}", url=url)


class SiteBlocked(SiteError):
    """Raised when a site blocks access (Cloudflare, 403/429, region block, login wall)."""

    def __init__(
        self,
        site: str,
        reason: str,
        status_code: int | None = None,
        url: str | None = None,
    ) -> None:
        self.reason = reason
        self.status_code = status_code
        msg = f"Access blocked ({reason})"
        if status_code is not None:
            msg += f" [HTTP {status_code}]"
        super().__init__(site, msg, url=url)


class ParseError(SiteError):
    """Raised when HTML/JSON response from a site cannot be parsed as expected."""


class NetworkError(SiteError):
    """Raised when network/timeout/proxy failures exhaust retries."""


# Aliases for convenience
MovieNotFoundError = MovieNotFound
SiteBlockedError = SiteBlocked
