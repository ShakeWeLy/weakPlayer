"""Core HTTP client, HTML parsing helpers, base site scraper, and pluggable registry."""

from __future__ import annotations

import asyncio
import logging
import random
import re
import time
from abc import ABC, abstractmethod
from collections.abc import Iterable
from typing import Any
from urllib.parse import urljoin, urlparse

import httpx
from lxml import html as lxml_html

from .config import ScraperConfig, SiteConfig
from .exceptions import MovieNotFound, NetworkError, ParseError, SiteBlocked
from .models import MovieInfo, NumberType, ParsedNumber
from .parser import parse_number

logger = logging.getLogger("jav_scraper.base")

DEFAULT_USER_AGENTS: tuple[str, ...] = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
)

# Signatures indicating anti-bot / Cloudflare / region restriction pages
_CLOUDFLARE_SIGNATURES: tuple[str, ...] = (
    "cf-browser-verification",
    "cf-turnstile",
    "just a moment...",
    "checking your browser before accessing",
    "attention required! | cloudflare",
    "enable javascript and cookies to continue",
)
_REGION_BLOCK_SIGNATURES: tuple[str, ...] = (
    "this service is not available in your region",
    "not available in your country",
    "sorry! this content is not available in your region",
    "due to copyright restrictions, access to this site is prohibited",
    "由於版權限制",
    "由于版权限制",
    "お住まいの地域からはご利用になれません",
)


class DomainRateLimiter:
    """Per-domain async rate limiter with optional random jitter."""

    def __init__(self, default_interval: float = 0.5, jitter: float = 0.3) -> None:
        self.default_interval = default_interval
        self.jitter = jitter
        self._locks: dict[str, asyncio.Lock] = {}
        self._last_request: dict[str, float] = {}

    async def wait(self, url: str, min_interval: float | None = None) -> None:
        domain = urlparse(url).netloc.lower()
        interval = self.default_interval if min_interval is None else min_interval
        if interval <= 0:
            return
        lock = self._locks.setdefault(domain, asyncio.Lock())
        async with lock:
            now = time.monotonic()
            last = self._last_request.get(domain)
            if last is not None:
                target = interval + random.uniform(0.0, self.jitter)
                remaining = target - (now - last)
                if remaining > 0:
                    await asyncio.sleep(remaining)
            self._last_request[domain] = time.monotonic()


