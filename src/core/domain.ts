import type { z } from "zod";

// The domain contract (PLAN.md §2). Core sees a domain only through these types;
// it never imports src/domains. Members are added as tasks need them:
// prompts.rewrite, router and refusal (C3+).

/** One source a domain can ingest, as listed by `ingest.discover()`. */
export interface SourceRef {
  /** Stable, readable id, e.g. "meta-fy2025". */
  id: string;
  /** Where `ingest.load()` reads it from, e.g. a file path. */
  uri: string;
}

/**
 * One loaded, validated source. The top-level fields are what core stores in
 * `documents` (PLAN.md §4); `data` is the domain's own payload, which only the
 * domain reads (to build sections and chunks).
 */
export interface ParsedDoc<TData = unknown> {
  /** `documents.source_uri`: unique per domain, e.g. the EDGAR filing URL. */
  sourceUri: string;
  /** `documents.title`, e.g. "Meta Platforms 10-K FY2025". */
  title: string;
  /** `documents.metadata`. */
  metadata: Record<string, unknown>;
  data: TData;
}

/** One `sections` row (PLAN.md §4): what the source viewer renders and chunks point into. */
export interface SectionDraft {
  /** Order within the document, from 0. */
  ordinal: number;
  /** e.g. ["Item 1A", "Operating Risks", "We Face Intense Competition"]. */
  path: string[];
  title: string;
  text: string;
  /** Domain filter fields, e.g. `{item: "1A"}`. */
  metadata: Record<string, unknown>;
}

/** One `chunks` row (PLAN.md §4), before embedding. */
export interface ChunkDraft {
  /** The `SectionDraft.ordinal` this chunk lies in. A chunk never spans two sections. */
  sectionOrdinal: number;
  /** Order within the document, from 0. */
  ordinal: number;
  kind: "text" | "table";
  /** Exactly `section.text.slice(charStart, charEnd)`. */
  content: string;
  charStart: number;
  charEnd: number;
  /** Approximate (cl100k_base), for budgets and the parse report. */
  tokenCount: number;
  /** Denormalized filter fields, e.g. `{company, fiscalYear, item}`; tables add `{units}`. */
  metadata: Record<string, unknown>;
  /** The nearest heading above the chunk in its section, or the section title. */
  heading: string;
  /** A split table's header rows, on continuation chunks only, for the context header. */
  tableHeader?: string;
}

export interface DomainConfig<TData = unknown> {
  id: string;
  label: string;
  /** Filter fields: drive rewrite, the SQL filter and UI chips. */
  filters: z.ZodObject;
  /** Written to `index_meta.chunker_version`; bump whenever chunk output changes. */
  chunkerVersion: string;
  ingest: {
    /** Every source to ingest, in a stable order. */
    discover(): Promise<SourceRef[]>;
    /** Reads and validates one source; throws a readable error if it's invalid. */
    load(ref: SourceRef): Promise<ParsedDoc<TData>>;
    /** Splits a document into sections and chunks. Deterministic. */
    chunk(doc: ParsedDoc<TData>): { sections: SectionDraft[]; chunks: ChunkDraft[] };
  };
  /** The line embedded in front of a chunk's content, e.g. `Meta · FY2025 10-K · Item 7 · Capital Expenditures`. */
  contextHeader(chunk: ChunkDraft): string;
  prompts: {
    /**
     * The answer step's instructions (system prompt). The user message holds the
     * sources, labelled `[S1]`…`[Sk]`, then the question.
     */
    answer: string;
  };
  /** Questions the chat offers as one-click examples. */
  examples: string[];
}
