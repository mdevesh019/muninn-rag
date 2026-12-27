import { parseArgs } from "node:util";

import { DefaultChatTransport, readUIMessageStream } from "ai";
import { z } from "zod";

import type { Citation } from "@/core/pipeline/citations";
import type { ChatMessage } from "@/core/pipeline/ui-message";
import { filters } from "@/domains/sec-10k/config";
import smokeJson from "@/domains/sec-10k/smoke.json";

// pnpm smoke --url <base>: posts the 5 smoke questions to <base>/api/chat, one at a
// time, and checks that each answer cites the right filing. It reads the stream with
// the same AI SDK client the browser uses. Exits 1 if any question fails.
//
// PASS means at least one cited source matches the expected company, fiscal year and
// one of the items. It doesn't check that the answer itself is right; that's C2's evals.

const USAGE = "Usage: pnpm smoke --url <base>, e.g. pnpm smoke --url http://localhost:3000";

/** Per question. The first local one includes loading the model. */
const TIMEOUT_MS = 120_000;

const { company, fiscalYear, item } = filters.shape;
const questionsSchema = z.array(
  z.object({
    question: z.string().min(1),
    expected: z.object({ company, fiscalYear, items: z.array(item).min(1) }),
  }),
);
type Expected = z.infer<typeof questionsSchema>[number]["expected"];

async function ask(transport: DefaultChatTransport<ChatMessage>, question: string): Promise<Citation[]> {
  const stream = await transport.sendMessages({
    trigger: "submit-message",
    chatId: "smoke",
    messageId: undefined,
    messages: [{ id: "1", role: "user", parts: [{ type: "text", text: question }] }],
    abortSignal: AbortSignal.timeout(TIMEOUT_MS),
  });

  // Each item is the whole message so far, so the last one is the finished message.
  let message: ChatMessage | undefined;
  for await (const snapshot of readUIMessageStream<ChatMessage>({ stream, terminateOnError: true })) {
    message = snapshot;
  }
  const sources = message?.parts.find((part) => part.type === "data-sources");
  if (!sources) throw new Error("the stream ended without a data-sources part");
  return Object.values(sources.data);
}

function matches({ metadata }: Citation, expected: Expected): boolean {
  return (
    metadata.company === expected.company &&
    metadata.fiscalYear === expected.fiscalYear &&
    expected.items.some((expectedItem) => expectedItem === metadata.item)
  );
}

function where(c: Citation): string {
  return `${c.metadata.company} · FY${c.metadata.fiscalYear} · Item ${c.metadata.item}`;
}

/** `fetch failed` says nothing on its own; the reason is in `cause`. */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const code = (error.cause as { code?: string } | undefined)?.code;
  return code ? `${error.message} (${code})` : error.message;
}

function printRow(result: string, time: string, cited: string, question: string): void {
  console.log(`${result.padEnd(6)}  ${time.padStart(6)}  ${cited.padEnd(30)}  ${question}`);
}

async function main() {
  const { values } = parseArgs({ options: { url: { type: "string" } } });
  if (!values.url || !URL.canParse(values.url)) throw new Error(USAGE);
  const transport = new DefaultChatTransport<ChatMessage>({ api: new URL("/api/chat", values.url).href });
  const questions = questionsSchema.parse(smokeJson);

  let passed = 0;
  printRow("result", "time", "matching citation", "question");
  for (const { question, expected } of questions) {
    const started = performance.now();
    let match: Citation | undefined;
    let problem = "";
    try {
      const cited = await ask(transport, question);
      match = cited.find((c) => matches(c, expected));
      problem = `cited ${[...new Set(cited.map(where))].join(", ") || "nothing"}`;
    } catch (error) {
      problem = describe(error);
    }

    const time = `${((performance.now() - started) / 1000).toFixed(1)}s`;
    printRow(match ? "PASS" : "FAIL", time, match ? `[${match.label}] ${where(match)}` : "–", question);
    if (match) passed++;
    else {
      const { company, fiscalYear, items } = expected;
      console.log(`        expected ${company} · FY${fiscalYear} · Item ${items.join(" or ")}; ${problem}`);
    }
  }

  console.log(`\n${passed}/${questions.length} passed`);
  if (passed < questions.length) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
