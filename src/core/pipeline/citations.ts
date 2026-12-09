import type { ContextSource } from "./types";

// Citations (PLAN.md §3.4): the model cites the labels of the context blocks
// ([S1]…[Sk]); the server maps each label back to its chunk and the span in its
// section, which the source drawer highlights. Core keeps the domain's fields
// (company, year, item) in `metadata` and never names them.

export interface Citation {
  /** "S2". */
  label: string;
  chunkId: string;
  sectionId: string;
  documentId: string;
  /** Offsets into `sections.text` for highlighting. */
  charStart: number;
  charEnd: number;
  sectionPath: string[];
  documentTitle: string;
  sourceUri: string;
  /** The chunk's domain fields, e.g. `{company, fiscalYear, item}`. */
  metadata: Record<string, unknown>;
}

/** One bracketed marker in the answer, e.g. `[S2, S5]` → labels ["S2", "S5"]. */
export interface CitationMarker {
  /** Offsets into the answer text. */
  start: number;
  end: number;
  labels: string[];
}

export interface ParsedCitations {
  /** Each cited source once, in order of first citation. Only labels that exist. */
  citations: Citation[];
  /** Every marker, in order; `labels` may include unknown ones. */
  markers: CitationMarker[];
  /** Labels cited that weren't in the context (e.g. S9 with 8 sources), each once. */
  unknownLabels: string[];
}

/**
 * `[S2]`, `[S2, S5]` or `[S2; S5]`. `[S2][S5]` is two markers. Full-width
 * brackets (`【S2】`) are accepted too: gpt-oss was trained on that citation style.
 */
const MARKER = /[[【]\s*(S\d+(?:\s*[,;]\s*S\d+)*)\s*[\]】]/g;

export function parseCitations(answer: string, sources: ContextSource[]): ParsedCitations {
  const byLabel = new Map(sources.map((s) => [s.label, s]));
  const markers: CitationMarker[] = [];
  const cited = new Map<string, Citation>();
  const unknown = new Set<string>();

  for (const match of answer.matchAll(MARKER)) {
    const labels = match[1].split(/\s*[,;]\s*/);
    markers.push({ start: match.index, end: match.index + match[0].length, labels });
    for (const label of labels) {
      const source = byLabel.get(label);
      if (!source) unknown.add(label);
      else if (!cited.has(label)) cited.set(label, toCitation(source));
    }
  }

  return { citations: [...cited.values()], markers, unknownLabels: [...unknown] };
}

function toCitation(source: ContextSource): Citation {
  return {
    label: source.label,
    chunkId: source.chunkId,
    sectionId: source.sectionId,
    documentId: source.documentId,
    charStart: source.charStart,
    charEnd: source.charEnd,
    sectionPath: source.sectionPath,
    documentTitle: source.documentTitle,
    sourceUri: source.sourceUri,
    metadata: source.metadata,
  };
}