class AsyncHttpClient:
    """Resilient async HTTP client wrapping ``httpx.AsyncClient``.

    Supports:
    - HTTP / SOCKS proxies (global and per-site)
    - Random User-Agent rotation
    - Per-domain rate limiting & jitter
    - Automatic retries with exponential backoff on transient failures
    - Detection of Cloudflare challenges, rate limits, and region blocks
    """

    def __init__(self, config: ScraperConfig) -> None:
        self.config = config
        self.rate_limiter = DomainRateLimiter(
            default_interval=config.min_interval,
            jitter=config.jitter,
        )
        self._clients: dict[str | None, httpx.AsyncClient] = {}
        self._user_agents = tuple(config.user_agents) or DEFAULT_USER_AGENTS

    def _get_client(self, proxy: str | None) -> httpx.AsyncClient:
        effective_proxy = proxy if proxy is not None else self.config.proxy
        client = self._clients.get(effective_proxy)
        if client is None or client.is_closed:
            client = httpx.AsyncClient(
                proxy=effective_proxy,
                timeout=httpx.Timeout(self.config.timeout),
                verify=self.config.verify_ssl,
                follow_redirects=True,
                http2=False,
            )
            self._clients[effective_proxy] = client
        return client

    def random_user_agent(self) -> str:
        return random.choice(self._user_agents)

    async def aclose(self) -> None:
        for client in self._clients.values():
            if not client.is_closed:
                await client.aclose()
        self._clients.clear()

    async def __aenter__(self) -> AsyncHttpClient:
        return self

    async def __aexit__(self, *_: Any) -> None:
        await self.aclose()

    @staticmethod
    def _inspect_blocking(site: str, resp: httpx.Response) -> None:
        """Raise ``SiteBlocked`` if the response indicates anti-bot, rate-limit, or geo-block."""
        url = str(resp.url)
        status = resp.status_code
        server = resp.headers.get("server", "").lower()

        if status == 429:
            raise SiteBlocked(site, "Rate limited (HTTP 429)", status_code=429, url=url)

        body_head = resp.text[:4096].lower()

        if status in (403, 503):
            if "cloudflare" in server or any(sig in body_head for sig in _CLOUDFLARE_SIGNATURES):
                raise SiteBlocked(
                    site,
                    "Cloudflare / anti-bot verification required (configure proxy, mirror, or valid cookies)",
                    status_code=status,
                    url=url,
                )
            if any(sig in body_head for sig in _REGION_BLOCK_SIGNATURES):
                raise SiteBlocked(
                    site,
                    "Region restricted (use a proxy in an allowed region, e.g. Japan)",
                    status_code=status,
                    url=url,
                )
            raise SiteBlocked(site, f"Forbidden / blocked", status_code=status, url=url)

        if status == 200:
            if any(sig in body_head for sig in _CLOUDFLARE_SIGNATURES):
                raise SiteBlocked(
                    site,
                    "Cloudflare / anti-bot challenge page detected",
                    status_code=status,
                    url=url,
                )
            if any(sig in body_head for sig in _REGION_BLOCK_SIGNATURES):
                raise SiteBlocked(
                    site,
                    "Region restricted content page",
                    status_code=status,
                    url=url,
                )

    async def request(
        self,
        method: str,
        url: str,
        *,
        site: str,
        headers: dict[str, str] | None = None,
        cookies: dict[str, str] | None = None,
        params: dict[str, Any] | None = None,
        data: dict[str, Any] | None = None,
        proxy: str | None = None,
        timeout: float | None = None,
        min_interval: float | None = None,
        allow_404: bool = False,
    ) -> httpx.Response:
        """Perform an HTTP request with rate limiting, retries, and block detection."""
        client = self._get_client(proxy)
        merged_headers = {
            "User-Agent": self.random_user_agent(),
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "zh-CN,zh;q=0.9,ja;q=0.8,en;q=0.7",
        }
        if headers:
            merged_headers.update(headers)
        if cookies:
            cookie_header = "; ".join(f"{k}={v}" for k, v in cookies.items())
            if cookie_header:
                existing = merged_headers.get("Cookie")
                merged_headers["Cookie"] = f"{existing}; {cookie_header}" if existing else cookie_header

        last_exc: Exception | None = None
        attempts = self.config.max_retries + 1

        for attempt in range(1, attempts + 1):
            await self.rate_limiter.wait(url, min_interval=min_interval)
            try:
                resp = await client.request(
                    method,
                    url,
                    headers=merged_headers,
                    params=params,
                    data=data,
                    timeout=timeout or self.config.timeout,
                )
            except (httpx.TimeoutException, httpx.TransportError) as exc:
                last_exc = exc
                logger.warning(
                    "[%s] Network error on %s (attempt %d/%d): %s",
                    site,
                    url,
                    attempt,
                    attempts,
                    exc,
                )
                if attempt < attempts:
                    await asyncio.sleep(self.config.retry_backoff * (2 ** (attempt - 1)))
                    continue
                raise NetworkError(site, f"Request failed after {attempts} attempts: {exc}", url=url) from exc

            if resp.status_code == 404:
                if allow_404:
                    return resp
                raise MovieNotFound(site, url, url=str(resp.url))

            # Retry on transient 5xx (non-Cloudflare)
            if resp.status_code in (500, 502, 504) and attempt < attempts:
                logger.warning(
                    "[%s] Server error HTTP %d on %s (attempt %d/%d)",
                    site,
                    resp.status_code,
                    url,
                    attempt,
                    attempts,
                )
                await asyncio.sleep(self.config.retry_backoff * (2 ** (attempt - 1)))
                continue

            self._inspect_blocking(site, resp)

            if resp.status_code >= 400:
                raise NetworkError(
                    site,
                    f"Unexpected HTTP status {resp.status_code}",
                    url=str(resp.url),
                )
            return resp

        raise NetworkError(site, f"Request failed: {last_exc}", url=url)

    async def get(self, url: str, **kwargs: Any) -> httpx.Response:
        return await self.request("GET", url, **kwargs)

    async def post(self, url: str, **kwargs: Any) -> httpx.Response:
        return await self.request("POST", url, **kwargs)

    async def download_bytes(
        self,
        url: str,
        *,
        site: str = "download",
        referer: str | None = None,
        proxy: str | None = None,
    ) -> bytes:
        headers = {"Referer": referer} if referer else None
        resp = await self.get(url, site=site, headers=headers, proxy=proxy, min_interval=0.0)
        return resp.content


