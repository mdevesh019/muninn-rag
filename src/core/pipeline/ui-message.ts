import type { UIMessage } from "ai";

import type { StepTrace } from "@/core/trace/types";

import type { Citation } from "./citations";

// The message /api/chat streams, as the browser and `pnpm smoke` see it: the AI
// SDK's UIMessage with our data parts typed. Types only, so client code can import it.

/** Cited sources by label, e.g. `{ S2: {…} }`, in order of first citation. */
export type SourcesByLabel = Record<string, Citation>;

export type ChatMessage = UIMessage<
  never,
  {
    /** `data-step`: one per finished pipeline step, sent as it finishes. */
    step: StepTrace;
    /** `data-sources`: sent once, after the text. Empty when the answer cites nothing. */
    sources: SourcesByLabel;
  }
>;
