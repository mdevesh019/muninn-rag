import { sql } from "drizzle-orm";
import {
  check,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  vector,
} from "drizzle-orm/pg-core";

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

// C1 tables from PLAN.md §4. Domain fields live in `metadata`, never in columns.
// `CREATE EXTENSION vector` is a custom migration (drizzle/0000_*), applied before these tables.

export const documents = pgTable(
  "documents",
  {
    id: uuid().primaryKey().defaultRandom(),
    domain: text().notNull(),
    sourceUri: text("source_uri").notNull(),
    title: text().notNull(),
    metadata: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    contentHash: text("content_hash").notNull(),
    ingestedAt: timestamp("ingested_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.domain, t.sourceUri)],
);

// What the source viewer renders.
export const sections = pgTable(
  "sections",
  {
    id: uuid().primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    ordinal: integer().notNull(),
    path: text().array().notNull(),
    text: text().notNull(),
    metadata: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [index("sections_doc_idx").on(t.documentId, t.ordinal)],
);

export const chunks = pgTable(
  "chunks",
  {
    id: uuid().primaryKey().defaultRandom(),
    domain: text().notNull(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    sectionId: uuid("section_id")
      .notNull()
      .references(() => sections.id, { onDelete: "cascade" }),
    ordinal: integer().notNull(),
    kind: text({ enum: ["text", "table"] }).notNull(),
    // Shown and cited.
    content: text().notNull(),
    // Embedded together with content.
    contextHeader: text("context_header").notNull(),
    // Offsets into sections.text for highlighting.
    charStart: integer("char_start").notNull(),
    charEnd: integer("char_end").notNull(),
    tokenCount: integer("token_count").notNull(),
    // Denormalized filter fields, e.g. {company, fiscalYear, item}; tables add {units}.
    metadata: jsonb().$type<Record<string, unknown>>().notNull(),
    embedding: vector({ dimensions: 768 }).notNull(),
    // Exists from C1 so full-text search (C3) needs no re-ingest.
    tsv: tsvector().generatedAlwaysAs(
      sql`to_tsvector('english', context_header || ' ' || content)`,
    ),
  },
  (t) => [
    check("chunks_kind_check", sql`${t.kind} IN ('text', 'table')`),
    index("chunks_embedding_hnsw").using("hnsw", t.embedding.op("vector_cosine_ops")),
    index("chunks_tsv_gin").using("gin", t.tsv),
    index("chunks_metadata_gin").using("gin", t.metadata.op("jsonb_path_ops")),
    index("chunks_domain_idx").on(t.domain),
    index("chunks_section_idx").on(t.sectionId),
  ],
);

// Checked at boot: the index must match EMBEDDING_MODEL/EMBEDDING_DIM (T15).
export const indexMeta = pgTable("index_meta", {
  domain: text().primaryKey(),
  embeddingModel: text("embedding_model").notNull(),
  embeddingDim: integer("embedding_dim").notNull(),
  chunkerVersion: text("chunker_version").notNull(),
  builtAt: timestamp("built_at", { withTimezone: true }).notNull().defaultNow(),
});
