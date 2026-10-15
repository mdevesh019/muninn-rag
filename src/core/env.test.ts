import { describe, expect, it } from "vitest";
import { parseEnv } from "./env";

const valid = {
  DATABASE_URL: "postgres://rag:rag@localhost:5432/rag",
  LLM_BASE_URL: "http://localhost:11434/v1",
  LLM_API_KEY: "ollama",
  LLM_MODEL: "gpt-oss:20b",
  EMBEDDING_MODEL: "gemini-embedding-001",
  EMBEDDING_DIM: "768",
  GOOGLE_GENERATIVE_AI_API_KEY: "test-key",
};

const langfuse = {
  LANGFUSE_BASE_URL: "http://localhost:3001",
  LANGFUSE_PUBLIC_KEY: "pk-lf-test",
  LANGFUSE_SECRET_KEY: "sk-lf-test",
};

function errorOf(source: Record<string, string | undefined>): string {
  try {
    parseEnv(source);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("expected parseEnv to throw");
}

describe("parseEnv", () => {
  it("parses a valid env, with EMBEDDING_DIM as a number", () => {
    const env = parseEnv(valid);
    expect(env.EMBEDDING_DIM).toBe(768);
    expect(env.DATABASE_URL).toBe(valid.DATABASE_URL);
  });

  it("names every missing variable in one error", () => {
    const message = errorOf({ ...valid, DATABASE_URL: undefined, LLM_MODEL: undefined });
    expect(message).toContain("DATABASE_URL: is required");
    expect(message).toContain("LLM_MODEL: is required");
  });

  it("reports a missing EMBEDDING_DIM as required", () => {
    expect(errorOf({ ...valid, EMBEDDING_DIM: undefined })).toContain(
      "EMBEDDING_DIM: is required",
    );
  });

  it("requires all three Langfuse variables or none", () => {
    const message = errorOf({ ...valid, LANGFUSE_PUBLIC_KEY: "pk-lf-test" });
    expect(message).toContain("set all three or none");
    expect(message).toContain("missing LANGFUSE_BASE_URL, LANGFUSE_SECRET_KEY");
  });

  it("turns tracing off without Langfuse variables", () => {
    expect(parseEnv(valid).tracingEnabled).toBe(false);
  });

  it("turns tracing on with all three Langfuse variables", () => {
    expect(parseEnv({ ...valid, ...langfuse }).tracingEnabled).toBe(true);
  });

  it("treats empty values as unset", () => {
    const env = parseEnv({ ...valid, LANGFUSE_PUBLIC_KEY: "", SEC_USER_AGENT: " " });
    expect(env.tracingEnabled).toBe(false);
    expect(env.SEC_USER_AGENT).toBeUndefined();
    expect(errorOf({ ...valid, LLM_API_KEY: "" })).toContain("LLM_API_KEY: is required");
  });

  it("rejects a non-integer EMBEDDING_DIM and a malformed URL", () => {
    const message = errorOf({ ...valid, EMBEDDING_DIM: "768.5", LLM_BASE_URL: "localhost" });
    expect(message).toMatch(/EMBEDDING_DIM: .*expected int/);
    expect(message).toMatch(/LLM_BASE_URL: .*url/i);
    expect(message).not.toContain("is required");
  });

  it("reports a non-numeric EMBEDDING_DIM as invalid, not missing", () => {
    const message = errorOf({ ...valid, EMBEDDING_DIM: "abc" });
    expect(message).toMatch(/EMBEDDING_DIM: .*number/i);
    expect(message).not.toContain("is required");
  });
});
