import type { Citation } from "@/core/pipeline/citations";

const CHIP = "mx-0.5 inline-block whitespace-nowrap rounded-full px-2 text-xs leading-5";

/** `META · FY2025 · Item 8`. A filing exported as one full document has no item. */
function chipText({ metadata, documentTitle }: Citation): string {
  const { company, fiscalYear, item } = metadata;
  const parts = [company, fiscalYear && `FY${fiscalYear}`, item && `Item ${item}`];
  return parts.filter(Boolean).join(" · ") || documentTitle;
}

/**
 * The chip for one [S#]. Sources arrive after the text, so while `pending` it
 * shows the bare label. A label that still has no source once the answer is
 * done was made up by the model, and is marked as such. Clicking a chip with a
 * source opens it in the source drawer.
 */
export function CitationChip({
  label,
  citation,
  pending,
  onOpen,
}: {
  label: string;
  citation: Citation | undefined;
  pending: boolean;
  onOpen: (citation: Citation) => void;
}) {
  if (!citation) {
    return (
      <span
        className={`${CHIP} border border-dashed border-zinc-400 text-zinc-500 dark:border-zinc-600 dark:text-zinc-400`}
        title={pending ? undefined : "The model cited a source it wasn't given"}
      >
        {pending ? label : `${label}: no source`}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onOpen(citation)}
      className={`${CHIP} cursor-pointer bg-blue-100 text-blue-900 hover:bg-blue-200 dark:bg-blue-950 dark:text-blue-200 dark:hover:bg-blue-900`}
      title={`${label}: ${citation.sectionPath.join(" › ")}`}
    >
      {chipText(citation)}
    </button>
  );
}
