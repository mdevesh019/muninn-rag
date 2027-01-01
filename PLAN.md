# Muninn RAG — Implementation Plan

> A RAG app over SEC 10-K filings that shows **why** an answer is right or wrong and **proves with evals** which techniques improve it.

## 0. Decisions

| Area | Decision | Why |
|---|---|---|
| Corpus | **Alphabet (GOOGL), Meta (META), Amazon (AMZN), Tesla (TSLA)**: 10-Ks for FY2024 and FY2025, 8 filings in total | All four end their fiscal year in December, so FY2024/FY2025 are each company's latest two filings and the periods line up across companies. Their AI capex growth and new AI risk factors make for real year-over-year and cross-company questions. |
| Parsing | **One-time offline Python export with edgartools** (`scripts/export_10k/`, pinned `edgartools==5.59.1`). It writes Items 1, 1A, 7 and 8 of each filing as JSON to `data/exported/`, which is committed. TypeScript ingestion starts from that JSON. Exact figures come from the SEC XBRL **companyfacts** API. | edgartools already finds 10-K items, so there's no HTML parser to write. Python is used **only** for this export, never in the Next.js app, the deployment or the eval loop. Because the JSON is committed, the TypeScript side never needs Python. XBRL gives exact values without reading HTML tables. The export is time-boxed to 1 day: any filing edgartools can't split cleanly falls back to full-document text and is listed as a known issue in the README. |
| Embeddings | `gemini-embedding-001` at **768 dims** with cosine distance. Task type `RETRIEVAL_DOCUMENT` for chunks and `RETRIEVAL_QUERY` for queries | The same hosted model works in every environment, retrieval quality is strong, and no model goes in the serverless bundle. Fallback: `bge-small-en-v1.5` via transformers.js (384 dims, needs a full re-index). |
| Generation | `gpt-oss:20b` on Ollama locally and `gemini-3.5-flash-lite` on Gemini's OpenAI-compatible endpoint when hosted, both through **one OpenAI-compatible client** | Switching means changing the base URL, model and key only. Changed from Groq `openai/gpt-oss-20b` on 2026-12-31: Groq's free tier is now 8K tokens/min and 200K tokens/day, about 48 questions a day at our prompt size. Trade-off: local and hosted are now different models, so point local at Gemini when they must match. Local fallback: `llama3.1:8b`. Hosted fallback: chosen in C4. |
| Judge (evals only) | **To be decided before C2.** It can't be Gemini, because Gemini now generates the answers. Candidate: a `gpt-oss` model. (The old fallback, Groq `llama-3.3-70b-versatile`, was shut down on 2026-08-16.) | A judge from a different model family than the generator reduces self-preference bias. |
| Reranker | Jina reranker API. Cohere `rerank` as an alternative, LLM listwise reranking as the last fallback | All three sit behind one `Reranker` interface, chosen by an env var. |
| Database | Postgres 17 + pgvector: Docker (`pgvector/pgvector:pg17`) locally, **Neon** when hosted. Drizzle ORM with the `pg` driver | The same TCP driver works for both (Neon's pooled URL), so switching is `DATABASE_URL` only. Supabase free projects pause after 7 idle days, which would break a portfolio link. |
| Observability | Langfuse via OpenTelemetry. Self-hosted locally behind an **opt-in** Docker Compose profile; Langfuse Cloud Hobby when hosted | Self-hosted Langfuse v3 runs about 6 containers, so it stays off unless you're debugging traces. |
| Repo | One Next.js app (App Router, TypeScript, pnpm). An ESLint rule blocks `src/core` from importing `src/domains` | Vercel deploys a single package, and the lint rule enforces the domain separation instead of relying on discipline. |
| Eval of record | Runs against the hosted setup (Gemini, Neon). Local Ollama runs are only for iterating | The published numbers have to describe the deployed system. |

---

## 1. Checkpoints

Every checkpoint ends with a Vercel deploy, an updated README (live link, what's new, current eval numbers) and a git tag (`c1`…`c7`). Effort is in focused hours for someone new to AI tooling.

### C1 — Naive RAG end to end · ~28–36 h
- **Goal:** Ask a question about the 8 filings and get a streamed answer with clickable citations, on a public URL.
- **Tasks**
  - Scaffold Next.js, Drizzle, `docker-compose.yml` (Postgres + pgvector, plus an `observability` profile running Langfuse on `:3001`), a zod-validated env loader, the ESLint boundary rule and Vitest. Install Ollama and pull `gpt-oss:20b`. The app doesn't need Python, because the exported JSON is committed.
  - `sec-10k` domain ingestion:
    - **Export (Python, one-time, ≤1 day):** `scripts/export_10k/export.py`
      - Picks each company's FY2024 and FY2025 10-K by period of report, excluding amendments.
      - Reads `part_i_item_1`, `part_i_item_1a`, `part_ii_item_7` and `part_ii_item_8` from `tenk.document.sections` with `Section.markdown()`.
      - Splits each item into ordered text and table blocks. Table blocks keep their markdown and units, captured by a regex over the header rows and the line above (`null` if not found).
      - Writes `data/exported/<ticker>-fy<year>.json`.
      - Checks each item exists, has non-trivial length and isn't just table-of-contents text. If any item fails, the filing falls back to `filing.markdown()` as a single `full_document` item, recorded in the JSON `issues` and in the README's Known issues. No custom parsing code.
    - **Load (TypeScript):** `discover()` lists the exported JSON files, and `load()` reads and validates one with zod. No network, no HTML.
    - **Chunk** by structure: first split Item 1A on risk-factor subheadings. Then use about 500 tokens with about 10% overlap, never crossing a section boundary, with each table block as its own chunk that carries its units.
    - **Context header:** prepend a header to each chunk before embedding, e.g. `Meta · FY2025 10-K · Item 7 · Capital Expenditures`.
  - Core ingestion: embed in batches with a cache keyed by content hash (`.cache/embeddings`), upsert documents, sections and chunks, and write `index_meta`. Print a parse report (items found per filing, extraction mode `items`/`full_document`, table count, tables without units, token histogram) and dump `data/parsed/*.md` so you can read the output yourself.
  - Naive pipeline: embed the query → vector top-k → label the context blocks `[S1]…[S8]` → `streamText` → map each `[S#]` back to a chunk.
  - UI: chat via `useChat`, citation chips, a source drawer that shows the section with the chunk highlighted, and example questions.
  - The `withStep()` tracing wrapper (§3.3), sending spans to Langfuse.
  - Deploy to Neon, Vercel and Langfuse Cloud. Ingest into Neon from the embedding cache.
- **Exit:** The public URL answers 5 smoke questions with correct citations. Every query shows up as a trace in Langfuse Cloud. The app refuses to start, with a clear error, if `EMBEDDING_MODEL`/`EMBEDDING_DIM` don't match `index_meta`. Every exported filing has all 4 items, or is listed under Known issues in the README.
- **Demo:** Ask about Meta's FY2025 capex → click `[S2]` → the source table opens with the passage highlighted.

### C2 — Golden dataset + baseline evals · ~22–30 h
- **Goal:** Publish numbers that show how good Naive mode is.
- **Tasks**
  - **XBRL facts:** `pnpm ingest:facts` (TypeScript) fetches the SEC companyfacts JSON for the 4 CIKs. It loads into `facts` (§4) only the values reported in the 8 corpus filings, matched by accession number. Golden numeric answers come from this table, and so do C4 verification and C5 comparisons.
  - Write 40 questions (§5.1): 10 table lookups, 10 exact terms/numbers, 10 multi-section, 10 unanswerable. Record gold evidence as quoted spans and split the set 70/30 into dev and test.
  - Promptfoo: a custom provider that calls `runPipeline(preset)`, deterministic assertions, LLM-judge assertions, and result caching.
  - Judge calibration: label 25 answers by hand and report how often the judge agrees with you.
  - `scripts/evals/publish.ts` writes results to `eval_runs`/`eval_results`.
  - `/evals` page: overall and per-category scores, plus a per-question drill-down that links to each trace.
  - GitHub Actions: lint, typecheck and unit tests on every PR. The eval workflow is manual for now.
- **Exit:** The baseline run of record is published and `/evals` is live. Failures are tagged by cause (wrong fiscal year, table missed, number made up, false refusal).
- **Demo:** "Naive scores X% on table lookups and mixes up FY2024 and FY2025 in Y cases. Here are the traces."

### C3 — Advanced RAG, one layer at a time · ~35–45 h · **interview-ready**
- **Goal:** Measure each technique's effect and let users see inside the pipeline.
- **Tasks** (run evals after each layer and label the run on `/evals`)
  1. **Hybrid search:** Postgres full-text search (`ts_rank_cd`) alongside vector search, merged with Reciprocal Rank Fusion (RRF).
  2. **Reranking:** take the top 30 merged results, rerank them and keep the top 8. If the reranker fails, fall back to the merged order.
  3. **Query rewriting:** structured output `{ rewritten, filters }`, with the filters taken from the domain's filter schema (company, fiscal year, item). This should give the biggest win, because FY2024 and FY2025 filings are nearly identical text.
  - **Pipeline Inspector:** a step timeline with latency; the rewritten query and extracted filters; candidates with their vector, full-text, RRF and rerank scores and how far each moved; the final context; tokens and estimated cost per step. Steps appear live as they run.
  - **`/compare`:** one question, two modes side by side (live, or recorded runs for the example questions).
  - **`/q/[id]`:** a shareable replay of a recorded trace.
- **Exit:** `/evals` shows 4 labeled runs (Naive, +hybrid, +rerank, +rewrite) with per-category changes and confidence intervals. The Inspector and compare view are deployed. The README has a "what helped, what didn't" table.
- **Demo:** A 3-minute walkthrough: a question Naive gets wrong → the Inspector shows why → Advanced gets it right → the eval chart shows this isn't a cherry-picked example.

### C4 — Product polish + verified answers · ~22–30 h
- **Tasks**
  - Number verification (§3.5): XBRL facts first, then the cited text. Each number gets a "verified" or "unsupported" badge, and clicking a verified number highlights the exact span in the source.
  - "I don't know": a relevance gate on the top rerank score (threshold tuned on the dev split) plus a refusal sentinel in the prompt. The UI shows a "Not in these filings" card with the closest passages.
  - Free-tier protection:
    - Upstash per-IP sliding-window limit plus a global daily cap.
    - **Replay answers** for the example questions: recorded traces that need no LLM call, so the demo still works when quota runs out.
    - Per-step timeouts with fallbacks.
    - Wake Neon early by calling `/api/health` on page load.
    - On a provider 429: one retry, then the fallback provider or a friendly message.
  - UI: a loading state per step, error states, and latency, tokens and estimated cost on every answer.
  - `/findings`: a one-page write-up covering method, results table, 3 failure cases and next steps.
- **Exit:**
  - Correct refusals on unanswerable test questions reach the target.
  - Accuracy on answerable questions drops by no more than 5 points.
  - A scripted burst test proves the rate limit and daily cap work.
  - Every error state can be triggered with a fault-injection env flag.
- **Demo:** Badges on numbers, "I don't know" on an unanswerable question, and a graceful screen when the limit is hit.

### C5 — Agentic mode · ~28–38 h
- **Tasks**
  - **Router:** the first step forces exactly one tool call (`toolChoice: 'required'`) from `searchFilings` (the Advanced pipeline), `answerDirectly`, `webSearch` (Tavily) or `compareFilings`. The chosen tool is the route, and it's recorded in the trace. The loop is capped with `stopWhen: stepCountIs(5)`.
  - **`compareFilings`** (in core): for each (company, year), numeric cells are read from `facts`, which gives exact cross-company figures. Text cells come from Advanced retrieval run in parallel, then extraction with a zod schema. The result is a `{ type: table|bar|line, columns, rows, sources }` spec, and each cell is verified the same way numbers are verified.
  - **`riskFactorDiff`** (domain tool): match FY2024 and FY2025 Item 1A risk-factor headings by embedding similarity and list what was added, removed or changed. The headings come from the Item 1A subsections that the TypeScript splitter builds from the exported markdown. Most of it is deterministic, so it's cheap and reliable. For a filing that used the full-document fallback, the tool replies "not available for <company> FY<year> (known issue)".
  - UI: table and chart renderers (Recharts) with a citation on each cell. Web results are labeled "from the web, not the filings".
  - Golden dataset: add 10 comparison questions and 20 routing items (5 per route).
- **Exit:** `/evals` shows routing accuracy and a confusion matrix. Agentic beats Advanced on comparison questions, and the original 40 questions don't get worse.
- **Demo:** "What new risk factors did Meta add in FY2025 vs FY2024?" → a cited table. "Compare FY2025 capex across all four companies" → a bar chart.

### C6 — Optional extras · ~15–25 h
- Live upload: HTML, markdown and text go to Vercel Blob, and background ingestion runs via Upstash QStash (or Inngest). Uploaded documents are scoped to the user. PDFs go through the LlamaParse free tier, only if needed.
- Auth.js with GitHub sign-in, to gate uploads and give signed-in users higher limits.
- **Exit:** An uploaded document can be queried within a minute, and anonymous users can't upload.

### C7 — Second domain: GitLab handbook (optional, last) · ~12–18 h
- `src/domains/gitlab-handbook/`: a sparse clone of part of the handbook's markdown source, a heading-based chunker, metadata (section path, page URL), prompts, verification rules (dates and policy numbers, or none), 15 golden questions and 5 routing items.
- A domain switcher in the UI, driven by the domain registry.
- **Exit:** `git diff <last tag> -- src/core` is empty, and `/evals` shows results for both domains.

---

## 2. Project structure

```
rag-sandbox/
├─ src/
│  ├─ app/                         # Next.js routes: thin, no pipeline logic
│  │  ├─ page.tsx                  # chat + Inspector drawer
│  │  ├─ compare/ evals/ findings/ q/[id]/
│  │  └─ api/{chat,sources,health}/route.ts
│  ├─ components/                  # chat, citations, source viewer, inspector, eval charts
│  ├─ core/                        # NO imports from src/domains (ESLint-enforced)
│  │  ├─ domain.ts                 # DomainConfig interface
│  │  ├─ pipeline/                 # runPipeline, presets.ts
│  │  │  └─ steps/                 # rewrite, embed, retrieve, fuse, rerank, gate, context, generate, verify
│  │  ├─ agent/                    # router, tool loop, compareFilings harness, webSearch tool
│  │  ├─ trace/                    # StepTrace types, withStep(), OTel → Langfuse
│  │  ├─ providers/                # llm, embeddings, reranker, websearch, pricing (env-driven factories)
│  │  ├─ ingest/                   # embed + cache, upsert, index_meta check
│  │  ├─ guard/                    # rate limit, daily cap, timeouts, retry/fallback
│  │  ├─ db/                       # Drizzle schema, migrations, hybrid search SQL
│  │  └─ env.ts                    # zod env validation, fail fast
│  └─ domains/
│     ├─ registry.ts               # { 'sec-10k': secDomain }; the only place app code picks a domain
│     └─ sec-10k/
│        ├─ config.ts              # companies, CIKs, fiscal years, filter schema, XBRL concept map, examples
│        ├─ ingest/                # export-schema.ts (zod for exported JSON), risk-factors.ts (Item 1A split), chunk.ts
│        ├─ facts.ts               # companyfacts fetch → FactRow[] (corpus accessions only)
│        ├─ prompts.ts             # answer, rewrite, router, refusal
│        ├─ verify.ts              # number extraction + normalization rules, XBRL-first matching
│        ├─ tools/risk-factor-diff.ts
│        └─ golden/                # questions.jsonl, routing.jsonl, README.md
├─ scripts/
│  ├─ export_10k/                  # Python, offline, one-time: export.py, requirements.txt (edgartools==5.59.1), README.md
│  ├─ ingest.ts                    # pnpm ingest --domain sec-10k (reads data/exported/)
│  ├─ ingest-facts.ts              # pnpm ingest:facts --domain sec-10k
│  ├─ check-index.ts
│  └─ evals/publish.ts
├─ data/
│  ├─ exported/                    # committed: <ticker>-fy<year>.json × 8, output of export_10k
│  └─ parsed/                      # gitignored: readable dump from the parse report
├─ evals/
│  ├─ promptfooconfig.yaml         # one provider per preset
│  ├─ provider.ts                  # calls core runPipeline / runAgent
│  ├─ assertions/                  # retrieval, numbers, abstention, routing
│  └─ judge/                       # rubrics, calibration.jsonl
├─ docker-compose.yml              # postgres; profile "observability" = Langfuse stack
├─ .env.example
└─ .github/workflows/{ci.yml,evals.yml}
```

**The domain contract.** Core only ever sees this interface:

```ts
interface DomainConfig {
  id: string; label: string;
  filters: z.ZodObject<any>;        // {company, fiscalYear, item}: drives rewrite, SQL filter, UI chips
  chunkerVersion: string;           // → index_meta.chunker_version
  ingest: { discover(): Promise<SourceRef[]>; load(ref: SourceRef): Promise<ParsedDoc>;
            chunk(doc: ParsedDoc): { sections: SectionDraft[]; chunks: ChunkDraft[] } };
                                    // sec-10k: discover() lists data/exported/*.json, load() reads + zod-validates one;
                                    // chunk() returns sections too (chunks point at them by sectionOrdinal)
  facts?: { load(): Promise<FactRow[]> };  // structured facts (sec-10k: XBRL companyfacts) → facts table
  contextHeader(chunk: ChunkDraft): string;
  prompts: { answer: string; rewrite: string; router: string; refusal: string };
  verify: { extractNumbers(text: string, ctx: VerifyCtx): NumberMention[]; relTolerance: number };
  tools?: Record<string, Tool>;     // domain tools for agentic mode
  examples: string[]; goldenDir: string;
}
```

**Exported filing JSON** (`data/exported/meta-fy2025.json`). This file is the only thing passed from Python to TypeScript:
```json
{ "company": "META", "cik": "0001326801", "fiscalYear": 2025, "periodOfReport": "2025-12-31",
  "accession": "…", "filedAt": "…", "sourceUrl": "…", "edgartoolsVersion": "5.59.1",
  "extraction": "items",
  "items": [{ "item": "1A", "title": "Risk Factors", "blocks": [
    { "type": "text",  "markdown": "…" },
    { "type": "table", "markdown": "| … |", "units": "in millions, except per share amounts" } ] }],
  "issues": [] }
```
`extraction` is `"full_document"` when the fallback was used. In that case `items` holds a single item with no item number, and `issues` says why.

---

## 3. Three-mode backend architecture

### 3.1 Request flow
```
POST /api/chat {question, mode, domain, filters?}
  → guard: per-IP limit → daily cap → validate
  → domain = registry[domain]; ctx = { domain, config: PRESETS[mode], trace: [], writer }
  → mode === 'agentic' ? runAgent(ctx) : runPipeline(ctx)
  → UI message stream: text deltas + data parts (data-step, data-sources, data-verification)
  → after(): save query_logs, flush Langfuse
```

### 3.2 Naive and Advanced are presets of one pipeline
```ts
type PipelineConfig = { rewrite: boolean; hybrid: boolean; rerank: boolean; gate: boolean; candidateK: number; contextK: number };
```
| Preset | rewrite | hybrid | rerank | gate |
|---|---|---|---|---|
| `naive` | – | – | – | – |
| `+hybrid` | – | ✓ | – | – |
| `+rerank` | – | ✓ | ✓ | – |
| `advanced` | ✓ | ✓ | ✓ | ✓ (C4) |

Because there's only one code path, the ablation ladder is fair by construction: only the flags change.

```
rewrite?  {query, filters}          LLM structured output; on timeout → original query, no filters
embed     query vector              RETRIEVAL_QUERY
retrieve  vector top-N (+FTS top-N) domain filters applied in SQL
fuse      RRF (k=60)                only if hybrid
rerank?   top contextK              on error → fused order, status=fallback
gate?     abstain if top score < τ
context   [S1..Sk] + context headers, token budget
generate  streamText, cite [S#]
verify    citations → spans, number checks
```
**Agentic:** a router step (forced tool choice) then a tool. `searchFilings` runs the `advanced` preset, so agentic mode reuses the whole pipeline and its trace.

### 3.3 Trace contract (one source for the Inspector, Langfuse and evals)
```ts
type StepTrace = {
  name: StepName; status: 'ok' | 'skipped' | 'fallback' | 'error';
  startMs: number; durationMs: number;
  usage?: { model: string; inputTokens: number; outputTokens: number; estCostUsd: number };
  data: StepData[StepName];   // e.g. rerank: { before: Candidate[]; after: Candidate[] }
  note?: string;              // "reranker timed out after 5s; used RRF order"
};
```
`withStep(ctx, name, fn, fallback?)` is the only instrumentation point. It:
- times the step
- catches errors and applies the fallback
- appends to `ctx.trace`
- **immediately** writes a `data-step` part to the stream, so the Inspector fills in live
- opens an OpenTelemetry span that goes to Langfuse

AI SDK calls also set `experimental_telemetry`, so token usage lands in the same Langfuse trace.

| Consumer | Reads | Audience |
|---|---|---|
| Pipeline Inspector | live `data-step` parts, or `query_logs.trace` for replays | public |
| Langfuse | OpenTelemetry spans | private (ops) |
| Evals | `trace` returned by `runPipeline` (retrieved chunks, route, usage) | CI / report |

Estimated cost is tokens × a list-price table in `providers/pricing.ts`, labeled "est. at list price; actual $0 on free tier".

### 3.4 Citations
The prompt requires an `[S#]` after every sentence. The server maps `S#` → chunk → `(section_id, char_start, char_end)`. Clicking a chip opens the source drawer with the full section, the chunk highlighted with `<mark>` and scrolled into view, and the matched span highlighted more strongly for verified numbers. Sentences without a citation get a subtle "no source" marker.

### 3.5 Number verification (deterministic, XBRL first, rules come from the domain)
1. Extract the numbers in each sentence (currency, %, scale words, negatives in parentheses) and normalize them, e.g. `$1.23 billion` → `1.23e9`. Years, Item numbers and footnote markers are skipped.
2. **XBRL check:** compare each number with the `facts` rows from the cited filings' accession numbers, within the rounding the sentence implies (`$40.2 billion` matches `40,193,000,000`). If the sentence names a year, the fact's period must match, which catches FY2024/FY2025 mix-ups. A match is **verified**, and the badge shows the concept and period.
3. **Text check** for numbers XBRL doesn't cover (percentages, headcounts, narrative figures): look for a normalized literal match in the **cited** chunks. A match is **verified**.
4. Anything else is **unsupported**. For each verified number, the matching span in the cited chunk is stored for highlighting; a table chunk's `units` help find figures that are shown scaled.
5. This runs after the stream finishes (about 10–50 ms, no LLM) and arrives as a `data-verification` part.

---

## 4. Database schema

```sql
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE documents (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  domain       text NOT NULL,                    -- 'sec-10k'
  source_uri   text NOT NULL,                    -- EDGAR filing URL, from the exported JSON
  title        text NOT NULL,                    -- 'Meta Platforms 10-K FY2025'
  metadata     jsonb NOT NULL DEFAULT '{}',      -- {company, cik, fiscalYear, filedAt, accession, extraction, edgartoolsVersion}
  content_hash text NOT NULL,
  ingested_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (domain, source_uri)
);

CREATE TABLE sections (                          -- what the source viewer renders
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents ON DELETE CASCADE,
  ordinal     int  NOT NULL,
  path        text[] NOT NULL,                   -- {'Item 1A','Risks Related to AI'}
  text        text NOT NULL,
  metadata    jsonb NOT NULL DEFAULT '{}'        -- {item:'1A'}
);

CREATE TABLE chunks (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  domain         text NOT NULL,
  document_id    uuid NOT NULL REFERENCES documents ON DELETE CASCADE,
  section_id     uuid NOT NULL REFERENCES sections  ON DELETE CASCADE,
  ordinal        int  NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('text','table')),
  content        text NOT NULL,                  -- shown and cited
  context_header text NOT NULL,                  -- embedded together with content
  char_start     int  NOT NULL,                  -- offsets into sections.text for highlighting
  char_end       int  NOT NULL,
  token_count    int  NOT NULL,
  metadata       jsonb NOT NULL,                 -- denormalized filter fields {company, fiscalYear, item}; tables add {units}
  embedding      vector(768) NOT NULL,
  tsv            tsvector GENERATED ALWAYS AS
                   (to_tsvector('english', context_header || ' ' || content)) STORED
);
CREATE INDEX chunks_embedding_hnsw ON chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX chunks_tsv_gin        ON chunks USING gin (tsv);
CREATE INDEX chunks_metadata_gin   ON chunks USING gin (metadata jsonb_path_ops);
CREATE INDEX chunks_domain_idx     ON chunks (domain);
CREATE INDEX chunks_section_idx    ON chunks (section_id);
CREATE INDEX sections_doc_idx      ON sections (document_id, ordinal);

CREATE TABLE index_meta (                        -- checked at boot: embedding consistency
  domain text PRIMARY KEY, embedding_model text NOT NULL, embedding_dim int NOT NULL,
  chunker_version text NOT NULL, built_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE query_logs (                        -- replays, /q/[id], ops stats
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), created_at timestamptz NOT NULL DEFAULT now(),
  domain text NOT NULL, mode text NOT NULL, config jsonb NOT NULL,
  question text NOT NULL, answer text, trace jsonb NOT NULL,
  latency_ms int, input_tokens int, output_tokens int, est_cost_usd numeric(10,6),
  ip_hash text, langfuse_trace_id text, is_example boolean NOT NULL DEFAULT false
);
CREATE INDEX query_logs_created_idx ON query_logs (created_at DESC);
CREATE INDEX query_logs_example_idx ON query_logs (domain, is_example) WHERE is_example;

CREATE TABLE eval_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), created_at timestamptz NOT NULL DEFAULT now(),
  label text NOT NULL,                           -- 'C3 +rerank'
  git_sha text NOT NULL, domain text NOT NULL, preset text NOT NULL, config jsonb NOT NULL,
  generator_model text NOT NULL, judge_model text, split text NOT NULL, summary jsonb NOT NULL
);
CREATE TABLE eval_results (
  run_id uuid REFERENCES eval_runs ON DELETE CASCADE, question_id text, category text NOT NULL,
  passed boolean, scores jsonb NOT NULL, retrieved jsonb NOT NULL, route text,
  latency_ms int, tokens int, PRIMARY KEY (run_id, question_id)
);

CREATE TABLE facts (                             -- XBRL companyfacts: only values reported in the corpus filings (C2)
  id           bigserial PRIMARY KEY,
  domain       text NOT NULL,
  entity       text NOT NULL,                    -- 'META'
  concept      text NOT NULL,                    -- 'us-gaap:PaymentsToAcquirePropertyPlantAndEquipment'
  period_start date,                             -- NULL for point-in-time (balance sheet) facts
  period_end   date NOT NULL,
  fiscal_year  int  NOT NULL,                    -- derived from period_end, NOT companyfacts `fy`
  value        numeric NOT NULL,
  unit         text NOT NULL,                    -- 'USD', 'USD/shares', 'pure'
  accession    text NOT NULL,                    -- which filing reported it
  form         text NOT NULL,
  filed        date NOT NULL,
  UNIQUE NULLS NOT DISTINCT (domain, entity, concept, period_start, period_end, unit, accession)
);
CREATE INDEX facts_lookup_idx ON facts (domain, entity, fiscal_year);
```

Notes:
- **Domain-agnostic filtering.** Domain fields live in `metadata`. For example, `metadata @> '{"company":"META","fiscalYear":2025}'` uses the GIN index and filters by section with `"item":"1A"`. Core never names a domain column.
- **Scale.** 8 filings come to roughly 2–3K chunks (about 6 MB of vectors). Filtered HNSW can return fewer than k rows, so set `hnsw.iterative_scan = relaxed_order` (pgvector ≥ 0.8). An exact scan also takes only milliseconds at this size.
- **Full-text query gotcha.** `plainto_tsquery` requires *every* word to match, so long natural-language questions match nothing. Instead, build `to_tsquery('english', 'capex | capital | expenditures | …')` from the keywords and let `ts_rank_cd` rank by coverage. This is "BM25-style", not true BM25. ParadeDB `pg_search` would be an upgrade, if Neon supports it.
- **Hybrid search** is one query: a `v` CTE (vector rank) and a `t` CTE (full-text rank) with the same filters, combined with `FULL JOIN … USING (id)` and ranked by `1/(60+v.r) + 1/(60+t.r)`.
- **Full-document fallback filings** have one section, path `{'Full document'}`, and their chunks have no `item`. The SQL item filter treats a missing `item` as a match, so these filings aren't silently dropped when the rewriter extracts an item.
- **`facts`** is loaded in C2. It's the source of exact figures for golden answers (§5.1), number verification (§3.5) and comparison cells (C5). Keeping every reporting accession means a value can be checked against the filing that's actually cited, even if a later filing restated it. Postgres 15+ (`NULLS NOT DISTINCT`) is needed so point-in-time facts with a NULL `period_start` still deduplicate.

---

## 5. Evaluation strategy

### 5.1 Golden dataset
Stored as JSONL in `src/domains/sec-10k/golden/`:
```json
{"id":"tbl-007","category":"table_lookup","split":"test",
 "question":"What were Meta's total capital expenditures in fiscal 2025?",
 "answerable":true,"expected":{"answer":"…","numbers":[{"concept":"us-gaap:…","fiscalYear":2025,"value":"…","unit":"USD"}]},
 "evidence":[{"company":"META","fiscalYear":2025,"item":"7","quote":"…"}],
 "expectedRoute":"searchFilings"}
```
1. **Write questions by hand** across all 4 companies × 2 years. An LLM may suggest candidates from random sections, but you verify every item you keep.
2. **Evidence is a quoted span, not a chunk id.** Chunk ids change whenever chunking changes. A retrieved chunk counts as a hit if it contains the normalized quote.
3. **Numeric expected values come from the `facts` table** (XBRL companyfacts, keyed by concept, period and accession), not from reading tables. Questions about filings that used the full-document fallback are tagged, so results can be split by extraction mode.
4. **Unanswerable questions must be plausible:** facts none of the 8 filings disclose, confirmed by searching the text. Note that FY2025 10-Ks include prior-year comparatives, so "FY2023 revenue" *is* answerable.
5. **Year traps:** ask the same question for FY2024 and for FY2025. Nearly identical filings are Naive RAG's main failure mode.
6. **Dev/test split (70/30):** tune prompts and thresholds on dev only, and publish test results.

### 5.2 Metrics
| Area | Metric | How | LLM? |
|---|---|---|---|
| Retrieval | Hit@k, Recall@k, MRR | gold quote found in the final context chunks | No |
| Answer | Numeric accuracy | normalized match within tolerance | No |
| Answer | Correctness (multi-section, comparison) | pass/fail rubric against the expected answer | Judge |
| Groundedness | Faithfulness: every claim supported by its cited context | judge lists unsupported claims | Judge |
| Groundedness | Citation precision, verified-number rate | trace + verifier | No |
| Abstention | Correct refusal rate (unanswerable), false refusal rate (answerable) | sentinel / gate flag | No |
| Routing | Accuracy, confusion matrix | first tool call vs `expectedRoute` | No |
| Ops | p50/p95 latency, tokens and estimated cost per query | trace | No |

### 5.3 LLM-as-judge on a free model
- **Setup:** a judge from a different family than the generator, temperature 0, structured output `{verdict, reason, unsupportedClaims[]}`. Use **binary rubrics**, not 1–10 scales.
- **Calibration:** label 25 answers by hand and publish judge–human agreement (% and Cohen's κ) on `/evals`. Below roughly 80% agreement, fix the rubric before trusting the judge.
- **Quota:** deterministic checks come first, so only about half the items need the judge. Cache judge calls by hash(question, answer, context, rubric, model) so re-runs only pay for answers that changed. Use low concurrency with backoff.

### 5.4 Proving Advanced beats Naive
- **Ablation ladder** on the test split: Naive → +hybrid → +rerank → +rewrite. Keep the generator, `contextK`, temperature 0 and code identical; only the flags change.
- **Paired statistics:** per-question wins/losses/ties against Naive, the score change with a 95% paired-bootstrap confidence interval, and McNemar's test on pass/fail.
- **Per-category hypotheses, stated before running:**
  - Hybrid should help on exact terms.
  - Rewrite + filters should help with year confusion.
  - Reranking should help on multi-section questions.
- **Report latency and cost next to quality** for each layer. A layer that doesn't pay off is a finding to report, not a failure.
- **Be honest about sample size:** with about 40 questions only large effects are detectable, and the page says so.

### 5.5 Running evals
- Run locally with `pnpm eval --preset <p> --split dev` (Ollama, for iterating), or with hosted env vars for runs of record. Promptfoo's matrix view shows the presets side by side.
- `evals.yml` (`workflow_dispatch`) runs against a Neon `ci` branch and the hosted models, then publishes the run.
- PRs that touch `src/core` or `src/domains` run a **retrieval-only** smoke subset, which needs no LLM calls.
- Every run stores its git SHA, config, models and label. That history feeds the "over time" chart on `/evals`.

---

## 6. Environment and deployment

### 6.1 Environment variables (the only thing that changes between local and hosted)
| Variable | Local | Hosted (Vercel) |
|---|---|---|
| `DATABASE_URL` | `postgres://rag:rag@localhost:5432/rag` | Neon **pooled** URL, `sslmode=require` |
| `LLM_BASE_URL` | `http://localhost:11434/v1` | `https://generativelanguage.googleapis.com/v1beta/openai` |
| `LLM_API_KEY` | `ollama` (any value) | Gemini key (the same one as `GOOGLE_GENERATIVE_AI_API_KEY`) |
| `LLM_MODEL` | `gpt-oss:20b` | `gemini-3.5-flash-lite` |
| `LLM_FALLBACK_BASE_URL` / `_MODEL` / `_API_KEY` | unset | chosen in C4 (a provider other than Gemini) |
| `EMBEDDING_MODEL` / `EMBEDDING_DIM` | `gemini-embedding-001` / `768` | **same** (checked against `index_meta`) |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Gemini key | Gemini key |
| `RERANK_PROVIDER` / `RERANK_MODEL` / `RERANK_API_KEY` | `jina` / a Jina reranker / key | same |
| `LANGFUSE_BASE_URL` | `http://localhost:3001` (unset = tracing off) | `https://cloud.langfuse.com` (your region) |
| `LANGFUSE_PUBLIC_KEY` / `LANGFUSE_SECRET_KEY` | local project keys | cloud project keys |
| `UPSTASH_REDIS_REST_URL` / `_TOKEN` | dev DB, or `RATE_LIMIT_ENABLED=false` | prod DB |
| `RATE_LIMIT_PER_MIN` / `DAILY_QUERY_CAP` | – | e.g. `5` / `40` (sized to LLM quota, §7) |
| `TAVILY_API_KEY` (C5) | key | key |
| `JUDGE_BASE_URL` / `JUDGE_MODEL` / `JUDGE_API_KEY` | evals only | GitHub Actions secrets |
| `SEC_USER_AGENT` | `"Your Name you@example.com"`: the edgartools identity for the Python export, and the User-Agent for `ingest:facts` | – |

`src/core/env.ts` validates all of these with zod at boot. Features whose keys are missing turn off cleanly (no tracing, no rate limiting).

### 6.2 Local setup
```bash
brew install ollama && ollama pull gpt-oss:20b
docker compose up -d                              # Postgres + pgvector
docker compose --profile observability up -d      # optional: Langfuse on :3001
pnpm db:migrate && pnpm ingest --domain sec-10k && pnpm ingest:facts --domain sec-10k && pnpm dev
```

**One-time 10-K export (Python, offline).** `data/exported/` is committed, so you only need this to regenerate it:
```bash
cd scripts/export_10k
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt                  # edgartools==5.59.1 (pinned)
SEC_USER_AGENT="Your Name you@example.com" python export.py   # → ../../data/exported/*.json
```
- edgartools needs Python ≥ 3.10. The Homebrew Python 3.14 already on this machine is in range.
- If a dependency has no 3.14 wheel, create the venv with `brew install uv && uv venv --python 3.12` and install with `uv pip install -r requirements.txt`.
- The script calls `set_identity()` with `SEC_USER_AGENT`, because edgartools requires an identity for SEC requests and stays under SEC's 10 requests/second limit.

### 6.3 First deploy (C1), then repeat steps 6–7 for each checkpoint
1. Push to a public GitHub repo.
2. Neon: create a project (US East, Postgres 17) and run `pnpm db:migrate` with the Neon URL. The migration creates the `vector` extension.
3. Load data with `DATABASE_URL=<neon> pnpm ingest --domain sec-10k`. Embeddings come from the local cache, so nothing is re-embedded. From C2 on, also run `pnpm ingest:facts --domain sec-10k`.
4. Create a Langfuse Cloud Hobby project and an Upstash Redis database in the same region. Get Gemini, Jina and (in C5) Tavily keys.
5. Vercel: import the repo, set env vars for Production and Preview, put functions in the region nearest Neon (e.g. `iad1`), and set `maxDuration` on `/api/chat`.
6. Smoke test: `/api/health`, the 5 example questions, and a trace visible in Langfuse.
7. Tag `cN` and update the README. Run migrations before each deploy. Re-ingest only when `chunker_version` or the embedding model changes.

---

## 7. Risks and trade-offs

### 7.1 Technical risks
| Risk | Mitigation |
|---|---|
| **LLM quota limits evals.** A full ladder is about 160 generations plus about 80 judge calls, which may not fit in one day of free quota. Reasoning tokens count toward the quota. | Compute retrieval metrics with no LLM. Cache every LLM, rerank and embedding call by input hash. Run one preset per day if needed. Set reasoning effort to `low`. Keep context to about 8×500 tokens. |
| **Live demo runs out of quota** | Daily cap sized to the LLM quota, replay answers for the example questions, and a fallback provider. |
| **FY2024 vs FY2025 confusion** (nearly identical text) | Context headers, filter extraction during rewriting, a year tag on every citation chip, and year-trap golden items. |
| **edgartools API changes.** Section keys or `Section.markdown()` output can change between releases, and 6.0 will raise an error where it now returns `None` for unparseable filings. | Pin `edgartools==5.59.1` and record the version in every exported JSON. The export runs once and its output is committed, so new releases only matter if you re-export. |
| **Section-extraction gaps:** a missing or empty item, table-of-contents text captured instead of the item body, or Item 8 pointing to F-pages | The export checks each item (exists, non-trivial length, not TOC-only). Snapshot test of the items list per filing, and reading `data/parsed/*.md` by eye. Anything that fails goes to the fallback below, not to custom parsing code. |
| **Fallback filings are weaker.** Full-document text has no item metadata. | Item filters treat a missing item as a match, and `riskFactorDiff` reports the filing as unavailable. Known issues are listed in the README, and eval results are split by extraction mode. |
| **Tables have no units field, and risk-factor subheadings may not survive markdown conversion** | Units come from a regex over the table's header rows and the line above; if units are wrong, numbers still verify against XBRL, not table text. If subheadings are lost, add a per-company split rule in the domain config, or chunk Item 1A normally. Check both on export day. |
| **XBRL quirks.** companyfacts `fy` is the *filing's* fiscal year (a FY2025 10-K repeats FY2024 values with `fy=2025`), and companies tag the same metric with different concepts. | Derive `fiscal_year` from `period_end`. Keep a per-company concept map in the domain config. Load only facts from the corpus filings' accession numbers. |
| **Local and hosted models behave differently** | They are different models since 2026-12-31. Only hosted runs are published, and local can be pointed at Gemini to compare. |
| **Small golden set gives noisy conclusions** | Paired statistics, confidence intervals, per-category views, and stated limits. |
| **Judge is unreliable** | A different model family, binary rubrics, published calibration, and deterministic checks first. |
| **Number verifier mistakes** (units, rounding, numbers computed from two figures) | Normalization rules in the domain. Show "unsupported" (not "wrong"). Computed numbers stay "unsupported" in v1, and a "computed" badge is a stretch goal. |
| **Serverless limits:** function duration, cold starts, Neon wake-up (~0.5–1 s) | Streaming, pre-warming on page load, a "waking database…" UI state, and `maxDuration` on the route. |
| **Provider and SDK churn** (model retirements, major AI SDK versions) | Model names live in env vars and package versions are pinned. Providers sit behind interfaces. |
| **Prompt injection through web results** (C5) | Web content is passed to the model as quoted data only and is never trusted with tool arguments. Sources are labeled. |
| **Self-hosted Langfuse is heavy** (about 6 containers, alongside a ~14 GB model on 24 GB RAM) | It's an opt-in profile. Langfuse Cloud for dev too is a one-env-var change. |

**Trade-offs taken:**
- edgartools export instead of a custom parser: less control over section boundaries, but roughly a week saved, and Python stays out of the runtime.
- `ts_rank_cd` instead of true BM25: no extra extension needed.
- jsonb metadata instead of typed columns: keeps the core domain-agnostic, at the cost of slightly weaker typing.
- Forced tool call as the router instead of a separate classifier: one mechanism, and easy to measure.
- A hosted embedding API instead of a local model: smaller bundle, but a dependency on Google's quota.

### 7.2 Free-tier limits to check before signing up
These change often. The values are as last known and **must be checked**.

| Service | What to check |
|---|---|
| Vercel Hobby | **Non-commercial use only**; maximum function duration (Fluid compute); bandwidth and invocation limits |
| Neon Free | Storage per project (~0.5 GB), monthly compute allowance, scale-to-zero delay, number of branches (CI branch). Neon was acquired by Databricks, so check for plan changes. |
| Groq (not used since 2026-12-31; possible judge or fallback) | Free tier for `gpt-oss-20b`, checked 2026-12-31: 10 RPM / 100 RPD / 8K TPM / 200K TPD |
| Gemini API | Free-tier RPM/RPD for `gemini-3.5-flash-lite` (third parties report about 15 RPM / 500 RPD; Google shows the real values only in AI Studio) and `gemini-embedding-001`; **the terms require a paid plan to serve users in the EEA, UK or Switzerland**; **free-tier inputs may be used to improve Google products** (demo users' questions go to Google; say so in the UI); regional availability |
| Jina | Free token allowance for new keys; whether the API continues after the Elastic acquisition |
| Cohere | Trial key monthly call cap (~1,000) and **"not for production"** terms |
| Langfuse Cloud Hobby | Monthly units (~50k), data retention (~30 days), seats |
| Upstash Redis | Monthly commands (~500k) |
| Tavily | Monthly credits (~1,000) |
| SEC EDGAR | No key, but a declared User-Agent is required and requests are capped at 10/second |
| GitLab handbook (C7) | Licence (CC BY-SA): attribution and share-alike |

### 7.3 What to cut first if time runs short
1. C7 second domain
2. C6 upload and auth
3. Charts in C5 (keep tables)
4. The web-search tool and the `answerDirectly` route (keep search and compare routing)
5. Live side-by-side compare (use recorded runs for the examples)
6. Evals in CI (run locally with the hosted env and publish)
7. Self-hosted Langfuse (use Cloud for both)
8. Sub-query decomposition in rewriting (keep filter extraction)

**Never cut:** citations with highlighting, the golden set with the public eval page, the measured ablation ladder, and the Pipeline Inspector. Together they are the product.
