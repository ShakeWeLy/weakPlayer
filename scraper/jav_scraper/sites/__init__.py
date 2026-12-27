"""Built-in pluggable site scrapers.

Importing this package automatically registers all built-in site scrapers with
``jav_scraper.base.site_registry``.
"""

from .avsox import AvsoxScraper
from .fanza import FanzaScraper
from .fc2 import FC2Scraper
from .jav321 import Jav321Scraper
from .javbus import JavBusScraper
from .javdb import JavDBScraper
from .javlibrary import JavLibraryScraper
from .mgstage import MGStageScraper

__all__ = [
    "AvsoxScraper",
    "FC2Scraper",
    "FanzaScraper",
    "Jav321Scraper",
    "JavBusScraper",
    "JavDBScraper",
    "JavLibraryScraper",
    "MGStageScraper",
]
