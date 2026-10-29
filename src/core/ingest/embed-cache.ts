import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import { countTokens } from "@/core/ingest/tokens";
import { MAX_BATCH, type EmbedKind, type Embedder } from "@/core/providers/embeddings";

// Content-addressed embedding cache (PLAN.md §1 C1): one JSON vector per file at
// .cache/embeddings/<first 2 hex>/<sha256>.json, keyed by
// sha256(model | dim | taskType | text). Re-ingesting, or ingesting into Neon,
// reuses every vector already paid for. A different model, dimension or task
// type is a different key, so a stale vector can't be served.

/** Where cached vectors live (gitignored). */
export const EMBED_CACHE_DIR = ".cache/embeddings";

/**
 * Approximate tokens per request. Gemini's free tier allows 30k embedding tokens
 * per minute, so a request over that can never succeed; a 100-chunk batch of the
 * corpus is about 37k. 20k leaves margin because cl100k_base isn't Gemini's tokenizer.
 */
export const BATCH_TOKEN_BUDGET = 20_000;

/**
 * Splits texts into consecutive batches of at most `maxTexts` texts and
 * `maxTokens` approximate tokens. A single text over the budget goes alone.
 */
export function tokenBatches<T>(items: T[], text: (item: T) => string, maxTexts: number, maxTokens: number): T[][] {
  const batches: T[][] = [];
  let current: T[] = [];
  let tokens = 0;
  for (const item of items) {
    const n = countTokens(text(item));
    if (current.length && (current.length === maxTexts || tokens + n > maxTokens)) {
      batches.push(current);
      current = [];
      tokens = 0;
    }
    current.push(item);
    tokens += n;
  }
  if (current.length) batches.push(current);
  return batches;
}

export function cacheKey(model: string, dim: number, taskType: string, text: string): string {
  return createHash("sha256").update(`${model}|${dim}|${taskType}|${text}`).digest("hex");
}

const fileFor = (dir: string, key: string) => path.join(dir, key.slice(0, 2), `${key}.json`);

/** The cached vector, or undefined if missing or unreadable (then it's re-embedded and overwritten). */
async function read(file: string, dim: number): Promise<number[] | undefined> {
  try {
    const vector: unknown = JSON.parse(await readFile(file, "utf8"));
    return Array.isArray(vector) && vector.length === dim ? (vector as number[]) : undefined;
  } catch {
    return undefined;
  }
}

/** Write-then-rename, so an interrupted run never leaves a half-written entry. */
async function write(file: string, vector: number[]): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(vector));
  await rename(tmp, file);
}

export interface CachedEmbeddings {
  /** One vector per input text, in order. */
  vectors: number[][];
  hits: number;
  /** Texts sent to the provider (duplicates within one call count once). */
  embedded: number;
}

/**
 * Embeds `texts`, serving cached vectors first and sending only misses to the
 * provider in batches that fit `tokenBudget`. Each batch is written to the cache
 * as soon as it returns, so an interrupted ingest resumes where it stopped.
 */
export async function embedWithCache(
  embedder: Embedder,
  texts: string[],
  kind: EmbedKind,
  { dir = EMBED_CACHE_DIR, tokenBudget = BATCH_TOKEN_BUDGET }: { dir?: string; tokenBudget?: number } = {},
): Promise<CachedEmbeddings> {
  const taskType = embedder.taskType(kind);
  const keys = texts.map((text) => cacheKey(embedder.model, embedder.dim, taskType, text));
  const found = new Map<string, number[]>();
  const misses = new Map<string, string>(); // key → text

  for (const [i, key] of keys.entries()) {
    if (found.has(key) || misses.has(key)) continue;
    const vector = await read(fileFor(dir, key), embedder.dim);
    if (vector) found.set(key, vector);
    else misses.set(key, texts[i]);
  }
  const hits = keys.filter((key) => found.has(key)).length;

  for (const slice of tokenBatches([...misses], ([, text]) => text, MAX_BATCH, tokenBudget)) {
    const vectors = await embedder.embed(slice.map(([, text]) => text), kind);
    for (const [j, [key]] of slice.entries()) {
      await write(fileFor(dir, key), vectors[j]);
      found.set(key, vectors[j]);
    }
  }

  return { vectors: keys.map((key) => found.get(key)!), hits, embedded: misses.size };
}
