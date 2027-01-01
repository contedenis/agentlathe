# agentlathe

[![CI](https://github.com/contedenis/agentlathe/actions/workflows/ci.yml/badge.svg)](https://github.com/contedenis/agentlathe/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

> **Configure agents from a dashboard. Your team talks to them in a chat, and any OpenAI client can call them. Then review what they actually did.**

agentlathe is a self-hosted workshop for AI agents — no code required. Agents live in Postgres and are materialized at runtime as [AI SDK](https://ai-sdk.dev) `ToolLoopAgent`s, then exposed on four surfaces: the Playground, a **chat** at `/chat` for the people you publish agents to, an **OpenAI-compatible API** at `/v1`, and an **MCP endpoint per agent**. Every call becomes a **run** you can open, read and annotate, whatever client made it.

Models come from any **OpenAI-compatible provider**. The default is [OpenRouter](https://openrouter.ai) — one key, and an agent references any model in its catalog by slug (e.g. `anthropic/claude-opus-4.8`) — and it is the one everything works with. `PROVIDER_BASE_URL` points the instance at another endpoint instead, such as a local Ollama or LM Studio, where some features need setting up and a few are missing: see [what works with each provider](docs/DEPLOYMENT.md#model-provider).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/home-dark.png">
  <img alt="The agentlathe dashboard: six active agents, the instance's tools, skills and MCP server, and the runs of the last week, next to an all-clear setup check and the runs that need attention: answers rated down in the chat, a run with an open note and two that failed." src="docs/images/home-light.png">
</picture>

## What it's for, and what it isn't

**It's for** self-hosting a small agent platform where the review loop matters: you build an agent in a form, point clients at it, and then read the runs it produced to find out whether it is any good. Building the agent is the easy half; improving it on evidence rather than vibes is the half this tool is for.

**It is not** a multi-tenant service: one instance is one team's workshop. People sign in through your identity provider (Google, Microsoft, Okta, Keycloak — any OpenID Connect provider) with fixed roles: admins run the instance, editors build and review agents, and users talk to the agents published for them in the chat — see [Security model](#security-model).

Reviewing a run is the half that is hard to do without a tool: what the agent loaded, which sub-agent it delegated to, what it called, what it stopped to ask permission for — and the note you leave on the exact turn that went wrong.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/run-review-dark.png">
  <img alt="A chat run of Support coordinator started by Maya Chen: her thumbs down and comment with a Mark reviewed button, the tool calls of the turn, and the judge's verdict on each of the agent's criteria, one waiting for a human review and one passed." src="docs/images/run-review-light.png">
</picture>

A sub-agent is not a black box either. Open its call and you see the task it was given and everything it did, down to the sub-agents of its own, and a call it was denied or that failed opens by itself.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/run-sub-agents-dark.png">
  <img alt="A run of General orchestrator with its call to Support coordinator open: the task it was given and what it did, which is asking its own sub-agent to classify the report, opening a ticket and trying to notify the team, a call marked Denied because the tool requires approval." src="docs/images/run-sub-agents-light.png">
</picture>

Reading every run doesn't scale, so agents can also carry **criteria**: yes/no questions — "did it avoid promising a refund it couldn't confirm?" — that a judge model answers about each recorded run. A fix note turns into a criterion in one click, checked on the spot against the run it came from. Verdicts the judge is unsure about land in a review queue, your review overrides the judge, and the metrics compare each criterion's pass rate across agent versions, so you can see whether the change you made actually helped. The judge is TypeSafe's Jev — through OpenRouter by default, or straight from TypeSafe or any other host that serves it — which costs a fraction of a cent per run, or OpenAI's own when OpenAI is your provider.

Fixing it does not touch the people using it. What you change in an agent is a **draft**: you talk to it next to the editor while everyone else keeps getting the published agent, review what changes, and publish. Every published version stays in a history you can go back to.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/agent-build-dark.png">
  <img alt="An agent's Build tab: a bar that says the draft has one change and people still get the published agent, with History, Discard and Review and publish; below, the system prompt being edited next to a chat that tests the draft." src="docs/images/agent-build-light.png">
</picture>

An agent decides when to call a tool by its description. When an MCP server describes one badly, you correct the description without touching the server: every agent that uses the tool gets your text instead.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/mcp-description-dark.png">
  <img alt="The description of the MCP tool ask_response-writer being corrected: the server's text says it writes the final answer to the user, and the correction says to call it once, after the report is classified and any ticket is open, and to tell it what happened. Buttons to use the server's text, cancel or save." src="docs/images/mcp-description-light.png">
</picture>

And before you publish, you can try the draft on the run that went wrong: it gets the same message, and both answers come back side by side with the judge's verdicts. A tool call the original also made returns its recorded result, and any other call to a tool or a sub-agent waits for you to skip it or run it, so trying a run repeats nothing you did not approve.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/run-try-dark.png">
  <img alt="A run of Ticket classifier that fails its criterion next to the same message answered by the draft: the original gave an outage medium priority and fails the criterion; the draft reuses the recorded service status, answers high and passes." src="docs/images/run-try-light.png">
</picture>

One run is not the whole story. The agent's page lists the **failures that repeat**, and turns their runs, and the ones that went well, into **test cases**: one click answers them all with the published agent and with the draft, and tells you what the draft fixes, what it breaks and what the answers cost with each, before you publish. A tool call the original also made returns its recorded result; any other reaches the tool only if you marked it as reading, and is simulated if not.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/agent-evaluation-dark.png">
  <img alt="The Evaluation tab of Ticket classifier: two failures that repeat, with how many runs and test cases each has and a button to mark it as fixed, and its test cases under the line The draft fixes 2 of 2 failures and breaks 1 case, and what the answers to the six cases cost with the published agent and with the draft. The broken case is open: the original and the published answers say low priority, and the draft's, high priority." src="docs/images/agent-evaluation-light.png">
</picture>

An agent nobody has used yet can have them too: **write a case**, a message and a yes/no question for the judge, or ask the builder to propose some.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/written-cases-dark.png">
  <img alt="The Evaluation tab of Repository analyst, which has no criteria yet: three written test cases that have not run, each with its message and the question the judge answers, and buttons to write a case, add good runs and run the cases." src="docs/images/written-cases-light.png">
</picture>

Agents are not only for the people who build them: publish one to the **chat** — for everyone, or for some groups — and your team talks to it at `/chat`, from a browser or a phone. Each person keeps their own chats, in folders if they like, attaches images, PDFs and text files, sees what the agent is doing without its tools' inner workings, and approves its gated tools seeing their exact arguments. Every turn is a run in the same review loop, and an answer rated 👎, with the person's comment, waits among the runs that need attention.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/chat-dark.png">
  <img alt="The chat as someone with the user role sees it: their chats in the sidebar, pinned, in a folder and by date, and a conversation with Support coordinator: a question about a refund, one folded line that says what the agent did (ran a script, searched the documents twice, asked two sub-agents, read a skill and updated its memory), and the start of its answer." src="docs/images/chat-light.png">
</picture>

Opening agents to a team does not mean an open bill. An admin can **limit what each person spends** on models in a month, in dollars: the same for everyone, more for a group, or a limit of their own. The keys of your integrations have theirs. At the limit, new messages are refused and say when it renews.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/users-limits-dark.png">
  <img alt="The Users page: a monthly spending limit of 20 dollars for everyone, and for each person what they spent this month and the limit that applies, everyone's, their group's or their own; one has reached it. The limit of one of them is open, to keep the 40 dollars of the Support team group or set another." src="docs/images/users-limits-light.png">
</picture>

An answer can be cut off half way, because someone stopped it or the app restarted. The chat says so and offers to try again, naming the tools the agent had already used, since trying again may repeat what they did. Its run is marked **interrupted**, not failed, and keeps the steps it had finished.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/chat-cut-off-dark.png">
  <img alt="A chat answer cut off while Support coordinator was opening a ticket: the step says Create ticket stopped before it finished, and a line under the conversation says that a restart cut the answer off and that trying again may repeat what it had already used, next to a Try again button." src="docs/images/chat-cut-off-light.png">
</picture>

Agents can also run on their own: a **schedule** sends one a message every hour, day, weekday, week or month, in your time zone, and each run lands in the same review loop as any other.

And they can remember: give an agent a **memory** — one for all its runs, one per subject the caller names, or one behind a key — and it keeps short entries it reads at the start of every run and edits itself. Every change is versioned and tied to the run that made it, the run page shows what a run read and wrote, and a full memory is consolidated by the agent's model, without losing anything you cannot restore.

And they can consult documents: upload PDFs, Markdown or text files to a **knowledge** collection and attach it to an agent, which then searches it for the passages it needs, or reads it whole when it is short. The document page shows the text the agent actually reads, and the run page shows what each search returned.

And they can compute: a **skill** can carry a short JavaScript script the agent runs as a tool of its own, for the arithmetic, dates and parsing a model gets wrong by itself. It runs in a sandbox with no network and no files, and the skill form runs it against a test input before you save.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/skill-script-dark.png">
  <img alt="The New skill form: a script that adds days to a date, its optional input schema and approval switch, and a test run that returned the computed date." src="docs/images/skill-script-light.png">
</picture>

And you do not have to start from an empty form: the **builder** is a chat that knows the tools, skills, MCP servers, knowledge and agents of your instance and proposes an agent out of them, or reads the notes and verdicts on an agent's runs and proposes what to change, or writes test cases to check it with. It only proposes; you review each proposal in the form, or in the agent's draft, before it reaches anyone.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/builder-dark.png">
  <img alt="The builder next to the New agent form: its proposal for a support agent that must never promise a refund, with the model, three skills, four tools and two policy collections, why each was chosen, and a Load into form button." src="docs/images/builder-light.png">
</picture>

One more thing that belongs up here: agentlathe is **built and maintained by one person**, best-effort, with no support channel — read [Project status](#project-status) before you build anything on it.

## Requirements

- **Node 22+** (`engines.node` is `>=22`; CI and the Docker images both run 22)
- **pnpm 10** (`packageManager` pins `pnpm@10.24.0`) — Node 22/24 ship Corepack, so `corepack enable` is enough; Node 25+ dropped it, install pnpm another way (e.g. `npm install -g pnpm`) instead
- **Postgres 16+**, or Docker if you let the compose stack provide it — Postgres is the only supported database. The [pgvector](https://github.com/pgvector/pgvector) extension is optional and makes knowledge search faster; the compose image includes it
- An **OpenID Connect identity provider** for sign-in: your Google Workspace, Microsoft Entra ID, Okta, Keycloak or similar. To try agentlathe on your machine you need none: the compose file includes a [Dex](https://dexidp.io) with test users (see [Try it locally](#try-it-locally))
- An **API key for your model provider** — OpenRouter by default, or another OpenAI-compatible endpoint pointed at with `PROVIDER_BASE_URL` ([what works with each](docs/DEPLOYMENT.md#model-provider)). Evaluating runs against criteria needs a judge: OpenRouter's and OpenAI's work with the same key, and anything else needs `JUDGE_URL` + `JUDGE_API_KEY` for TypeSafe's own API or another host (see `.env.example`). Knowledge collections need the provider to serve an embeddings endpoint too, which OpenRouter does (`EMBEDDING_MODEL`, default `openai/text-embedding-3-small`)

## Quickstart

There are two ways in. **Trying it on your machine** needs no identity provider: compose runs Postgres and a Dex with test users, and the app runs with `pnpm dev`. **Running it for your team** is the whole compose stack, signed in through your own identity provider.

The Docker engine must be running before anything below works. On **Windows/macOS**, start Docker Desktop first (or enable its start-on-login setting) — a `cannot connect to the Docker API` error means it isn't running. On **Linux**, the standard `docker-ce` install runs the engine as a system service, so there is nothing to start.

### Try it locally

```bash
cp .env.example .env
# edit .env: set PROVIDER_API_KEY and AUTH_SECRET (openssl rand -base64 32).
# The OIDC_* values and ADMIN_EMAIL are not needed for this.

docker compose --profile dev-idp up -d postgres dex
docker compose run --rm migrator   # applies the migrations
pnpm install
```

Then create `apps/web/.env.local` with:

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5432/agentplatform
PROVIDER_API_KEY=   # the same key as in .env
AUTH_SECRET=        # the same secret as in .env
OIDC_ISSUER=http://localhost:5556/dex
OIDC_CLIENT_ID=agentlathe
OIDC_CLIENT_SECRET=agentlathe-dev-secret
OIDC_PROVIDER_NAME=Dex
ADMIN_EMAIL=admin@agentlathe.test
```

and start the app with `pnpm dev`. Open **http://localhost:3000** and sign in as `admin@agentlathe.test`, password `password`. Dex has two more test users with the same password, `editor@agentlathe.test` and `user@agentlathe.test`: they wait as pending until you give them a role on **Users**. Dex's issuer is `localhost`, which the compose `app` container cannot reach, so this route runs the app outside Docker; [docs/DEVELOPING.md](docs/DEVELOPING.md) has the rest of the development setup.

### Run it for your team

```bash
cp .env.example .env
# edit .env: set PROVIDER_API_KEY, AUTH_SECRET, your identity provider's OIDC_* values
# and ADMIN_EMAIL (all required).

docker compose up --build
```

The dashboard is at **http://localhost:3000**; sign in as `ADMIN_EMAIL`. Registering agentlathe at your identity provider, and Google step by step, are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#sign-in).

Three services come up in order: `postgres` (with a health check), `migrator` (a one-shot container of the app's own image that applies the Drizzle migrations — idempotent — and exits), and `app` (which waits for postgres to be healthy *and* for the migrator to have completed successfully). Nothing else is required.

### Either way

Compose publishes Postgres on `127.0.0.1:5432`, which `pnpm dev` and host-side tools (`psql`, a GUI) use. If you already run a Postgres on that port, compose fails with a port conflict — change the host port in the `ports` entry of the `postgres` service in `docker-compose.yml` (for example `127.0.0.1:5433:5432`) and use it in `DATABASE_URL`. The compose `app` does not need the port at all: the containers talk to each other over the compose network.

Seeding is optional. The image carries the seed scripts, so run them through the `migrator` service:

```bash
# 6 agents, 5 skills, 7 HTTP tools, sub-agents, an MCP server with a corrected
# tool description, example memories, two paused schedules, a knowledge collection,
# a skill with a script, written test cases and two agents in the chat
docker compose run --rm migrator node db/dist/seed-demo.mjs
```

It is idempotent — it checks for its marker agent (`General orchestrator`) and does nothing if it exists, except that it adds the example memories, schedules, knowledge collection, scripted skill, chat agents, MCP description, written test cases, and the draft, version history and criterion of Ticket classifier to a demo seeded before they existed. General orchestrator is in the chat for everyone, and Support coordinator, which shows its reasoning, for a **Support team** group you add people to on **Users**, with a spending limit of 40 dollars a month for each. It also creates a service API key, which its MCP server uses to call Response writer; revoke it on **API keys** if you do not want it. Support coordinator gets a corrected description of that server's tool, and Repository analyst three written test cases that have not run. The collection's document is indexed by the app's next scheduler tick, which calls the embeddings endpoint. The schedules are created paused, because every scheduled run calls the model: activate them in **Schedules**. There is also `seed-runs.mjs`, which fabricates synthetic runs, some with a subject, so the review pages have something to show: metrics over the last 30 days, a transcript for each run that did not end in an error, verdicts for the agents that have criteria, and a few open notes on runs that failed one; once someone has signed in, also chat runs of the chat agents, some rated 👍 or 👎. Run it after `seed-demo.mjs` to get all of it, including something for **Improve with builder** to read. The runs of **Ticket classifier** that failed its criterion (**Failed a criterion** on **Runs**) are the ones to open with **Try with draft**: its draft adds the rule they are missing, and the call to the service status has a recorded result (trying one does call the model). Its **Evaluation** tab also has a failure grouped from notes and six test cases, two of them written, with an invented result and cost, where the draft fixes two and breaks one; **Run with the draft** runs them for real, and the real result can be another. `seed-runs.mjs` itself makes no real model calls, its conversations are canned and its verdicts invented, and it is **not** idempotent.

The example tools it creates point at a **public echo service** (httpbingo.org) so the HTTP integration does something visible out of the box. If you chat with a seeded agent, whatever the model sends as tool input goes to a third party — swap those endpoints for your own before using the demo agents for anything real. The seeded model can be overridden with `SEED_MODEL`, which matters if you pointed `PROVIDER_BASE_URL` somewhere that does not serve OpenRouter's catalog — but compose does not forward `SEED_MODEL` from `.env` to the migrator, so pass it explicitly: `docker compose run --rm -e SEED_MODEL=... migrator node db/dist/seed-demo.mjs`.

The `app` container is the Next.js standalone output, without pnpm or the workspace source — so `docker compose exec app pnpm ...` will not work. For anything that needs the toolchain, use a checkout with `pnpm install`.

To point at something other than OpenRouter, set `PROVIDER_BASE_URL` in `.env` (see `.env.example`) — compose forwards it to the app. The judge that evaluates runs is not part of the OpenAI-compatible API, so few endpoints serve one: with anything but OpenAI, set `JUDGE_URL` and `JUDGE_API_KEY` too if you use criteria. [Model provider](docs/DEPLOYMENT.md#model-provider) lists what else changes.

To stop the stack, `docker compose down` (`docker compose --profile dev-idp down` if Dex is running). That keeps the `postgres_data` volume, so your agents and runs survive a restart — which also means **it keeps the password Postgres was initialized with**: change `POSTGRES_PASSWORD` in `.env` after the first run and the app will fail to authenticate against a database that never saw the new value. To start clean, delete the volume too:

```bash
docker compose --profile dev-idp down -v   # drops the database along with the containers
```

Running without Docker, or in production: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Calling your agents

Every active agent is a model on the OpenAI-compatible API, addressable by the ID you picked in the agent form. With the seed above and a key from **API keys** in `AGENTLATHE_API_KEY`, this works as-is:

```bash
curl http://localhost:3000/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $AGENTLATHE_API_KEY" \
  -d '{
    "model": "general-orchestrator",
    "messages": [{ "role": "user", "content": "hi" }]
  }'
```

Each active agent is also its own MCP server at `POST /mcp/agents/{agent-id}`, exposing one tool. Point Claude Desktop, Cursor or any MCP client at it.

The agent's **Connect** tab has the curl call, the OpenAI SDK snippets (Python and TypeScript) and the MCP client block filled in for that agent.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/agent-connect-dark.png">
  <img alt="An agent's Connect tab: the base URL and model id of the OpenAI-compatible API with a curl example that sends an API key, next to the agent's MCP server URL, its tool name and a client configuration block with the key header." src="docs/images/agent-connect-light.png">
</picture>

The full manual — building agents, HTTP tools, MCP servers, skills and their scripts, sub-agents, schedules, run subjects, memory, knowledge, spending limits, drafts and trying a run with one, metrics, fix notes, criteria and evaluations, test cases, the builder, plus both transport contracts — is in [docs/USAGE.md](docs/USAGE.md).

## Documentation

| File | What it covers |
|---|---|
| [docs/USAGE.md](docs/USAGE.md) | The manual: build agents, attach tools, call them, review the runs |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Running without Docker, production deployment, reverse proxy, backups |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Data model, the transports and the chat, the scheduler, memory, knowledge, evaluation, runner internals, the builder |
| [docs/DEVELOPING.md](docs/DEVELOPING.md) | Scripts, test levels, conventions |
| [SECURITY.md](SECURITY.md) | Accepted tradeoffs, deferred work, how to report a vulnerability |
| [CHANGELOG.md](CHANGELOG.md) | What changed in each version, and what an upgrade asks of you |

## Recording and privacy

Two things get stored and they are governed separately: the **run** (one row of metadata, no message content) and the **transcript** (the actual messages). The default is that your own experiments and the chat are recorded, and `/v1` and MCP traffic is not: an admin turns it on in **Settings**, and its messages are kept only for the agents that opt in.

**Transcripts are stored verbatim. There is no redaction.** If a caller sends an API key or a customer's email in a message, that is what lands in your database, in plaintext. Turning on recording for an agent that serves real users is a decision about their data, not just yours.

Agents with memory also keep what they saved, with no TTL and no redaction; a service key's holder picks, with `x-subject-id` or `x-memory-key`, which memory a run reads and writes.

Knowledge documents are kept in full, also with no TTL and no redaction, and their text is sent to the embedding provider to be indexed.

When an agent has criteria, its stored transcripts are also sent to the judge (TypeSafe's Jev, through OpenRouter's Decisions API or the host `JUDGE_URL` names, or OpenAI's when it is your provider) to be evaluated.

When you use the agent builder, the names and descriptions of what the instance has, and the notes, verdicts, written test cases and transcripts of the agent it improves, are sent to the builder's model at your provider.

The gates, the defaults and the retention TTLs are in [docs/USAGE.md](docs/USAGE.md#recording-and-privacy); the reasoning behind them, in [SECURITY.md](SECURITY.md).

What those rows add up to: how many runs came in through which transport, how many failed or were interrupted, how slow the typical one is against the slowest 5%, and what it cost.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/metrics-dark.png">
  <img alt="The metrics page: runs, with how many failed and were interrupted, latency, tokens with how many were cached, the cost reported by the provider, the evaluation pass rate and the runs awaiting review, with runs per day stacked by source, chat included, and a p50/p95 latency curve." src="docs/images/metrics-light.png">
</picture>

Separately: Next.js and Turborepo each phone home anonymous build telemetry by default. Docker and CI already disable both (`NEXT_TELEMETRY_DISABLED=1`, `TURBO_TELEMETRY_DISABLED=1`); set the same two variables yourself if you build or run scripts outside Docker.

## Security model

**The dashboard requires signing in** through your OpenID Connect provider. agentlathe stores no passwords. Accounts have fixed roles: `admin` (users, settings, MCP servers and skill scripts), `editor` (the rest of the dashboard) and `user` (the chat only); a new account waits as `pending` until an admin gives it one, unless an admin lets new accounts in as `user`.

**`/v1` and MCP take API keys.** A personal key acts as the person who created it, with their memory; a service key, which only an admin creates, reaches the agents it lists and names each run's subject with `x-subject-id`, for an integration that serves other people. Put a reverse proxy with TLS in front of anything you expose, and do not bind agentlathe directly to a public interface. `docker-compose.yml` binds the app to `127.0.0.1` only; `pnpm dev` does not. The operational details — the CSRF check, `APP_URL`, what to back up — are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md); the known tradeoffs and [how to report a vulnerability](SECURITY.md#reporting-a-vulnerability), in [SECURITY.md](SECURITY.md).

## Architecture

Turborepo + pnpm workspaces monorepo:

```
apps/web/                Next.js 16 (App Router) — dashboard UI + API routes ("/api/*", "/v1/*", "/mcp/*")
packages/db/             Drizzle ORM schema, migrations, Postgres client, seed scripts
packages/openai-server/  The OpenAI Chat Completions wire format, in both directions: request parsing and (streaming) response serialization
packages/runner/         Agent runtime: builds a ToolLoopAgent from a DB-defined agent
```

Agents, tools, skills, MCP servers and knowledge documents live in Postgres; `packages/runner` turns a DB row into a runnable agent on every request — nothing is pre-compiled per agent, so what you publish, and any edit to a tool or a skill, takes effect on the next call. **The run is the durable unit**: `/v1` is stateless by design, so a thread is just an optional `thread_id` grouping runs together. The chat is the one place with a conversation table, the person's history, and each of its turns is still a run.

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

- **Native provider support.** Another OpenAI-compatible endpoint already connects with `PROVIDER_BASE_URL` + `PROVIDER_API_KEY`, [with some limits](docs/DEPLOYMENT.md#model-provider). What remains is native support where a compatibility layer falls short (Anthropic's Messages API), and graceful handling of `/models` endpoints that lack OpenRouter's metadata (context limits, prices, what each model reads) beyond the providers listed there.

## License

[MIT](LICENSE).
