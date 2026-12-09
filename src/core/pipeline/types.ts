import type { DomainConfig } from "@/core/domain";
import type { TraceContext } from "@/core/trace/types";

import type { PipelineConfig } from "./presets";

/** One retrieved chunk joined to its section and document: everything citations and the source drawer need. */
export interface RetrievedChunk {
  chunkId: string;
  sectionId: string;
  documentId: string;
  kind: "text" | "table";
  content: string;
  contextHeader: string;
  /** Offsets into `sections.text`, for highlighting. */
  charStart: number;
  charEnd: number;
  tokenCount: number;
  /** The domain's filter fields, e.g. `{company, fiscalYear, item}`. Core never reads inside it. */
  metadata: Record<string, unknown>;
  sectionPath: string[];
  documentTitle: string;
  sourceUri: string;
  /** Cosine distance to the query (`<=>`). */
  distance: number;
}

/** A chunk that made it into the prompt, with the label the model cites it by. */
export interface ContextSource extends RetrievedChunk {
  /** "S1", "S2", …: the model cites `[S1]`, never a chunk id. */
  label: string;
}

/** The pipeline's ctx (PLAN.md §3.1). It extends TraceContext so every step can pass it to withStep. */
export interface PipelineContext extends TraceContext {
  readonly domain: DomainConfig;
  readonly config: PipelineConfig;
}
