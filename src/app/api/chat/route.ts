import { createUIMessageStream, createUIMessageStreamResponse, type UIMessageStreamWriter } from "ai";
import { after } from "next/server";
import { z } from "zod";

import { PRESETS } from "@/core/pipeline/presets";
import { runPipeline } from "@/core/pipeline/run-pipeline";
import type { ChatMessage } from "@/core/pipeline/ui-message";
import { flushSpans } from "@/core/trace/otel";
import type { StepTrace } from "@/core/trace/types";
import { getDomain } from "@/domains/registry";

// POST /api/chat (PLAN.md §3.1, C1 subset): runs the naive pipeline on the last user
// message and streams the answer as an AI SDK UI message stream: text, one `data-step`
// per finished step, then one `data-sources` with the cited sources.
//
// An invalid request gets JSON `{error}` with status 400. Once the stream starts, the
// status 200 is already sent, so a later failure arrives as an `error` part instead.

/** Seconds. Vercel stops the function after this. */
export const maxDuration = 60;

const DOMAIN = "sec-10k";

/** Keeps the question well inside the model's context window next to the 5,000-token sources. */
const MAX_QUESTION_CHARS = 2_000;

/** The body `useChat` sends → the question. Earlier messages are ignored: C1 has no follow-ups. */
const questionSchema = z
  .object({
    messages: z
      .array(
        z.object({
          role: z.enum(["system", "user", "assistant"]),
          parts: z.array(z.object({ type: z.string(), text: z.string().optional() })),
        }),
      )
      .min(1),
  })
  .transform(({ messages }) => messages[messages.length - 1])
  .refine((message) => message.role === "user", "the last message must be from the user")
  .transform(({ parts }) =>
    parts
      .filter((part) => part.type === "text")
      .map((part) => part.text ?? "")
      .join("\n")
      .trim(),
  )
  .pipe(
    z
      .string()
      .min(1, "the question is empty")
      .max(MAX_QUESTION_CHARS, `the question is longer than ${MAX_QUESTION_CHARS} characters`),
  );

function badRequest(error: string): Response {
  return Response.json({ error }, { status: 400 });
}

/** A failed step's note is the raw error (SQL, hosts, provider account ids): not for the browser. */
function publicStep(step: StepTrace): StepTrace {
  return step.status === "error" ? { ...step, note: undefined } : step;
}

async function streamAnswer(question: string, writer: UIMessageStreamWriter<ChatMessage>): Promise<void> {
  const id = "answer";
  let textStarted = false;

  writer.write({ type: "start" });
  const { citations } = await runPipeline({
    domain: getDomain(DOMAIN),
    config: PRESETS.naive,
    question,
    onStep: (step) => writer.write({ type: "data-step", data: publicStep(step) }),
    onText: (delta) => {
      if (!textStarted) writer.write({ type: "text-start", id });
      textStarted = true;
      writer.write({ type: "text-delta", id, delta });
    },
  });
  if (textStarted) writer.write({ type: "text-end", id });

  writer.write({ type: "data-sources", data: Object.fromEntries(citations.map((c) => [c.label, c])) });
  writer.write({ type: "finish" });
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("the body must be JSON");
  }
  const parsed = questionSchema.safeParse(body);
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues.map(({ path, message }) => (path.length ? `${path.join(".")}: ${message}` : message)).join("; "),
    );
  }

  let run: Promise<void> | undefined;
  const stream = createUIMessageStream<ChatMessage>({
    execute: ({ writer }) => (run = streamAnswer(parsed.data, writer)),
    onError: (error) => {
      console.error("[chat]", error);
      return "Something went wrong while answering. Please try again.";
    },
  });

  // Waits for the run too: if the client disconnects, the response ends before the run does.
  after(async () => {
    await Promise.allSettled([run]);
    await flushSpans();
  });

  return createUIMessageStreamResponse({ stream });
}
