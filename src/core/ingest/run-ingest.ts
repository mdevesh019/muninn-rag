import type { DomainConfig } from "@/core/domain";
import { embedWithCache } from "@/core/ingest/embed-cache";
import type { ChunkedDoc } from "@/core/ingest/report";
import { upsertDocument, upsertIndexMeta, type EmbeddedChunk, type Queryable } from "@/core/ingest/upsert";
import type { Embedder } from "@/core/providers/embeddings";

// Core ingestion (PLAN.md §1 C1): discover → load → chunk, then embed every
// chunk through the cache, then write. All embedding (slow, quota-bound) happens
// before any write, so a quota failure leaves the database untouched and no
// transaction stays open while waiting on the API. index_meta is written last.

/** Discovers, loads and chunks every source of the domain. No env, database or API. */
export async function loadAndChunk(domain: DomainConfig): Promise<ChunkedDoc[]> {
  const docs: ChunkedDoc[] = [];
  for (const ref of await domain.ingest.discover()) {
    const doc = await domain.ingest.load(ref);
    docs.push({ ref, doc, ...domain.ingest.chunk(doc) });
  }
  return docs;
}

/** What gets embedded for a chunk: its context header, a blank line, then its content. */
export const embedText = (contextHeader: string, content: string) => `${contextHeader}\n\n${content}`;

export interface IngestSummary {
  documents: number;
  sections: number;
  chunks: number;
  /** Texts sent to the embedding API. */
  embedded: number;
  hits: number;
}

export interface IngestDeps {
  db: Queryable;
  embedder: Embedder;
  log?: (line: string) => void;
}

/** Embeds and stores already-chunked documents, then records index_meta. */
export async function runIngest(
  domain: DomainConfig,
  docs: ChunkedDoc[],
  { db, embedder, log = console.log }: IngestDeps,
): Promise<IngestSummary> {
  const summary: IngestSummary = { documents: 0, sections: 0, chunks: 0, embedded: 0, hits: 0 };

  log(`Embedding with ${embedder.model}/${embedder.dim} (${embedder.taskType("document")})`);
  const prepared: { item: ChunkedDoc; embedded: EmbeddedChunk[] }[] = [];
  for (const item of docs) {
    const headers = item.chunks.map((c) => domain.contextHeader(c));
    const texts = item.chunks.map((c, i) => embedText(headers[i], c.content));
    const { vectors, hits, embedded } = await embedWithCache(embedder, texts, "document");
    summary.embedded += embedded;
    summary.hits += hits;
    prepared.push({
      item,
      embedded: item.chunks.map((c, i) => ({ ...c, contextHeader: headers[i], embedding: vectors[i] })),
    });
    log(`  ${item.ref.id}: ${texts.length} chunks · embedded via API: ${embedded} · cache hits: ${hits}`);
  }

  log(`Writing to the database`);
  for (const { item, embedded } of prepared) {
    await upsertDocument(db, domain.id, item.doc, item.sections, embedded);
    summary.documents += 1;
    summary.sections += item.sections.length;
    summary.chunks += embedded.length;
    log(`  ${item.ref.id}: ${item.sections.length} sections · ${embedded.length} chunks`);
  }

  await upsertIndexMeta(db, {
    domain: domain.id,
    embeddingModel: embedder.model,
    embeddingDim: embedder.dim,
    chunkerVersion: domain.chunkerVersion,
  });
  log(`index_meta: ${domain.id} · ${embedder.model}/${embedder.dim} · ${domain.chunkerVersion}`);

  return summary;
}

export const formatSummary = (s: IngestSummary) =>
  `${s.documents} documents · ${s.sections} sections · ${s.chunks} chunks · embedded via API: ${s.embedded} · cache hits: ${s.hits}`;
