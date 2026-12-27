import { memo, useEffect, useRef, useState } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import type { Citation } from "@/core/pipeline/citations";

import { splitAtChunk, tableHeaderAt } from "./highlight";
import { tidyMarkdown } from "./tidy-markdown";

/** What GET /api/sources/:sectionId returns. */
export interface SourceSection {
  text: string;
  path: string[];
  title: string;
  company: string;
  fiscalYear: number;
  sourceUrl: string;
}

const GENERIC_ERROR = "The source could not be loaded.";

async function fetchSection(sectionId: string, signal: AbortSignal): Promise<SourceSection> {
  const response = await fetch(`/api/sources/${sectionId}`, { signal });
  if (response.ok) return response.json();
  const body = await response.json().catch(() => undefined);
  throw new Error(body?.error ?? GENERIC_ERROR);
}

const components: Components = {
  // Filing tables can be wider than the drawer, so each one scrolls on its own.
  table: ({ children }) => (
    <div className="my-4 overflow-x-auto">
      <table className="w-full border-collapse text-xs tabular-nums">{children}</table>
    </div>
  ),
  tr: ({ children }) => <tr className="border-b border-zinc-300 dark:border-zinc-700">{children}</tr>,
  th: ({ children }) => <th className="px-2 py-1 text-left font-semibold empty:p-0">{children}</th>,
  td: ({ children }) => <td className="px-2 py-1 align-top">{children}</td>,
  p: ({ children }) => <p className="my-3">{children}</p>,
  ul: ({ children }) => <ul className="my-3 list-disc pl-6">{children}</ul>,
  ol: ({ children, start }) => (
    <ol start={start} className="my-3 list-decimal pl-6">
      {children}
    </ol>
  ),
  // Charts are image files next to the filing on EDGAR, which the export doesn't include.
  img: () => <span className="italic opacity-70">[Chart: see the original filing]</span>,
};

function Passage({ markdown }: { markdown: string }) {
  return (
    <Markdown remarkPlugins={[remarkGfm]} components={components}>
      {tidyMarkdown(markdown)}
    </Markdown>
  );
}

/** Memoized: Item 8 is about 180,000 characters, too much to render again on every streamed token. */
const HighlightedSection = memo(function HighlightedSection({
  text,
  charStart,
  charEnd,
}: {
  text: string;
  charStart: number;
  charEnd: number;
}) {
  const mark = useRef<HTMLElement>(null);
  useEffect(() => {
    // Braces matter: newer browsers return a promise here, which React would take for a cleanup function.
    mark.current?.scrollIntoView({ block: "start" });
  }, []);

  const { before, chunk, after } = splitAtChunk(text, charStart, charEnd);
  return (
    <>
      <Passage markdown={before} />
      <mark
        ref={mark}
        className="block scroll-mt-16 rounded-md border-l-4 border-amber-500 bg-amber-100 px-3 py-px text-inherit dark:bg-amber-950"
      >
        <Passage markdown={tableHeaderAt(text, charStart) + chunk} />
      </mark>
      <Passage markdown={tableHeaderAt(text, charEnd) + after.replace(/^\n/, "")} />
    </>
  );
});

/** The full source section behind a citation, with the cited chunk highlighted. Mount it to open it. */
export function SourceDrawer({ citation, onClose }: { citation: Citation; onClose: () => void }) {
  const { sectionId, charStart, charEnd } = citation;
  const dialog = useRef<HTMLDialogElement>(null);
  const [section, setSection] = useState<SourceSection>();
  const [error, setError] = useState<string>();

  // A modal <dialog> brings Esc to close, a focus trap, and focus back on the chip afterwards.
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchSection(sectionId, controller.signal).then(setSection, (reason: unknown) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : GENERIC_ERROR);
    });
    return () => controller.abort();
  }, [sectionId]);

  const close = () => dialog.current?.close();

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      // The panel covers the whole dialog, so a click on the dialog itself is on the backdrop.
      onClick={(event) => event.target === event.currentTarget && close()}
      aria-labelledby="source-title"
      className="m-0 ml-auto h-dvh max-h-none w-full max-w-3xl bg-background text-foreground shadow-2xl backdrop:bg-black/40"
    >
      <div className="flex h-full flex-col">
        <header className="flex items-start justify-between gap-4 border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <div className="min-w-0">
            <h2 id="source-title" className="font-semibold">
              {citation.documentTitle}
            </h2>
            <p className="mt-0.5 text-sm text-zinc-600 dark:text-zinc-400">{citation.sectionPath.join(" › ")}</p>
            <a
              href={citation.sourceUri}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-block text-sm text-blue-700 underline dark:text-blue-300"
            >
              Open the filing on EDGAR
            </a>
          </div>
          <button
            type="button"
            onClick={close}
            className="shrink-0 rounded-lg border border-zinc-300 px-3 py-1 text-sm font-medium dark:border-zinc-700"
          >
            Close
          </button>
        </header>
        <div className="flex-1 overflow-y-auto overscroll-contain break-words px-5 py-2 text-sm leading-6">
          {section ? (
            <HighlightedSection text={section.text} charStart={charStart} charEnd={charEnd} />
          ) : error ? (
            <p role="alert" className="my-3 text-red-700 dark:text-red-300">
              {error}
            </p>
          ) : (
            <p role="status" className="my-3 animate-pulse text-zinc-500 dark:text-zinc-400">
              Loading the source…
            </p>
          )}
        </div>
      </div>
    </dialog>
  );
}
