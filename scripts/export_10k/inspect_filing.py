"""T3 spike: inspect what edgartools' section markdown looks like for one 10-K.

Usage:
    python inspect_filing.py META 2025

SEC_USER_AGENT ("Your Name you@example.com") is read from the environment, or
else from the repo's gitignored .env.local.

Named inspect_filing.py, not inspect.py: a script called inspect.py shadows the
stdlib `inspect` module, which edgartools' dependencies import.

Prints, in this order:
  1. Item 1A subheading candidates (count + first 10)
  2. All section keys, and the 4 items' markdown lengths
  3. The first table in Item 7 or Item 8, with the 2 non-empty lines above it
  4. edgartools version and filing metadata
"""

import os
import re
import sys
from pathlib import Path

import edgar
from edgar import Company, set_identity

ENV_LOCAL = Path(__file__).resolve().parents[2] / ".env.local"

ITEM_KEYS = ["part_i_item_1", "part_i_item_1a", "part_ii_item_7", "part_ii_item_8"]

# A subheading candidate is a markdown heading, or a line entirely wrapped in
# **, __, *, _ (or ***/___). The wrapped text must not contain its own marker,
# so "**a** and **b**" is not a candidate.
HEADING_RE = re.compile(r"^#{1,6}\s+\S")
WRAPPED_RE = re.compile(r"^(\*{1,3}|_{1,3})(\S(?:.*\S)?)\1$")

SAMPLE_WIDTH = 160
MAX_TABLE_ROWS = 20


def sec_user_agent() -> str | None:
    """SEC_USER_AGENT from the environment, else from .env.local (real env wins, as in T6)."""
    if os.environ.get("SEC_USER_AGENT"):
        return os.environ["SEC_USER_AGENT"]
    if not ENV_LOCAL.exists():
        return None
    for line in ENV_LOCAL.read_text().splitlines():
        key, sep, value = line.strip().removeprefix("export ").partition("=")
        if sep and key.strip() == "SEC_USER_AGENT":
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]
            return value or None
    return None


def is_subheading_candidate(line: str) -> bool:
    if HEADING_RE.match(line):
        return True
    m = WRAPPED_RE.match(line)
    return bool(m) and m.group(1) not in m.group(2)


def clip(s: str, width: int = SAMPLE_WIDTH) -> str:
    return s if len(s) <= width else s[: width - 1] + "…"


def pick_filing(ticker: str, fy: int):
    """The non-amended 10-K whose period of report falls in `fy`."""
    filings = Company(ticker).get_filings(form="10-K", amendments=False)
    matches = [f for f in filings if f.form == "10-K" and str(f.report_date).startswith(str(fy))]
    if len(matches) != 1:
        found = [(f.accession_no, f.report_date) for f in matches]
        sys.exit(f"Expected exactly 1 {ticker} 10-K with period of report in {fy}, found {len(matches)}: {found}")
    return matches[0]


def print_subheadings(md_1a: str | None) -> None:
    if md_1a is None:
        print("Item 1A subheading candidates: n/a (part_i_item_1a not found)")
        return
    candidates = [s for s in (line.strip() for line in md_1a.splitlines()) if is_subheading_candidate(s)]
    print(f"Item 1A subheading candidates: {len(candidates)}")
    for c in candidates[:10]:
        print(f"  {clip(c)}")


def print_sections(sections, found: dict) -> None:
    print("Section keys:")
    for key in sections.keys():
        print(f"  {key}")
    print("Item lengths (chars of .markdown()):")
    for key in ITEM_KEYS:
        section, md = found[key]
        if section is None:
            print(f"  {key:<16} MISSING")
            continue
        # sections.get() also resolves friendly names (e.g. "risk_factors"),
        # so say when the canonical key wasn't the stored one.
        via = "" if section.name == key else f" (stored as {section.name!r})"
        print(f"  {key:<16} {len(md):>9,}  method={section.detection_method}  title={section.title!r}{via}")


def print_first_table(found: dict) -> None:
    for key in ("part_ii_item_7", "part_ii_item_8"):
        md = found[key][1]
        if not md:
            continue
        lines = md.splitlines()
        start = next((i for i, line in enumerate(lines) if line.lstrip().startswith("|")), None)
        if start is None:
            continue
        end = start
        while end < len(lines) and lines[end].lstrip().startswith("|"):
            end += 1
        above = [(i, lines[i]) for i in range(start - 1, -1, -1) if lines[i].strip()][:2]
        print(f"First table: {key}, markdown lines {start + 1}–{end} ({end - start} rows)")
        print("Above (nearest non-empty lines, with offset from the table's first row):")
        for i, line in reversed(above):
            print(f"  [{i - start}] {clip(line)}")
        print("Table:")
        for line in lines[start : min(end, start + MAX_TABLE_ROWS)]:
            print(f"  {clip(line, 200)}")
        if end - start > MAX_TABLE_ROWS:
            print(f"  … {end - start - MAX_TABLE_ROWS} more rows")
        return
    print("First table: none found in Item 7 or Item 8")


def print_metadata(filing) -> None:
    print(f"edgartools version: {edgar.__version__}")
    print(f"period of report:   {filing.report_date}")
    print(f"accession:          {filing.accession_no}")
    print(f"filing date:        {filing.filing_date}")
    print(f"filing URL:         {filing.filing_url}")


def main() -> None:
    if len(sys.argv) != 3:
        sys.exit("Usage: python inspect_filing.py <TICKER> <FY>")
    ticker, fy = sys.argv[1].upper(), int(sys.argv[2])
    identity = sec_user_agent()
    if not identity:
        sys.exit(f'SEC_USER_AGENT is not set. Add SEC_USER_AGENT="Your Name you@example.com" to {ENV_LOCAL}, or export it.')
    set_identity(identity)

    filing = pick_filing(ticker, fy)
    tenk = filing.obj()
    if tenk.document is None:
        sys.exit(f"edgartools could not parse {filing.accession_no} (tenk.document is None)")
    sections = tenk.document.sections

    found = {}
    for key in ITEM_KEYS:
        section = sections.get(key)
        found[key] = (section, section.markdown() if section else None)

    print_subheadings(found["part_i_item_1a"][1])
    print()
    print_sections(sections, found)
    print()
    print_first_table(found)
    print()
    print_metadata(filing)


if __name__ == "__main__":
    main()
