# agentlathe

[![CI](https://github.com/contedenis/agentlathe/actions/workflows/ci.yml/badge.svg)](https://github.com/contedenis/agentlathe/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

> **Configure agents from a dashboard. Any OpenAI client can call them. Then review what they actually did.**

agentlathe is a self-hosted workshop for AI agents — no code required. Agents live in Postgres and are materialized at runtime as [AI SDK](https://ai-sdk.dev) `ToolLoopAgent`s, then exposed on three surfaces: an in-app chat (the Playground), an **OpenAI-compatible API** at `/v1`, and an **MCP endpoint per agent**. Every call becomes a **run** you can open, read and annotate, whatever client made it.

Models come from any **OpenAI-compatible provider**. The default is [OpenRouter](https://openrouter.ai) — one key, and an agent references any model in its catalog by slug (e.g. `anthropic/claude-opus-4.8`) — but `PROVIDER_BASE_URL` points the instance straight at OpenAI, Anthropic's OpenAI-compatible endpoint, or a local Ollama/LiteLLM/vLLM just as well.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/home-dark.png">
  <img alt="The agentlathe dashboard: active agents, configured resources and runs over the last week, next to two agents flagged for pointing at deactivated resources and the runs that need attention, failed or carrying an open note." src="docs/images/home-light.png">
</picture>

## What it's for, and what it isn't

**It's for** self-hosting a small agent platform where the review loop matters: you build an agent in a form, point clients at it, and then read the runs it produced to find out whether it is any good. Building the agent is the easy half; improving it on evidence rather than vibes is the half this tool is for.

**It is not** multi-user, and the gap is deliberate: there is **no auth**. Single-tenant by design, the operator is expected to put a reverse proxy with authentication in front of it — see [Security model](#security-model-there-is-no-auth).

Reviewing a run is the half that is hard to do without a tool: what the agent loaded, which sub-agent it delegated to, what it called, what it stopped to ask permission for — and the note you leave on the exact turn that went wrong.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/run-review-dark.png">
  <img alt="A recorded run: the memory it loaded, and a knowledge search with its query and the passage it found, next to the judge's verdict on each of the agent's criteria, one of them waiting for a human review." src="docs/images/run-review-light.png">
</picture>

Reading every run doesn't scale, so agents can also carry **criteria**: yes/no questions — "did it avoid promising a refund it couldn't confirm?" — that a judge model answers about each recorded run. A fix draft turns into a criterion in one click, checked on the spot against the run it came from. Verdicts the judge is unsure about land in a review queue, your review overrides the judge, and the metrics compare each criterion's pass rate across agent versions, so you can see whether the change you made actually helped. The judge is TypeSafe's Jev — through OpenRouter by default, or straight from TypeSafe or any other host that serves it — which costs a fraction of a cent per run.

Agents can also run on their own: a **schedule** sends one a message every hour, day, weekday, week or month, in your time zone, and each run lands in the same review loop as any other.

And they can remember: give an agent a **memory** — one for all its runs, one per subject the caller names, or one behind a key — and it keeps short entries it reads at the start of every run and edits itself. Every change is versioned and tied to the run that made it, the run page shows what a run read and wrote, and a full memory is consolidated by the agent's model, without losing anything you cannot restore.

And they can consult documents: upload PDFs, Markdown or text files to a **knowledge** collection and attach it to an agent, which then searches it for the passages it needs, or reads it whole when it is short. The document page shows the text the agent actually reads, and the run page shows what each search returned.

And they can compute: a **skill** can carry a short JavaScript script the agent runs as a tool of its own, for the arithmetic, dates and parsing a model gets wrong by itself. It runs in a sandbox with no network and no files, and the skill form runs it against a test input before you save.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/skill-script-dark.png">
  <img alt="The New skill form: a script that adds days to a date, its optional input schema and approval switch, and a test run that returned the computed date in 58 ms." src="docs/images/skill-script-light.png">
</picture>

And you do not have to start from an empty form: the **builder** is a chat that knows the tools, skills, MCP servers, knowledge and agents of your instance and proposes an agent out of them, or reads the notes and verdicts on an agent's runs and proposes what to change. It only proposes; you review each proposal in the form and save it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/builder-dark.png">
  <img alt="The builder next to the New agent form: a request for a support agent that must never promise a refund, answered with a proposal card that names the model, the skill, tools, knowledge and memory it attaches and why, what the instance does not have yet, and a Load into form button." src="docs/images/builder-light.png">
</picture>

One more thing that belongs up here: agentlathe is **built and maintained by one person**, best-effort, with no support channel — read [Project status](#project-status) before you build anything on it.

## Requirements

- **Node 22+** (`engines.node` is `>=22`; CI and the Docker images both run 22)
- **pnpm 10** (`packageManager` pins `pnpm@10.24.0`) — Node 22/24 ship Corepack, so `corepack enable` is enough; Node 25+ dropped it, install pnpm another way (e.g. `npm install -g pnpm`) instead
- **Postgres 16+**, or Docker if you let the compose stack provide it — Postgres is the only supported database. The [pgvector](https://github.com/pgvector/pgvector) extension is optional and makes knowledge search faster; the compose image includes it
- An **API key for your model provider** — OpenRouter by default, or any OpenAI-compatible endpoint (OpenAI, Anthropic's compatibility endpoint, Ollama, LiteLLM, vLLM) pointed at with `PROVIDER_BASE_URL`. Evaluating runs against criteria needs a Jev endpoint: OpenRouter's Decisions API with the same key by default, or `JUDGE_URL` + `JUDGE_API_KEY` for TypeSafe's own API or another host (see `.env.example`). Knowledge collections need the provider to serve an embeddings endpoint too, which OpenRouter does (`EMBEDDING_MODEL`, default `openai/text-embedding-3-small`)

## Quickstart with Docker

The Docker engine must be running before anything below works. On **Windows/macOS**, start Docker Desktop first (or enable its start-on-login setting) — a `cannot connect to the Docker API` error means it isn't running. On **Linux**, the standard `docker-ce` install runs the engine as a system service, so there is nothing to start.

```bash
cp .env.example .env
# edit .env: set PROVIDER_API_KEY (required).

docker compose up --build
```

The dashboard is at **http://localhost:3000**.

Three services come up in order: `postgres` (with a health check), `migrator` (a one-shot container that applies the Drizzle migrations — idempotent — and exits), and `app` (which waits for postgres to be healthy *and* for the migrator to have completed successfully). Nothing else is required.

Compose also publishes Postgres on `127.0.0.1:5432` so host-side tools (`psql`, a GUI) can reach it. If you already run a Postgres on that port, `docker compose up` fails with a port conflict — change or remove the `ports` entry of the `postgres` service in `docker-compose.yml`; the containers talk to each other over the compose network and do not need it.

Seeding is optional. The `migrator` image carries the whole workspace, so run the seed script through it:

```bash
# 6 agents, 5 skills, 7 HTTP tools, sub-agents, an MCP server, example memories,
# two paused schedules, a knowledge collection and a skill with a script
docker compose run --rm migrator pnpm --filter @agentlathe/db seed:demo
```

It is idempotent — it checks for its marker agent (`General orchestrator`) and does nothing if it exists, except that it adds the example memories, schedules, knowledge collection and scripted skill to a demo seeded before they existed. The collection's document is indexed by the app's next scheduler tick, which calls the embeddings endpoint. The schedules are created paused, because every scheduled run calls the model: activate them in **Schedules**. There is also `seed:runs`, which fabricates synthetic runs, some with a subject, so the review pages have something to show: metrics over the last 30 days, a transcript for the runs of the last 14, verdicts for the agents that have criteria, and a few open notes on runs that failed one. Run it after `seed:demo` to get all of it, including something for **Improve with builder** to read. It makes no real model calls, its conversations are canned and its verdicts invented, and it is **not** idempotent.

The example tools it creates point at a **public echo service** (httpbingo.org) so the HTTP integration does something visible out of the box. If you chat with a seeded agent, whatever the model sends as tool input goes to a third party — swap those endpoints for your own before using the demo agents for anything real. The seeded model can be overridden with `SEED_MODEL`, which matters if you pointed `PROVIDER_BASE_URL` somewhere that does not serve OpenRouter's catalog — but compose does not forward `SEED_MODEL` from `.env` to the migrator, so pass it explicitly: `docker compose run --rm -e SEED_MODEL=... migrator pnpm --filter @agentlathe/db seed:demo`.

The `app` container is the Next.js standalone output, without pnpm or the workspace source — so `docker compose exec app pnpm ...` will not work. Use `docker compose run --rm migrator` for anything that needs the toolchain.

To point at something other than OpenRouter, set `PROVIDER_BASE_URL` in `.env` (see `.env.example`) — compose forwards it to the app. The judge that evaluates runs is not OpenAI-compatible, so that endpoint will not serve it: set `JUDGE_URL` and `JUDGE_API_KEY` too if you use criteria.

To stop the stack, `docker compose down`. That keeps the `postgres_data` volume, so your agents and runs survive a restart — which also means **it keeps the password Postgres was initialized with**: change `POSTGRES_PASSWORD` in `.env` after the first run and the app will fail to authenticate against a database that never saw the new value. To start clean, delete the volume too:

```bash
docker compose down -v   # drops the database along with the containers
```

Running without Docker, or in production: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Calling your agents

Every active agent is a model on the OpenAI-compatible API, addressable by the ID you picked in the agent form. If you ran the seed above, this works as-is:

```bash
curl http://localhost:3000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "general-assistant",
    "messages": [{ "role": "user", "content": "hi" }]
  }'
```

Each active agent is also its own MCP server at `POST /mcp/agents/{agent-id}`, exposing one tool. Point Claude Desktop, Cursor or any MCP client at it.

The agent's **Connect** tab has the curl call, the OpenAI SDK snippets (Python and TypeScript) and the MCP client block filled in for that agent.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/agent-connect-dark.png">
  <img alt="An agent's Connect tab: the base URL and model id of the OpenAI-compatible API with a curl example, next to the agent's MCP server URL, its tool name and a client configuration block." src="docs/images/agent-connect-light.png">
</picture>

The full manual — building agents, HTTP tools, MCP servers, skills and their scripts, sub-agents, schedules, run subjects, memory, knowledge, metrics, fix drafts, criteria and evaluations, the builder, plus both transport contracts — is in [docs/USAGE.md](docs/USAGE.md).

## Documentation

| File | What it covers |
|---|---|
| [docs/USAGE.md](docs/USAGE.md) | The manual: build agents, attach tools, call them, review the runs |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Running without Docker, production deployment, reverse proxy, backups |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Data model, the three transports, the scheduler, memory, knowledge, evaluation, runner internals, the builder |
| [docs/DEVELOPING.md](docs/DEVELOPING.md) | Scripts, test levels, conventions |
| [SECURITY.md](SECURITY.md) | Accepted tradeoffs, deferred work, how to report a vulnerability |
| [CHANGELOG.md](CHANGELOG.md) | What changed in each version, and what an upgrade asks of you |

## Recording and privacy

Two things get stored and they are governed separately: the **run** (one row of metadata, no message content) and the **transcript** (the actual messages). The default is that your own experiments are recorded and third-party traffic is not, until you switch it on per agent.

**Transcripts are stored verbatim. There is no redaction.** If a caller sends an API key or a customer's email in a message, that is what lands in your database, in plaintext. Turning on recording for an agent that serves real users is a decision about their data, not just yours.

Agents with memory also keep what they saved, with no TTL and no redaction; anyone who can call the agent picks, with `x-subject-id` or `x-memory-key`, which memory a run reads and writes.

Knowledge documents are kept in full, also with no TTL and no redaction, and their text is sent to the embedding provider to be indexed.

When an agent has criteria, its stored transcripts are also sent to the judge (TypeSafe's Jev, through OpenRouter's Decisions API or the host `JUDGE_URL` names) to be evaluated.

When you use the agent builder, the names and descriptions of what the instance has, and the notes, verdicts and transcripts of the agent it improves, are sent to the builder's model at your provider.

The gates, the defaults and the retention TTLs are in [docs/USAGE.md](docs/USAGE.md#recording-and-privacy); the reasoning behind them, in [SECURITY.md](SECURITY.md).

What those rows add up to: how many runs came in through which transport, how many failed, how slow the typical one is against the slowest 5%, and what it cost.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/metrics-dark.png">
  <img alt="The metrics page: runs, latency, tokens and estimated cost, the evaluation pass rate and the runs awaiting review, with runs per day stacked by transport and a p50/p95 latency curve." src="docs/images/metrics-light.png">
</picture>

Separately: Next.js and Turborepo each phone home anonymous build telemetry by default. Docker and CI already disable both (`NEXT_TELEMETRY_DISABLED=1`, `TURBO_TELEMETRY_DISABLED=1`); set the same two variables yourself if you build or run scripts outside Docker.

## Security model: there is no auth

agentlathe is **single-tenant and has no authentication or authorization layer**. This is a deliberate scope decision, not an oversight. `docker-compose.yml` binds the app to `127.0.0.1` only, so it is not reachable from outside the host by default — but `pnpm dev` does not have that restriction.

**If you expose this beyond localhost, you are responsible for putting your own reverse proxy and/or authentication in front of it.** Do not bind agentlathe directly to a public interface without one. The operational details — the CSRF check, `APP_URL`, what to back up — are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md); the known tradeoffs and [how to report a vulnerability](SECURITY.md#reporting-a-vulnerability), in [SECURITY.md](SECURITY.md).

## Architecture

Turborepo + pnpm workspaces monorepo:

```
apps/web/                Next.js 16 (App Router) — dashboard UI + API routes ("/api/*", "/v1/*", "/mcp/*")
packages/db/             Drizzle ORM schema, migrations, Postgres client, seed scripts
packages/openai-server/  The OpenAI Chat Completions wire format, in both directions: request parsing and (streaming) response serialization
packages/runner/         Agent runtime: builds a ToolLoopAgent from a DB-defined agent
```

Agents, tools, skills, MCP servers and knowledge documents live in Postgres; `packages/runner` turns a DB row into a runnable agent on every request — nothing is pre-compiled per agent, so an edit in the dashboard takes effect on the next call. **The run is the durable unit**: there is no conversation table, because `/v1` is stateless by design, so a thread is just an optional `thread_id` grouping runs together.

Full walkthrough in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Project status

agentlathe is built and maintained by one person. It is open source because it is useful, not because it is staffed:

- **Issues and PRs are welcome but best-effort.** They may go unanswered or be closed without action, and there is no support channel.
- **No roadmap commitments.** The ideas below are a direction, not a schedule.
- **Security reports are the exception:** private vulnerability reports (see [SECURITY.md](SECURITY.md#reporting-a-vulnerability)) are always read.

The license is MIT — forking is a first-class option, not a last resort.

## Contributing

agentlathe has a single maintainer and no review commitments — read [CONTRIBUTING.md](CONTRIBUTING.md) before investing time in a pull request. To work on the code, see [docs/DEVELOPING.md](docs/DEVELOPING.md).

## Ideas

Where the design is headed. No dates, no commitment — see [Project status](#project-status).

- **Replay** — re-run recorded inputs against the current agent version and judge them with the same criteria, to test a change before real traffic does. Today's evaluators only judge runs that already happened.

Alongside it: **native provider support**. Single-provider setups already connect directly — `PROVIDER_BASE_URL` + `PROVIDER_API_KEY` point the instance at OpenAI, Anthropic's OpenAI-compatible endpoint, or a local Ollama instead of OpenRouter. What remains is native support where a compatibility layer falls short (Anthropic's Messages API), and graceful handling of `/models` endpoints that lack OpenRouter's metadata (context limits, pricing).

## License

[MIT](LICENSE).