# ---- HTML & text parsing utility functions ----

def parse_html(html_text: str, site: str = "unknown", url: str | None = None) -> lxml_html.HtmlElement:
    """Safely parse an HTML document string into an ``lxml.html.HtmlElement``."""
    if not html_text or not html_text.strip():
        raise ParseError(site, "Empty HTML document", url=url)
    try:
        return lxml_html.fromstring(html_text)
    except Exception as exc:
        raise ParseError(site, f"Failed to parse HTML: {exc}", url=url) from exc


def clean_text(value: str | None) -> str | None:
    """Normalize internal whitespace and strip surrounding whitespace."""
    if value is None:
        return None
    cleaned = re.sub(r"\s+", " ", value).strip()
    return cleaned or None


def xpath_first(tree: lxml_html.HtmlElement, expr: str) -> str | None:
    """Return the first non-empty stripped text match for an XPath expression."""
    matches = tree.xpath(expr)
    if not matches:
        return None
    for item in matches:
        text = item.text_content() if hasattr(item, "text_content") else str(item)
        cleaned = clean_text(text)
        if cleaned:
            return cleaned
    return None


def xpath_list(tree: lxml_html.HtmlElement, expr: str) -> list[str]:
    """Return a deduplicated list of non-empty stripped text matches for an XPath expression."""
    matches = tree.xpath(expr)
    seen: set[str] = set()
    result: list[str] = []
    for item in matches:
        text = item.text_content() if hasattr(item, "text_content") else str(item)
        cleaned = clean_text(text)
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            result.append(cleaned)
    return result


def normalize_url(url: str | None, base_url: str) -> str | None:
    """Resolve relative or protocol-relative URLs against ``base_url``."""
    if not url:
        return None
    url = url.strip()
    if not url:
        return None
    if url.startswith("//"):
        resolved = "https:" + url
    else:
        resolved = urljoin(base_url, url)
    # Collapse accidental double slashes in the URL path (e.g. pics.dmm.co.jp//digital/...)
    return re.sub(r"(?<!:)//+", "/", resolved)


def extract_int(text: str | None) -> int | None:
    """Extract the first integer from a string (e.g. '120分' -> 120)."""
    if not text:
        return None
    m = re.search(r"(\d+)", text)
    return int(m.group(1)) if m else None


def extract_float(text: str | None) -> float | None:
    """Extract the first floating-point number from a string (e.g. '4.35分' -> 4.35)."""
    if not text:
        return None
    m = re.search(r"(\d+(?:\.\d+)?)", text)
    return float(m.group(1)) if m else None


def normalize_date(text: str | None) -> str | None:
    """Normalize dates like '2024/01/05', '2024年1月5日', '2024-01-05' -> '2024-01-05'."""
    if not text:
        return None
    m = re.search(r"(\d{4})[/\-年.](\d{1,2})[/\-月.](\d{1,2})", text)
    if not m:
        return None
    y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
    return f"{y:04d}-{mo:02d}-{d:02d}"


