"""PyInstaller entrypoint for building standalone zero-dependency `jav-scraper` binary."""

from __future__ import annotations

import sys

# Explicitly import all built-in site plugins so frozen bundles always register all 8 sites
import jav_scraper.sites  # noqa: F401
from jav_scraper.cli import main

if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
