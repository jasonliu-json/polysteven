"""Bundle the frontend as a self-contained HTML file for static hosting and Apps Script."""
import argparse
from html import escape
from pathlib import Path
import re


PROJECT = Path(__file__).resolve().parent


def render(endpoint=None):
    web = PROJECT / "web"
    page = (web / "index.html").read_text(encoding="utf-8")
    for marker, source in {
        "APP_STYLES": web / "styles.css",
        "MARKET_LOGIC": PROJECT / "market.js",
        "MARKET_LINKS": PROJECT / "market-links.js",
        "APP_LOGIC": web / "app.js",
    }.items():
        page = page.replace(f"<!-- {marker} -->", source.read_text(encoding="utf-8").rstrip())
    if endpoint:
        api = f'<meta name="polysteven-api" content="{escape(endpoint, quote=True)}">'
        page = page.replace("<!-- SITE_API -->", api)
    return page


def bundle(output, endpoint=None):
    output.mkdir(exist_ok=True)
    (output / "index.html").write_text(render(endpoint), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pages", metavar="EXEC_URL", help="Build the GitHub Pages copy in docs/")
    args = parser.parse_args()
    if args.pages:
        if not re.fullmatch(r"https://script\.google\.com/macros/s/[\w-]+/exec", args.pages):
            parser.error("--pages requires a Google Apps Script /exec URL.")
        bundle(PROJECT / "docs", args.pages)
        (PROJECT / "docs/.nojekyll").touch()
    else:
        bundle(PROJECT / "dist")
