"""T4: export Items 1, 1A, 7 and 8 of the 8 corpus 10-Ks to data/exported/*.json.

Usage:
    python export.py            # download, split and write data/exported/<ticker>-fy<year>.json
    python export.py --report   # read the written JSON back and print one row per filing

SEC_USER_AGENT ("Your Name you@example.com") is read from the environment, or
else from the repo's gitignored .env.local.

Offline and one-time: the JSON is committed, and the app, CI and evals never run
Python (PLAN.md §0). See README.md for why the HTML is read from the SGML.
"""

import json
import re
import sys
from pathlib import Path

import edgar
from edgar import set_identity
from edgar.documents import HTMLParser, ParserConfig

from inspect_filing import ENV_LOCAL, pick_filing, sec_user_agent

OUT_DIR = Path(__file__).resolve().parents[2] / "data" / "exported"

TICKERS = ["GOOGL", "META", "AMZN", "TSLA"]
FISCAL_YEARS = [2024, 2025]

# (section key, item number, title). Titles are the 10-K form's item names,
# not edgartools' heading text, so they're the same across filings.
ITEMS = [
    ("part_i_item_1", "1", "Business"),
    ("part_i_item_1a", "1A", "Risk Factors"),
    ("part_ii_item_7", "7", "Management's Discussion and Analysis of Financial Condition and Results of Operations"),
    ("part_ii_item_8", "8", "Financial Statements and Supplementary Data"),
]

MIN_ITEM_CHARS = 2_000
# An item fails the TOC check when at least this share of its non-empty lines
# look like table-of-contents entries ("Item 7. … 35").
MAX_TOC_SHARE = 0.5

XML_PROLOG_RE = re.compile(r"^\s*<\?xml[^>]*\?>\s*")
TOC_LINE_RE = re.compile(r"\bitem\s+\d{1,2}[a-c]?\b.*\b\d{1,3}\s*\|?\s*$", re.IGNORECASE)
# Repeated page headers ("<u>Table of Contents</u>", "| | Table of Contents | Alphabet Inc. |")
# appear dozens of times inside real items, so they don't count either way.
PAGE_HEADER_RE = re.compile(r"table of contents", re.IGNORECASE)

# "(in millions, except per share amounts)", "(Dollars in millions)", "Amounts in thousands".
# "in thousands of …" is prose, not units.
UNITS_RE = re.compile(
    r"\b((?:dollars|amounts)\s+)?in\s+(thousands|millions|billions)\b(?!\s+of\b)([^|\n()*\\]*)",
    re.IGNORECASE,
)
UNITS_SCAN_ROWS = 3

# Subheading candidate (T3's rule): a `#` heading, or a line wholly wrapped in
# **, __, *, _ (or ***/___) whose inner text doesn't contain the marker. Unlike
# T3, whitespace before the closing marker is allowed: Alphabet writes "…results\. **".
HEADING_RE = re.compile(r"^#{1,6}\s+\S")
WRAPPED_RE = re.compile(r"^(\*{1,3}|_{1,3})(\S(?:.*?\S)?)\s*\1$")


def is_subheading_candidate(line: str) -> bool:
    if HEADING_RE.match(line):
        return True
    m = WRAPPED_RE.match(line)
    return bool(m) and m.group(1) not in m.group(2)


def parse_10k(filing):
    """edgartools' 10-K parser on the filing's primary HTML.

    tenk.document is None for 6 of the 8 filings: their primary document starts
    with an XML prolog, which makes Filing.html() fall back to a homepage lookup
    that finds nothing. Removing the prolog and running the same HTMLParser that
    TenK.document uses gives identical output where TenK.document does work.
    """
    html = filing.sgml().html()
    if isinstance(html, bytes):
        html = html.decode("utf-8")
    if not html:
        return None
    return HTMLParser(ParserConfig(form="10-K")).parse(XML_PROLOG_RE.sub("", html, count=1))


def find_units(lines: list[str]) -> str | None:
    for line in lines:
        m = UNITS_RE.search(line)
        if m:
            units = re.sub(r"\\(.)", r"\1", m.group(0))  # drop markdown escapes
            units = re.sub(r"\s+", " ", units).strip(" ,.:;")
            return units.lower()
    return None


def split_blocks(md: str) -> list[dict]:
    """Ordered text and table blocks. A table is a run of lines starting with `|`."""
    lines = md.splitlines()
    blocks = []
    i = 0
    while i < len(lines):
        is_table = lines[i].lstrip().startswith("|")
        j = i
        while j < len(lines) and lines[j].lstrip().startswith("|") == is_table:
            j += 1
        chunk = "\n".join(lines[i:j]).strip("\n")
        if is_table:
            above = next((line for line in reversed(lines[:i]) if line.strip()), None)
            scan = lines[i : min(j, i + UNITS_SCAN_ROWS)] + ([above] if above else [])
            blocks.append({"type": "table", "markdown": chunk, "units": find_units(scan)})
        elif chunk.strip():
            blocks.append({"type": "text", "markdown": chunk})
        i = j
    return blocks


