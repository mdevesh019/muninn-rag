"use client";

import { useChat } from "@ai-sdk/react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { SourceDrawer } from "@/components/source-drawer/source-drawer";
import type { Citation } from "@/core/pipeline/citations";
import type { ChatMessage } from "@/core/pipeline/ui-message";

import { Examples } from "./examples";
import { Message, messageSources, messageText } from "./message";

const GENERIC_ERROR = "Something went wrong while answering. Please try again.";

/** Follow the answer down the page only if the reader is already this close to the bottom. */
const FOLLOW_WITHIN_PX = 160;

/** A 400 arrives with the raw JSON body `{"error": "…"}` as its message; anything else gets the generic text. */
function errorText(error: Error): string {
  try {
    const body: unknown = JSON.parse(error.message);
    if (body && typeof body === "object" && "error" in body && typeof body.error === "string") return body.error;
  } catch {
    // Not JSON: a dropped connection, or the route's own generic message.
  }
  return GENERIC_ERROR;
}

export function Chat({ examples }: { examples: string[] }) {
  const { messages, sendMessage, regenerate, status, error } = useChat<ChatMessage>({ throttle: 50 });
  const [input, setInput] = useState("");
  const [openSource, setOpenSource] = useState<Citation>();
  const bottom = useRef<HTMLDivElement>(null);

  const last = messages.at(-1);
  const busy = status === "submitted" || status === "streaming";
  const answering = busy && last?.role === "assistant" && messageText(last) !== "";
  // Every finished answer ends with `data-sources`. Without it the stream was cut
  // off, e.g. by the function's time limit, which useChat doesn't report as an error.
  const cutOff = status === "ready" && last !== undefined && !messageSources(last);
  const problem = error ? errorText(error) : cutOff ? "The answer was cut off before it finished." : undefined;

  useEffect(() => {
    const { scrollHeight } = document.documentElement;
    if (scrollHeight - window.innerHeight - window.scrollY < FOLLOW_WITHIN_PX) bottom.current?.scrollIntoView();
  }, [messages, problem]);

  function ask(question: string) {
    const text = question.trim();
    if (!text || busy) return;
    setInput("");
    void sendMessage({ text });
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    ask(input);
  }

  return (
    <>
      <div className="flex flex-1 flex-col gap-6 py-8">
        {messages.length === 0 && <Examples questions={examples} onPick={ask} />}
        {messages.map((message) => (
          <Message
            key={message.id}
            message={message}
            streaming={answering && message === last}
            onOpenSource={setOpenSource}
          />
        ))}
        {busy && !answering && (
          <p role="status" className="animate-pulse text-zinc-500 dark:text-zinc-400">
            Reading the filings…
          </p>
        )}
        {problem && (
          <div
            role="alert"
            className="flex items-center justify-between gap-4 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
          >
            {problem}
            <button
              type="button"
              onClick={() => void regenerate()}
              className="shrink-0 rounded-lg border border-current px-3 py-1 font-medium"
            >
              Retry
            </button>
          </div>
        )}
        {/* The margin keeps the last line clear of the sticky form and footer. */}
        <div ref={bottom} className="scroll-mb-48" />
      </div>

      <form onSubmit={onSubmit} className="sticky bottom-0 flex flex-col gap-2 bg-background pb-4 pt-2">
        <div className="flex gap-2">
          <input
            value={input}
            onChange={(event) => setInput(event.target.value)}
            aria-label="Your question"
            placeholder="Ask about Alphabet, Meta, Amazon or Tesla"
            className="min-w-0 flex-1 rounded-xl border border-zinc-300 bg-transparent px-4 py-2 dark:border-zinc-700"
          />
          <button
            type="submit"
            disabled={busy || !input.trim()}
            className="rounded-xl bg-foreground px-4 py-2 font-medium text-background disabled:opacity-40"
          >
            Ask
          </button>
        </div>
        <footer className="text-xs text-zinc-500 dark:text-zinc-400">
          Answers come only from the 8 SEC 10-K filings. Questions are sent to Google Gemini&apos;s free tier,
          and Google may use them to improve its products.
        </footer>
      </form>

      {openSource && <SourceDrawer citation={openSource} onClose={() => setOpenSource(undefined)} />}
    </>
  );
}
