import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import type { ChunkDraft, DomainConfig, ParsedDoc, SectionDraft, SourceRef } from "@/core/domain";

// Parse report and readable dump (PLAN.md §1 C1): look at what ingestion would
// store before spending embedding quota on it. Core reads a few metadata keys
// by name and shows "–" when a domain doesn't set them:
//   - `doc.metadata.extraction`: how the source was split (sec-10k: items | full_document)
//   - `section.metadata.item`: the item a section belongs to
//   - `chunk.metadata.units`: a table chunk's units (null = the source had none)
// A split table counts once: continuation pieces carry `tableHeader`.

/** Where the readable dumps go (gitignored). */
export const PARSED_DIR = "data/parsed";

/** One source after load + chunk. */
export interface ChunkedDoc {
  ref: SourceRef;
  doc: ParsedDoc;
  sections: SectionDraft[];
  chunks: ChunkDraft[];
}

const NONE = "–";

/** Nearest-rank percentile of sorted numbers (`p` in 0..100); 0 for an empty list. */
function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

const maxOf = (chunks: ChunkDraft[]) => chunks.reduce((m, c) => Math.max(m, c.tokenCount), 0);

function tableStats(chunks: ChunkDraft[]): { tables: number; withoutUnits: number | null } {
  const tables = chunks.filter((c) => c.kind === "table" && c.tableHeader === undefined);
  const hasUnits = tables.some((c) => "units" in c.metadata);
  return { tables: tables.length, withoutUnits: hasUnits ? tables.filter((c) => c.metadata.units == null).length : null };
}

/** Token columns: p50/p95/max over all chunks, then max per kind (text and table have different caps). */
function tokenCells(chunks: ChunkDraft[]): string[] {
  const sorted = chunks.map((c) => c.tokenCount).sort((a, b) => a - b);
  const text = chunks.filter((c) => c.kind === "text");
  const table = chunks.filter((c) => c.kind === "table");
  return [
    percentile(sorted, 50),
    percentile(sorted, 95),
    maxOf(chunks),
    text.length ? maxOf(text) : NONE,
    table.length ? maxOf(table) : NONE,
  ].map(String);
}

const HEADER = ["file", "extraction", "items", "sections", "tables", "no units", "chunks", "p50", "p95", "max", "text max", "table max"];
/** Columns 0–2 are text (left-aligned); the rest are numbers (right-aligned). */
const TEXT_COLUMNS = 3;

function row({ ref, doc, sections, chunks }: ChunkedDoc): string[] {
  const extraction = typeof doc.metadata.extraction === "string" ? doc.metadata.extraction : NONE;
  const items = [...new Set(sections.map((s) => s.metadata.item).filter((i) => i != null).map(String))];
  const { tables, withoutUnits } = tableStats(chunks);
  return [
    ref.id,
    extraction,
    items.length ? items.join(",") : NONE,
    String(sections.length),
    String(tables),
    withoutUnits === null ? NONE : String(withoutUnits),
    String(chunks.length),
    ...tokenCells(chunks),
  ];
}

function totalRow(docs: ChunkedDoc[]): string[] {
  const chunks = docs.flatMap((d) => d.chunks);
  const stats = docs.map((d) => tableStats(d.chunks));
  const unknownUnits = stats.every((s) => s.withoutUnits === null);
  return [
    `total (${docs.length})`,
    "",
    "",
    String(docs.reduce((n, d) => n + d.sections.length, 0)),
    String(stats.reduce((n, s) => n + s.tables, 0)),
    unknownUnits ? NONE : String(stats.reduce((n, s) => n + (s.withoutUnits ?? 0), 0)),
    String(chunks.length),
    ...tokenCells(chunks),
  ];
}

/** One row per source plus a total, as an aligned plain-text table. Token counts are approximate. */
export function formatReport(docs: ChunkedDoc[]): string {
  const rows = [HEADER, ...docs.map(row), totalRow(docs)];
  const widths = HEADER.map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  const line = (r: string[]) =>
    r.map((cell, i) => (i < TEXT_COLUMNS ? cell.padEnd(widths[i]) : cell.padStart(widths[i]))).join("  ").trimEnd();
  const rule = widths.map((w) => "-".repeat(w)).join("  ");
  return [line(rows[0]), rule, ...rows.slice(1, -1).map(line), rule, line(rows.at(-1)!)].join("\n");
}

/** Metadata keys whose value differs between chunks of one doc (e.g. `units`), minus the section's own keys. */
function varyingKeys(chunks: ChunkDraft[]): Set<string> {
  const seen = new Map<string, Set<string>>();
  for (const c of chunks) {
    for (const [k, v] of Object.entries(c.metadata)) {
      if (!seen.has(k)) seen.set(k, new Set());
      seen.get(k)!.add(JSON.stringify(v));
    }
  }
  return new Set(
    [...seen].filter(([k, values]) => values.size > 1 || chunks.some((c) => !(k in c.metadata))).map(([k]) => k),
  );
}

/**
 * A readable markdown dump of one source: each section path as a heading,
 * then its chunks. Each chunk opens with
 * `--- chunk N · kind · tokens · <context header> ---`; extra context-header
 * lines (a split table's header rows) and chunk-specific metadata (e.g. table
 * units) follow on `» ` lines, then the exact chunk content.
 */
export function renderDump({ ref, doc, sections, chunks }: ChunkedDoc, domain: DomainConfig): string {
  const varying = varyingKeys(chunks);
  const out = [
    `# ${doc.title}`,
    "",
    `${ref.id} · ${doc.sourceUri} · ${sections.length} sections · ${chunks.length} chunks · chunker ${domain.chunkerVersion}`,
  ];

  // Not Map.groupBy: that needs Node 21, and .nvmrc is 20.
  const bySection = new Map<number, ChunkDraft[]>();
  for (const c of chunks) bySection.set(c.sectionOrdinal, [...(bySection.get(c.sectionOrdinal) ?? []), c]);
  for (const section of sections) {
    out.push("", `## ${section.path.join(" › ")} (section ${section.ordinal})`);
    const own = bySection.get(section.ordinal) ?? [];
    if (own.length === 0) out.push("", "_(no chunks)_");

    for (const c of own) {
      const [first, ...rest] = domain.contextHeader(c).split("\n");
      out.push("", `--- chunk ${c.ordinal} · ${c.kind} · ${c.tokenCount} tokens · ${first} ---`);
      for (const [k, v] of Object.entries(c.metadata)) {
        if (varying.has(k) && !(k in section.metadata)) out.push(`» ${k}: ${v ?? "null"}`);
      }
      for (const h of rest) out.push(`» header: ${h}`);
      out.push("", c.content);
    }
  }
  return out.join("\n") + "\n";
}

/** Writes `<dir>/<ref.id>.md` for each source; returns the paths written. */
export async function writeDumps(docs: ChunkedDoc[], domain: DomainConfig, dir = PARSED_DIR): Promise<string[]> {
  await mkdir(dir, { recursive: true });
  const paths: string[] = [];
  for (const d of docs) {
    const file = path.join(dir, `${d.ref.id}.md`);
    await writeFile(file, renderDump(d, domain));
    paths.push(file);
  }
  return paths;
}