def item_problem(md: str | None) -> str | None:
    """Why this item fails the checks, or None if it passes."""
    if not md or not md.strip():
        return "not found"
    if len(md) < MIN_ITEM_CHARS:
        return f"only {len(md):,} characters"
    lines = [line for line in md.splitlines() if line.strip() and not PAGE_HEADER_RE.search(line)]
    toc = sum(1 for line in lines if len(line) < 200 and TOC_LINE_RE.search(line))
    if lines and toc / len(lines) >= MAX_TOC_SHARE:
        return f"looks like table-of-contents text ({toc} of {len(lines)} lines)"
    return None


def export_filing(ticker: str, fy: int) -> dict:
    filing = pick_filing(ticker, fy)
    print(f"{ticker} FY{fy}: {filing.accession_no} …", flush=True)

    issues = []
    items = []
    try:
        doc = parse_10k(filing)
    except Exception as e:  # edgartools' parser failing is a fallback reason, not a crash
        doc = None
        issues.append(f"edgartools HTMLParser raised {type(e).__name__}: {e}")
    if doc is None and not issues:
        issues.append("edgartools found no primary HTML document")

    if doc is not None:
        sections = doc.sections
        for key, number, title in ITEMS:
            section = sections.get(key)
            md = section.markdown() if section else None
            problem = item_problem(md)
            if problem:
                issues.append(f"Item {number} ({key}): {problem}")
            else:
                items.append({"item": number, "title": title, "blocks": split_blocks(md)})

    if issues:
        extraction = "full_document"
        items = [{"item": None, "title": "Full document", "blocks": split_blocks(filing.markdown())}]
    else:
        extraction = "items"

    return {
        "company": ticker,
        "cik": str(filing.cik).zfill(10),
        "fiscalYear": fy,
        "periodOfReport": str(filing.report_date),
        "accession": filing.accession_no,
        "filedAt": str(filing.filing_date),
        "sourceUrl": filing.filing_url,
        "edgartoolsVersion": edgar.__version__,
        "extraction": extraction,
        "items": items,
        "issues": issues,
    }


def out_path(ticker: str, fy: int) -> Path:
    return OUT_DIR / f"{ticker.lower()}-fy{fy}.json"


def export_all() -> None:
    identity = sec_user_agent()
    if not identity:
        sys.exit(f'SEC_USER_AGENT is not set. Add SEC_USER_AGENT="Your Name you@example.com" to {ENV_LOCAL}, or export it.')
    set_identity(identity)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for ticker in TICKERS:
        for fy in FISCAL_YEARS:
            data = export_filing(ticker, fy)
            path = out_path(ticker, fy)
            path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
            note = f"  issues: {data['issues']}" if data["issues"] else ""
            print(f"  → {path.relative_to(OUT_DIR.parents[1])} ({data['extraction']}){note}")


def report() -> None:
    header = ["1A subheads", "filing", "extraction", "items", "chars per item", "tables", "no units"]
    rows = []
    for ticker in TICKERS:
        for fy in FISCAL_YEARS:
            path = out_path(ticker, fy)
            if not path.exists():
                rows.append(["-", path.name, "MISSING", "", "", "", ""])
                continue
            data = json.loads(path.read_text())
            items = data["items"]
            tables = [b for it in items for b in it["blocks"] if b["type"] == "table"]
            item_1a = next((it for it in items if it["item"] == "1A"), None)
            subheads = "-" if item_1a is None else sum(
                1
                for b in item_1a["blocks"]
                if b["type"] == "text"
                for line in b["markdown"].splitlines()
                if is_subheading_candidate(line.strip())
            )
            chars = " / ".join(f"{len(item_text(it)):,}" for it in items)
            rows.append([
                str(subheads),
                path.name,
                data["extraction"],
                ",".join(str(it["item"]) for it in items),
                chars,
                str(len(tables)),
                str(sum(1 for t in tables if t["units"] is None)),
            ])
    widths = [max(len(r[i]) for r in [header, *rows]) for i in range(len(header))]
    for r in [header, ["-" * w for w in widths], *rows]:
        print("  ".join(cell.rjust(w) if cell[:1].isdigit() else cell.ljust(w) for cell, w in zip(r, widths)))


def item_text(item: dict) -> str:
    """The item's text as T10 rebuilds it: blocks joined with blank lines."""
    return "\n\n".join(b["markdown"] for b in item["blocks"])


def main() -> None:
    args = sys.argv[1:]
    if args == ["--report"]:
        report()
    elif not args:
        export_all()
    else:
        sys.exit("Usage: python export.py [--report]")


if __name__ == "__main__":
    main()
