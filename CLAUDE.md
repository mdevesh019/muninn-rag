# CLAUDE

## Project

Muninn RAG: a Next.js RAG app over 8 SEC 10-K filings (GOOGL, META, AMZN, TSLA; FY2024 and FY2025) that shows why an answer is right or wrong, and proves with evals which techniques improve it.

## Read first

1. [PLAN.md](PLAN.md): the design. It's the source of truth.
2. [plans/c1.md](plans/c1.md): the current checkpoint's tasks. **Follow its session protocol**: do one task at a time, stay within its Scope, run its Check, and wait for the user's review.

## Learning track

`learning/` is a separate track for learning RAG concepts from first principles. Its protocol is in [learning/CURRICULUM.md](learning/CURRICULUM.md). Implementation sessions don't read or change it, and learning sessions don't change app code. It's excluded from `tsconfig.json` and ESLint.

## Rules

- **`src/core` never imports `src/domains`.** Domains depend on core, never the reverse. Core sees a domain only through the `DomainConfig` interface (PLAN.md §2). An ESLint rule enforces this from T5.
- **Python lives only in `scripts/export_10k/`.** It's a one-time offline export to `data/exported/`. The app, the deploy, CI and evals never run Python.
- **Local and hosted differ only by env vars** (PLAN.md §6.1). Only `src/core/env.ts` reads `process.env` (from T6).
- **Don't change the design without asking.** If PLAN.md is wrong or incomplete, stop and tell the user.
- **companyfacts rule (C2):** select XBRL values by period start/end dates or `frame`, **never by `fy`**. `fy` is the fiscal year of the filing that reported the value, so a FY2025 10-K repeats FY2024 values with `fy=2025`.

## Commands

Add a row whenever a task adds a command.

