import { parseArgs } from "node:util";

import { resourceFromAttributes } from "@opentelemetry/resources";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";

import { closeDb, getDb } from "@/core/db/client";
import { getEnv } from "@/core/env";
import { PRESETS, type PresetName } from "@/core/pipeline/presets";
import { runPipeline } from "@/core/pipeline/run-pipeline";
import { cachedQueryEmbedder } from "@/core/pipeline/steps/embed";
import type { ContextSource } from "@/core/pipeline/types";
import { getEmbedder } from "@/core/providers/embeddings";
import { getLlm } from "@/core/providers/llm";
import { startTracing, type Tracing } from "@/core/trace/langfuse";
import { TRACER_NAME } from "@/core/trace/otel";
import type { StepTrace } from "@/core/trace/types";
import { getDomain } from "@/domains/registry";

// pnpm ask "<question>" [--domain sec-10k] [--preset naive] [--sources]
// Runs the pipeline from the terminal: streams the answer, then prints the
// citations, the trace and, with --sources, every block sent to the model.
// Query vectors go through .cache/embeddings, so a repeated question costs no
// Gemini quota. With the LANGFUSE_* keys set, the run is also sent to Langfuse.

const USAGE = 'Usage: pnpm ask "<question>" [--domain sec-10k] [--preset naive] [--sources]';

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** e.g. "META · FY2025 · Item 7". Reads the domain's metadata, which scripts may name. */
function where(metadata: Record<string, unknown>): string {
  const { company, fiscalYear, item } = metadata;
  return [company, fiscalYear && `FY${fiscalYear}`, item ? `Item ${item}` : "no item"].filter(Boolean).join(" · ");
}

function printTable(rows: string[][]): void {
  const widths = rows[0].map((_, col) => Math.max(...rows.map((row) => row[col].length)));
  for (const row of rows) console.log(row.map((cell, col) => cell.padEnd(widths[col])).join("  ").trimEnd());
}

function printSources(sources: ContextSource[], cited: Set<string>): void {
  console.log("\nSources sent to the model:");
  printTable([
    ["label", "cited", "distance", "tokens", "context header"],
    ...sources.map((s) => [
      s.label,
      cited.has(s.label) ? "✓" : "",
      s.distance.toFixed(4),
      String(s.tokenCount),
      truncate(s.contextHeader.split("\n")[0], 100),
    ]),
  ]);
}

function printTrace(trace: StepTrace[], totalMs: number): void {
  console.log("\nTrace:");
  printTable([
    ["step", "status", "start", "ms", "tokens", "note"],
    ...trace.map((step) => [
      step.name,
      step.status,
      `+${Math.round(step.startMs)}`,
      String(Math.round(step.durationMs)),
      step.usage ? `in=${step.usage.inputTokens} out=${step.usage.outputTokens}` : "",
      step.note ?? "",
    ]),
  ]);
  console.log(`total ${Math.round(totalMs)} ms`);
}

let tracing: Tracing | undefined;

/** Sends the spans before exit. Langfuse being down never fails the command. */
async function flushTracing(): Promise<void> {
  try {
    await tracing?.flush();
  } catch (error) {
    // A refused connection is an AggregateError with an empty message but a `code`.
    const { message, code } = error as { message?: string; code?: string };
    console.warn(`tracing: couldn't send the trace (${message || code || error})`);
  }
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      domain: { type: "string", default: "sec-10k" },
      preset: { type: "string", default: "naive" },
      sources: { type: "boolean", default: false },
    },
  });
  const question = positionals.join(" ").trim();
  if (!question) throw new Error(USAGE);
  if (!(values.preset in PRESETS)) {
    throw new Error(`Unknown preset "${values.preset}". Known presets: ${Object.keys(PRESETS).join(", ")}`);
  }
  const domain = getDomain(values.domain);
  const preset = values.preset as PresetName;

  const env = getEnv();
  tracing = startTracing(env, (processor) => {
    // Without a name, OpenTelemetry reports the full path of the node binary.
    const resource = resourceFromAttributes({ "service.name": TRACER_NAME });
    new NodeTracerProvider({ resource, spanProcessors: [processor] }).register();
  });
  console.log(tracing ? `tracing on (${env.LANGFUSE_BASE_URL})` : "tracing off");

  console.log(`Q: ${question}\n`);
  const result = await runPipeline({
    domain,
    config: PRESETS[preset],
    question,
    deps: { db: getDb(), llm: getLlm(), embedQuery: cachedQueryEmbedder(getEmbedder()) },
    onText: (delta) => process.stdout.write(delta),
  });
  process.stdout.write("\n");

  console.log(`\nCitations (${result.citations.length} of ${result.sources.length} sources cited):`);
  if (result.citations.length) {
    printTable([
      ["label", "filing", "section", "chars", "chunk"],
      ...result.citations.map((c) => [
        c.label,
        where(c.metadata),
        truncate(c.sectionPath.join(" › "), 70),
        `${c.charStart}–${c.charEnd}`,
        c.chunkId.slice(0, 8),
      ]),
    ]);
  } else {
    console.log("(none)");
  }
  if (result.unknownLabels.length) {
    console.log(`Cited labels that weren't sources: ${result.unknownLabels.join(", ")}`);
  }

  if (values.sources) printSources(result.sources, new Set(result.citations.map((c) => c.label)));
  printTrace(result.trace, result.totalMs);
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(flushTracing)
  .finally(closeDb);
