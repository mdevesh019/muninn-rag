# 10-K export (Python, offline, one-time)

Writes Items 1, 1A, 7 and 8 of the 8 corpus 10-Ks (GOOGL, META, AMZN, TSLA × FY2024, FY2025) to `data/exported/<ticker>-fy<year>.json`, using [edgartools](https://github.com/dgunning/edgartools) `5.59.1`.

## Why it's offline

`data/exported/` is committed, and it's the only thing passed from Python to TypeScript. The app, the deploy, CI and evals never run Python (PLAN.md §0). Run this only to regenerate the JSON, for example after changing the pinned edgartools version.

## Setup

Needs Python ≥ 3.10. Homebrew Python 3.14 works.

```bash
cd scripts/export_10k
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
```

SEC requires a declared identity for its APIs. Set `SEC_USER_AGENT="Your Name you@example.com"` in the repo's `.env.local`, or export it. An exported value takes precedence.

## Run

```bash
python export.py            # downloads the 8 filings and writes data/exported/*.json (about 15 s)
python export.py --report   # reads the JSON back: 1A subheading candidates, extraction, items, chars, tables, tables without units
```

The output is deterministic: re-running with the same edgartools version writes identical bytes.

## What it does

1. Picks each company's non-amended 10-K whose period of report falls in the fiscal year.
2. Parses the primary HTML with edgartools' 10-K `HTMLParser` and reads `part_i_item_1`, `part_i_item_1a`, `part_ii_item_7` and `part_ii_item_8` with `Section.markdown()`.
3. Splits each item into ordered blocks. Runs of lines starting with `|` become `table` blocks; everything else becomes `text` blocks. A table's `units` come from a regex (`in` / `dollars in` / `amounts in` + `thousands` / `millions` / `billions`) over its first 3 rows and the nearest non-empty line above it, or `null`.
4. Checks each item: it exists, has at least 2,000 characters, and isn't mostly table-of-contents lines. If any item fails, the filing is written as `filing.markdown()` in a single item with `item: null` and `extraction: "full_document"`, and the reason goes in `issues`.

## Why the HTML comes from the SGML

`TenK.document` returns `None` for 6 of the 8 filings. The primary document of every filing starts with an XML prolog (`<?xml version='1.0' encoding='ASCII'?>`, from inline XBRL), so `Filing.html()` falls back to a lookup on the filing's index page. That lookup finds nothing for those 6, so `html()` returns `None`.

`parse_10k()` instead takes the primary document from `filing.sgml().html()`, removes the prolog, and runs the same `HTMLParser(ParserConfig(form="10-K"))` that `TenK.document` uses. It's the edgartools parser and section extractor; nothing is parsed by hand. For META FY2025 and TSLA FY2024, where `TenK.document` works, the section markdown is identical.

## What the output looks like

- Risk-factor subheadings in Item 1A are lines wholly wrapped in `**…**`, sometimes with a space before the closing `**` (`**…results\. **`).
- Markdown escapes punctuation (`\.`, `\(`), and repeated page headers stay in the text: `<u>Table of Contents</u>` lines, and for Alphabet a one-row `| | Table of Contents | Alphabet Inc. |` table plus a page-number line (`9\.`) on every page.
- Row-spanning table cells come out empty, and some column-group header rows are lost.
