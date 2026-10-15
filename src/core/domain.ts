import type { z } from "zod";

// The domain contract (PLAN.md §2). Core sees a domain only through these types;
// it never imports src/domains. Members are added as tasks need them:
// ingest.chunk + contextHeader (T11), prompts.answer (T18), examples (T21).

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

export interface DomainConfig<TData = unknown> {
  id: string;
  label: string;
  /** Filter fields: drive rewrite, the SQL filter and UI chips. */
  filters: z.ZodObject;
  ingest: {
    /** Every source to ingest, in a stable order. */
    discover(): Promise<SourceRef[]>;
    /** Reads and validates one source; throws a readable error if it's invalid. */
    load(ref: SourceRef): Promise<ParsedDoc<TData>>;
  };
}
