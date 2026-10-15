import { z } from "zod";

// The only module that reads process.env (CLAUDE.md). Variables: PLAN.md §6.1.

// "is required" only when missing; other issues keep zod's message.
const required = {
  error: (issue: { input?: unknown }) => (issue.input === undefined ? "is required" : undefined),
};

const schema = z.object({
  DATABASE_URL: z.url(required),

  LLM_BASE_URL: z.url(required),
  LLM_API_KEY: z.string(required),
  LLM_MODEL: z.string(required),

  EMBEDDING_MODEL: z.string(required),
  // String first: z.coerce turns a missing value into NaN, which would hide "is required".
  EMBEDDING_DIM: z.string(required).pipe(z.coerce.number<string>().int().positive()),

  GOOGLE_GENERATIVE_AI_API_KEY: z.string(required),

  // Optional, but all three or none (checked in parseEnv).
  LANGFUSE_BASE_URL: z.url().optional(),
  LANGFUSE_PUBLIC_KEY: z.string().optional(),
  LANGFUSE_SECRET_KEY: z.string().optional(),

  // Scripts only (ingest:facts User-Agent).
  SEC_USER_AGENT: z.string().optional(),
});

const LANGFUSE_KEYS = [
  "LANGFUSE_BASE_URL",
  "LANGFUSE_PUBLIC_KEY",
  "LANGFUSE_SECRET_KEY",
] as const;

export type Env = z.infer<typeof schema> & { tracingEnabled: boolean };

type Source = Record<string, string | undefined>;

/** Validates `source` and throws one error listing every problem. */
export function parseEnv(source: Source): Env {
  // An empty value (`FOO=` in a .env file) counts as unset.
  const vars: Source = {};
  for (const key of Object.keys(schema.shape)) {
    const value = source[key]?.trim();
    if (value) vars[key] = value;
  }

  const problems: string[] = [];

  const result = schema.safeParse(vars);
  if (!result.success) {
    for (const issue of result.error.issues) {
      problems.push(`${issue.path.join(".")}: ${issue.message}`);
    }
  }

  const missingLangfuse = LANGFUSE_KEYS.filter((key) => !vars[key]);
  if (missingLangfuse.length > 0 && missingLangfuse.length < LANGFUSE_KEYS.length) {
    problems.push(
      `${LANGFUSE_KEYS.join(", ")}: set all three or none (missing ${missingLangfuse.join(", ")})`,
    );
  }

  if (!result.success || problems.length > 0) {
    throw new Error(
      `Invalid environment variables:\n${problems.map((p) => `  - ${p}`).join("\n")}`,
    );
  }

  return { ...result.data, tracingEnabled: missingLangfuse.length === 0 };
}

let cached: Env | undefined;

/** The validated env, parsed from process.env on first call. */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
