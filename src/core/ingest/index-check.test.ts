import { describe, expect, it } from "vitest";

import {
  checkIndexMeta,
  chunkerWarning,
  IndexCompatibilityError,
  type IndexMetaRow,
} from "./index-check";

const env = { EMBEDDING_MODEL: "gemini-embedding-001", EMBEDDING_DIM: 768 };

const row: IndexMetaRow = {
  domain: "sec-10k",
  embeddingModel: "gemini-embedding-001",
  embeddingDim: 768,
  chunkerVersion: "sec-10k-v2",
  builtAt: new Date("2026-10-29T10:00:00Z"),
};

describe("checkIndexMeta", () => {
  it("returns the row when model and dimension match", () => {
    expect(checkIndexMeta("sec-10k", env, row)).toBe(row);
  });

  it("rejects a dimension mismatch with the exact message", () => {
    expect(() => checkIndexMeta("sec-10k", { ...env, EMBEDDING_DIM: 384 }, row)).toThrow(
      new IndexCompatibilityError(
        "Embedding index mismatch for sec-10k: env EMBEDDING_MODEL=gemini-embedding-001, EMBEDDING_DIM=384, " +
          "but index_meta has gemini-embedding-001/768. Fix the env vars or re-run pnpm ingest.",
      ),
    );
  });

  it("rejects a model mismatch even when the dimension matches", () => {
    expect(() =>
      checkIndexMeta("sec-10k", { ...env, EMBEDDING_MODEL: "text-embedding-004" }, row),
    ).toThrow(
      "Embedding index mismatch for sec-10k: env EMBEDDING_MODEL=text-embedding-004, EMBEDDING_DIM=768, " +
        "but index_meta has gemini-embedding-001/768.",
    );
  });

  it("rejects a missing row", () => {
    expect(() => checkIndexMeta("sec-10k", env, undefined)).toThrow(
      new IndexCompatibilityError("No index for sec-10k. Run pnpm ingest --domain sec-10k."),
    );
  });

  it("throws an IndexCompatibilityError", () => {
    expect(() => checkIndexMeta("sec-10k", env, undefined)).toThrow(IndexCompatibilityError);
  });
});

describe("chunkerWarning", () => {
  it("is undefined when the chunker version matches", () => {
    expect(chunkerWarning(row, "sec-10k-v2")).toBeUndefined();
  });

  it("names both versions when they differ", () => {
    expect(chunkerWarning(row, "sec-10k-v3")).toBe(
      "Index for sec-10k was built with chunker sec-10k-v2, but the domain is now sec-10k-v3. " +
        "Re-run pnpm ingest --domain sec-10k.",
    );
  });
});
