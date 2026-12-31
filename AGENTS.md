# AGENTS.md — agentlathe

Working guide for coding agents and anyone about to change this codebase. This file holds what every change needs; the rules of each area are in [`docs/rules/`](docs/rules), one file per area.

## Before you edit: read the rules of the area

Each file lists the invariants that are cheap to break by accident and expensive to notice later. **Before changing anything a row describes, read its file in full; when several rows match, read them all.**

| If you touch | Read |
|---|---|
| `packages/db`: schema, migrations, seeds, the DB client; `metrics-assembly.ts` | [data-model](docs/rules/data-model.md) |
| Runs, transcripts, metrics or any query that aggregates runs; spending limits; drafts, publishing, history, agent versions, trying a run; a new agent field | [recording](docs/rules/recording.md) |
| Criteria, the judge, review notes, failures, test cases | [evaluation](docs/rules/evaluation.md) |
| `packages/runner` or `packages/openai-server`; tools of any kind, tool names, agent slugs, sub-agents, MCP connections and their secrets, streaming, timeouts, providers and models | [runner](docs/rules/runner.md) |
| `/v1`, `/mcp`, the Playground route, or a new way to call an agent | [transports](docs/rules/transports.md) |
| Agent memory, or anything new that stores a subject id | [memory](docs/rules/memory.md) |
| Schedules, `instrumentation.ts`, shutdown and signals, or several queries in one transaction | [scheduler](docs/rules/scheduler.md) |
| Knowledge collections, documents, embeddings, request body limits | [knowledge](docs/rules/knowledge.md) |
| Skill scripts and the sandbox | [skill-scripts](docs/rules/skill-scripts.md) |
| The agent builder, or a form that takes a proposal | [builder](docs/rules/builder.md) |
| Sign-in, roles, users, API keys, or a new route or page | [auth](docs/rules/auth.md) |
| `/chat`, its API routes, who sees which agent, what a person sees of a run | [chat](docs/rules/chat.md) |
| Attachments, blobs, S3, or any URL that comes from a client | [attachments](docs/rules/attachments.md) |
| `apps/web`: pages, route handlers, `proxy.ts`, `next.config.ts`, cleanup of expired rows | [web](docs/rules/web.md) |
| Tests or their configuration | [testing](docs/rules/testing.md) |
| `CHANGELOG.md`, a release, the README or its screenshots | [releases](docs/rules/releases.md) |

**Sources of truth, in this order:** the DB schema (`packages/db/src/schema.ts`), [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for how the pieces fit, and these rules for what is visible in neither. If you change behavior that one of them describes, update it in the same commit. A new rule goes in its area's file, and here only if every change needs it.

A change that someone running an instance can see gets an entry under `## [Unreleased]` in [`CHANGELOG.md`](CHANGELOG.md) in the same commit, worded by its effect.

## What this is

A self-hosted workshop for AI agents: define them in a DB, expose each as an OpenAI-compatible model, and **review what they actually did**. See [`README.md`](README.md) for the product framing and [`docs/USAGE.md`](docs/USAGE.md) for what each feature does.

Turborepo + pnpm workspaces:

- `apps/web` — Next.js 16 App Router: dashboard, chat, API routes, shadcn/ui
- `packages/db` — Drizzle ORM + Postgres: schema, migrations, seeds
- `packages/runner` — AI SDK 7 `ToolLoopAgent` builder and execution logic
- `packages/openai-server` — the OpenAI Chat Completions wire format, in both directions

Agents are **defined in the DB and materialized at runtime**. The run (`agent_runs`) is the durable unit: one row per call from any source, and review reads runs and their transcripts.

## Commands

**pnpm** only, never npm or yarn. The scripts are in the root `package.json`; [`docs/DEVELOPING.md`](docs/DEVELOPING.md) says what each one costs and when to reach for it.

- `pnpm lint`, `pnpm typecheck` and `pnpm test` need no database and no Docker. `pnpm test:integration` needs Docker. `pnpm test:e2e` needs Docker and `PROVIDER_API_KEY`, and spends provider credits. Without what they need they fail instead of skipping, on purpose.
- Lint and format are **Biome** (`biome.json`), not ESLint or Prettier.
- `pnpm dev` on a port other than 3000 without `APP_URL` set makes every POST return 403 (the CSRF check in `apps/web/proxy.ts`).

## Rules for every change

- Independent awaits → `Promise.all`, never serial: an `await` inside a `for`/`map` over a list is a red flag. The exception is a transaction, which holds one connection: its statements run one after another.
- MCP connections → **`Promise.allSettled`**: one dead connection must never abort the others. Always `client.close()` (try/finally).
- MCP and recording are **soft dependencies**: their failure must not break a request. `recordAgentRun` and `saveRunTranscript` swallow their errors. Those try/catch blocks look like they are hiding failures; they are load-bearing.
- Importing a module must not need `DATABASE_URL` or the network: the DB client and auth are built on first use. A module whose pure helpers are unit-tested must not import DB-touching code, or `pnpm test` stops running without a database.
- Extract a pure module only when more than one call site (or a test that exercises real behavior) consumes it through its interface — `packages/db/src/naming.ts` is the model. A pure helper with a single consumer belongs next to that consumer; "it would be unit-testable" is not by itself a reason to extract.

## Closed decisions (do not re-litigate)

- **Only OpenAI-compatible providers**, through `@ai-sdk/openai-compatible` and `PROVIDER_BASE_URL`: no native provider SDKs, no native Anthropic support, no per-model `/models` metadata fallbacks. One instance-wide `CONTEXT_LIMIT_FALLBACK` covers an endpoint that reports no context sizes. Do not add them uninvited. The two exceptions that exist are the [judge's Decisions API](docs/rules/evaluation.md) and the [public model list](docs/rules/runner.md#providers).
- **Auth is OIDC with fixed roles** (`admin`, `editor`, `user`, plus `pending`): no passwords, no configurable permissions. Email one-time codes may come later, as a second way in, if a deployment needs one without an IdP.
- **No `WorkflowAgent`**: it is stream-only (no `generate()`, which sub-agents and `/v1` both need), requires the Workflow DevKit runtime and a durable backend, and its transport — writing `ModelCallStreamPart`s to a `writable`, plus a separate GET endpoint to resume — does not compose with `createAgentUIStream`. The durability it buys is not what this project is missing. Revisit if runs ever have to survive a restart.
- MCP: http transport only, explicit tool selection, no wildcard, no client pooling.
- **No redaction of transcripts or memory.** A deliberate stance documented in [`SECURITY.md`](SECURITY.md), not an oversight to fix quietly. `x-subject-id` and `x-memory-key` are labels, not credentials: a service key's holder names whichever subject it serves, and a personal key acts only for its owner.
