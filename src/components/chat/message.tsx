import type { Citation } from "@/core/pipeline/citations";
import type { ChatMessage, SourcesByLabel } from "@/core/pipeline/ui-message";

import { CitationChip } from "./citation-chip";
import { splitSegments } from "./segments";

export function messageText(message: ChatMessage): string {
  return message.parts.map((part) => (part.type === "text" ? part.text : "")).join("");
}

/** The cited sources, or undefined until the `data-sources` part arrives at the end of the stream. */
export function messageSources(message: ChatMessage): SourcesByLabel | undefined {
  return message.parts.find((part) => part.type === "data-sources")?.data;
}

export function Message({
  message,
  streaming,
  onOpenSource,
}: {
  message: ChatMessage;
  streaming: boolean;
  onOpenSource: (citation: Citation) => void;
}) {
  const text = messageText(message);
  if (!text) return null;

  if (message.role === "user") {
    return (
      <div className="max-w-[85%] self-end whitespace-pre-wrap break-words rounded-2xl bg-zinc-100 px-4 py-2 dark:bg-zinc-800">
        {text}
      </div>
    );
  }

  const sources = messageSources(message);
  return (
    <div className="whitespace-pre-wrap break-words leading-7">
      {splitSegments(text, { streaming }).map((segment, i) =>
        segment.type === "text" ? (
          <span key={i}>{segment.text}</span>
        ) : (
          <CitationChip
            key={i}
            label={segment.label}
            citation={sources?.[segment.label]}
            pending={!sources}
            onOpen={onOpenSource}
          />
        ),
      )}
      {streaming && (
        <span aria-hidden className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-zinc-400 align-text-bottom" />
      )}
    </div>
  );
}
