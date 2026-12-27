"""Allow running ``python -m jav_scraper <number>``."""

from .cli import main

if __name__ == "__main__":
    raise SystemExit(main())