def dedupe_preserve_order(items: Iterable[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for item in items:
        if item and item not in seen:
            seen.add(item)
            out.append(item)
    return out


# ---- Base Site Scraper & Pluggable Registry ----

class BaseSiteScraper(ABC):
    """Abstract base class for all site scrapers.

    Subclasses should set ``name``, ``base_url``, ``supported_types``, and implement
    ``async def fetch_movie(self, parsed: ParsedNumber) -> MovieInfo | None``.
    """

    name: str = ""
    base_url: str = ""
    mirrors: tuple[str, ...] = ()
    default_cookies: dict[str, str] = {}
    default_headers: dict[str, str] = {}
    supported_types: tuple[NumberType, ...] = (
        NumberType.CENSORED,
        NumberType.CID,
        NumberType.AMATEUR,
        NumberType.UNCENSORED,
        NumberType.FC2,
    )

    def __init__(self, http: AsyncHttpClient, config: ScraperConfig) -> None:
        self.http = http
        self.config = config
        self.site_config: SiteConfig = config.get_site_config(self.name)

    @property
    def active_base_urls(self) -> list[str]:
        """Return ordered candidate base URLs (custom override, primary, mirrors)."""
        urls: list[str] = []
        if self.site_config.base_url:
            urls.append(self.site_config.base_url.rstrip("/"))
        if self.base_url:
            primary = self.base_url.rstrip("/")
            if primary not in urls:
                urls.append(primary)
        for mirror in (*self.site_config.mirrors, *self.mirrors):
            m = mirror.rstrip("/")
            if m and m not in urls:
                urls.append(m)
        return urls

    @property
    def cookies(self) -> dict[str, str]:
        merged = dict(self.default_cookies)
        merged.update(self.site_config.cookies)
        return merged

    @property
    def headers(self) -> dict[str, str]:
        merged = dict(self.default_headers)
        merged.update(self.site_config.headers)
        return merged

    def supports(self, parsed: ParsedNumber) -> bool:
        return parsed.number_type in self.supported_types

    async def get(
        self,
        url: str,
        *,
        headers: dict[str, str] | None = None,
        cookies: dict[str, str] | None = None,
        params: dict[str, Any] | None = None,
        allow_404: bool = False,
    ) -> httpx.Response:
        req_headers = self.headers
        if headers:
            req_headers.update(headers)
        req_cookies = self.cookies
        if cookies:
            req_cookies.update(cookies)
        return await self.http.get(
            url,
            site=self.name,
            headers=req_headers,
            cookies=req_cookies,
            params=params,
            proxy=self.site_config.proxy,
            timeout=self.site_config.timeout,
            min_interval=self.site_config.min_interval,
            allow_404=allow_404,
        )

    async def post(
        self,
        url: str,
        *,
        headers: dict[str, str] | None = None,
        cookies: dict[str, str] | None = None,
        data: dict[str, Any] | None = None,
        allow_404: bool = False,
    ) -> httpx.Response:
        req_headers = self.headers
        if headers:
            req_headers.update(headers)
        req_cookies = self.cookies
        if cookies:
            req_cookies.update(cookies)
        return await self.http.post(
            url,
            site=self.name,
            headers=req_headers,
            cookies=req_cookies,
            data=data,
            proxy=self.site_config.proxy,
            timeout=self.site_config.timeout,
            min_interval=self.site_config.min_interval,
            allow_404=allow_404,
        )

    async def fetch_and_parse(self, number: str | ParsedNumber) -> MovieInfo | None:
        """Parse number (if raw string), run ``fetch_movie``, and stamp source metadata."""
        parsed = number if isinstance(number, ParsedNumber) else parse_number(number)
        if not self.supports(parsed):
            return None
        movie = await self.fetch_movie(parsed)
        if movie is None:
            return None
        if not movie.number:
            movie.number = parsed.number
        movie.source = self.name
        movie.populate_field_sources(self.name)
        return movie

    @abstractmethod
    async def fetch_movie(self, parsed: ParsedNumber) -> MovieInfo | None:
        """Site-specific async scraping logic."""

    def parse_data(self, number: str) -> MovieInfo | None:
        """Unified synchronous entry point required for individual site scrapers."""
        return asyncio.run(self.fetch_and_parse(number))


class SiteRegistry:
    """Global pluggable registry mapping site names to ``BaseSiteScraper`` classes."""

    def __init__(self) -> None:
        self._registry: dict[str, type[BaseSiteScraper]] = {}

    def register(self, cls: type[BaseSiteScraper]) -> type[BaseSiteScraper]:
        if not cls.name:
            raise ValueError(f"Scraper class {cls.__name__} must define a non-empty `name`")
        self._registry[cls.name.lower()] = cls
        return cls

    def unregister(self, name: str) -> None:
        self._registry.pop(name.lower(), None)

    def get(self, name: str) -> type[BaseSiteScraper] | None:
        return self._registry.get(name.lower())

    def list_sites(self) -> list[str]:
        return list(self._registry.keys())

    def all_classes(self) -> dict[str, type[BaseSiteScraper]]:
        return dict(self._registry)


site_registry = SiteRegistry()


def register_site(cls: type[BaseSiteScraper]) -> type[BaseSiteScraper]:
    """Class decorator to register a site scraper into ``site_registry``."""
    return site_registry.register(cls)


def run_site_parse_data(
    scraper_cls: type[BaseSiteScraper],
    number: str,
    config: ScraperConfig | None = None,
) -> MovieInfo | None:
    """Helper powering each site module's top-level ``parse_data(number)`` function."""
    cfg = config or ScraperConfig()

    async def _run() -> MovieInfo | None:
        async with AsyncHttpClient(cfg) as http:
            scraper = scraper_cls(http, cfg)
            return await scraper.fetch_and_parse(number)

    return asyncio.run(_run())