| Command | What it does | Added in |
|---|---|---|
| `pnpm dev` | Next.js dev server (Turbopack) on http://localhost:3000 | T1 |
| `pnpm build` | Production build | T1 |
| `pnpm lint` | ESLint (flat config in `eslint.config.mjs`) | T1 |
| `pnpm typecheck` | `next typegen && tsc --noEmit`. Typegen comes first because Next 16's global route types (`LayoutProps`, `PageProps`, `RouteContext`) live in gitignored `.next/types`. | T1 |
| `pnpm test` | Vitest, single run (`vitest run`). Takes file filters, e.g. `pnpm test src/core/env`. Includes the core/domains boundary test. | T5 |
| `pnpm test:watch` | Vitest in watch mode | T5 |
| `cd scripts/export_10k && python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt` | One-time Python venv for the 10-K export (Homebrew Python 3.14, `edgartools==5.59.1`). | T3 |
| `python inspect_filing.py <TICKER> <FY>` | (in `scripts/export_10k`, venv active; reads `SEC_USER_AGENT` from the env, else from `.env.local`) Spike: prints one 10-K's Item 1A subheading candidates, section keys and lengths, first Item 7/8 table, and filing metadata. Not `inspect.py`: that name shadows the stdlib module. | T3 |
| `python export.py` | (in `scripts/export_10k`, venv active, `SEC_USER_AGENT` as above) Downloads the 8 filings and writes `data/exported/<ticker>-fy<year>.json` (Items 1, 1A, 7, 8 as text/table blocks). Deterministic; commit the output. | T4 |
| `python export.py --report` | (same place) Reads the exported JSON back and prints one row per filing: 1A subheading candidates, extraction, items, chars per item, tables, tables without units. | T4 |
| `docker compose up -d db` | Starts local Postgres 17 + pgvector (`pgvector/pgvector:pg17`) on `localhost:5432`, user/password/db `rag`, data in the `pgdata` volume. Needs Docker Desktop running. | T7 |
| `docker compose down` | Stops and removes the containers. Data survives in `pgdata`; add `-v` to wipe it. | T7 |
| `pnpm db:generate` | drizzle-kit: diffs `src/core/db/schema.ts` against `drizzle/meta` and writes a new SQL migration to `drizzle/`. `pnpm db:generate --custom --name <name>` makes an empty one for SQL Drizzle can't express (e.g. `0000_enable_pgvector.sql`). Loads `.env.local` if present and needs the full `getEnv()` set. | T8 |
| `pnpm db:migrate` | drizzle-kit: applies pending migrations in `drizzle/` to `DATABASE_URL`. Re-running is a no-op (tracked in `drizzle.__drizzle_migrations`). Same env loading as `db:generate`. | T8 |
| `pnpm test:db` | Vitest on `src/**/*.int.test.ts` only (`vitest.int.config.mts`) against `DATABASE_URL`. Needs Docker running and `pnpm db:migrate` first. Each test rolls back its transaction. `pnpm test` skips these files. | T8 |
| `pnpm ingest --domain sec-10k --dry-run` | Loads and chunks every source with no database, API calls or env vars needed. Prints the parse report (one row per filing: extraction, items, sections, tables, tables without units, chunks, token p50/p95/max, plus text/table max) and writes readable dumps to `data/parsed/<id>.md`. `--domain` is a key in `src/domains/registry.ts`. | T12 |
| `pnpm ingest --domain sec-10k` | Same report and dumps, then embeds every chunk (`context_header + "\n\n" + content`, `RETRIEVAL_DOCUMENT`) through `.cache/embeddings/`, replaces each document in its own transaction, and upserts `index_meta`. Ends with `N documents · S sections · C chunks · embedded via API: E · cache hits: H`. Safe to re-run; a warm cache makes 0 API calls. Needs Docker, `pnpm db:migrate` and the full `getEnv()` set. | T14 |
| `pnpm embed:smoke "<text>"` | Embeds one query (`RETRIEVAL_QUERY`) through the cache and prints `model= dim= taskType= cached=` plus the time. A repeat is served from `.cache/embeddings/` (`cached=true`, 0 API calls). Needs the full `getEnv()` set, including `GOOGLE_GENERATIVE_AI_API_KEY`. | T13 |
| `pnpm check:index` | Checks `EMBEDDING_MODEL`/`EMBEDDING_DIM` against each registered domain's `index_meta` row (`--domain <id>` for one). Prints `OK sec-10k gemini-embedding-001/768 (chunker …, built …)`, or the mismatch / no-index message and exits 1. A stale `chunker_version` only warns. The same check runs in `src/instrumentation.ts` at server start and in `GET /api/health`. Needs Docker and the full `getEnv()` set. | T15 |
| `brew install ollama && ollama pull gpt-oss:20b` | One-time: local LLM runtime and the generation model (about 13 GB). Ollama serves an OpenAI-compatible API on `http://localhost:11434/v1`; `ollama list` shows what's pulled. | T16 |
| `pnpm llm:smoke ["<prompt>"]` | Streams one short reply from `LLM_MODEL` at `LLM_BASE_URL` (reasoning effort `low`), then prints `model= in= out= ttft= total=` and a reasoning line. The first local run includes the model load (about 10 s). Hosted: the same command with Gemini's `LLM_*` values (PLAN.md §6.1). Needs the full `getEnv()` set. | T16 |
| `ollama create gpt-oss-20b-16k -f scripts/ollama/Modelfile` | One-time, after pulling `gpt-oss:20b`: the same weights with a 16,384-token context (no extra download). Set `LLM_MODEL=gpt-oss-20b-16k` locally. Plain `gpt-oss:20b` loads with Ollama's 4,096-token default and silently keeps only the last ~2,050 tokens of a longer prompt; `ollama ps` shows the loaded context. | T18 |
| `pnpm ask "<question>" [--sources]` | Runs the pipeline (`--preset naive`, `--domain sec-10k` by default): streams the answer, then prints the citations table and the trace (step, status, ms, tokens on generate). `--sources` also lists the 8 blocks sent to the model. Query vectors go through `.cache/embeddings/`. Needs Docker, Ollama and the full `getEnv()` set. | T18 |
| `docker compose --profile observability up -d` | Starts the opt-in Langfuse stack (6 containers) next to `db`. UI: http://localhost:3001, login `dev@example.com` / `muninn-local`, project `muninn-rag-dev`. Uncomment the three `LANGFUSE_*` lines from `.env.example` in `.env.local` to turn tracing on; without them `pnpm ask` prints `tracing off`. | T19 |
| `docker compose stop langfuse-web langfuse-worker langfuse-clickhouse langfuse-minio langfuse-redis langfuse-postgres` | Stops only the Langfuse containers and keeps `db` running. Traces survive in the `langfuse_*` volumes. | T19 |
| `pnpm smoke --url <base>` | Posts the 5 questions in `src/domains/sec-10k/smoke.json` to `<base>/api/chat`, one at a time, and prints a PASS/FAIL row for each. PASS means at least one cited source matches the expected company, fiscal year and item; it doesn't check the answer's text. Exits 1 on any FAIL. Needs a running app (locally `pnpm dev`, Docker and Ollama) but no env vars of its own. Each run makes 5 uncached Gemini embedding calls. | T20 |
| `pnpm dlx tsx learning/labs/<file>.mts` | Runs a learning-track lab (see `learning/labs/README.md`). Add `--env-file=.env.local` for labs that need an API key. | Learning |

## Conventions

- **pnpm** only (version pinned in `packageManager`). Node 24.x (`.nvmrc`, `engines.node`). Keep `engines.node` on one major: Vercel resolves an open range like `>=20.9` to its newest Node.
- **Strict TypeScript.** `@/*` maps to `./src/*`.
- **Vitest** for tests (from T5).
- **File locations** follow PLAN.md §2.
- **Next.js 16** APIs differ from older versions. Check the bundled docs in `node_modules/next/dist/docs/` rather than relying on memory.

## Data

- `data/exported/` is **committed**. It's the only thing passed from Python to TypeScript.
- `.cache/` (embedding cache) and `data/parsed/` (readable parse dumps) are **gitignored**.
- Secrets go in `.env.local` (gitignored). `.env.example` is committed.
