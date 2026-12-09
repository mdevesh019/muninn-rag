// Naive and Advanced are presets of one pipeline (PLAN.md §3.2): only these flags
// change, so the ablation ladder is fair by construction. C1 has `naive` only;
// C3/C4 add `+hybrid`, `+rerank` and `advanced`.

export interface PipelineConfig {
  /** LLM query rewrite + filter extraction (C3). */
  rewrite: boolean;
  /** Vector + full-text search fused with RRF (C3). */
  hybrid: boolean;
  /** Rerank the candidates down to `contextK` (C3). */
  rerank: boolean;
  /** Abstain when the top score is below a threshold (C4). */
  gate: boolean;
  /** Candidates retrieved. */
  candidateK: number;
  /** Candidates passed to the context step. */
  contextK: number;
}

export const PRESETS = {
  naive: { rewrite: false, hybrid: false, rerank: false, gate: false, candidateK: 8, contextK: 8 },
} as const satisfies Record<string, PipelineConfig>;

export type PresetName = keyof typeof PRESETS;
