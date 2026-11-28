# Deployment

Running agentlathe outside the Docker quickstart, and what to get right before it serves anything real. For the tradeoffs behind the security posture described here, see [SECURITY.md](../SECURITY.md).

## Running without Docker

You supply the Postgres. **Give agentlathe a database of its own** — it cannot share one. The migrations create 29 tables in `public`, and six of the names are generic enough to collide with something you already have: `agents`, `tools`, `skills`, `settings`, `schedules`, `mcp_servers`. Pointed at a database that already uses one of those, the migration aborts on the first collision and prints the `CREATE TABLE` it could not run, without saying that the name was already taken.

Its own schema is not a way around this: a `DATABASE_URL` carrying `?options=-c%20search_path%3D...` does set the search path, but the generated foreign keys are qualified as `"public"."agents"`, so the run dies on the first constraint instead.

Both failures are safe — migrations run in a transaction, so a failed one rolls back completely and leaves your existing tables untouched. Point `DATABASE_URL` at a database of its own and run it again.

Two things to know when that database is a managed one (Neon, Supabase, RDS and friends):

- **TLS**: append `?sslmode=require` to `DATABASE_URL` — the `pg` driver honors it, and nothing else in the app needs configuring. Without it, most managed providers refuse the connection.
- **Poolers**: the app sets `statement_timeout` as a startup parameter of every connection (see below). PgBouncer rejects startup parameters it does not know unless they are listed in `ignore_startup_parameters`; either list it there or set `DB_STATEMENT_TIMEOUT_SECONDS=0`.
- **Role privileges**: `drizzle-kit migrate` records its journal in a `drizzle` schema that it creates on first run, so the role needs `CREATE` on the *database*, not just on `public`. A role that owns the database is enough; a locked-down role that can only write to `public` fails on the journal, not on your tables. No extensions are required — the schema uses `gen_random_uuid()`, which is core Postgres since 13. pgvector is optional (see below); most managed providers offer it.

**pgvector, optional.** [Knowledge](USAGE.md#knowledge) search works on plain Postgres and returns the same passages with or without the `vector` extension; with it, it is much faster (about 40 ms against 1 s over 10,000 passages in our measurements). To use it, install the extension on the server before you migrate — the `postgresql-16-pgvector` package on Debian/Ubuntu with the PGDG repository, or your managed provider's switch — and the migration creates it in the database. Without it, or without the privilege to create it, the migration prints a notice and goes on. Installed later, run `CREATE EXTENSION vector;` in the database and restart the app, which checks for it once per process. Once the extension exists, a `pg_dump` of the database fails on `CREATE EXTENSION vector` when restored on a server without pgvector.

Migrations are run against `DATABASE_URL` from the shell; the Next.js dev server reads its own env from `apps/web/.env.local`. The commands below assume bash/zsh (inline env vars, a `cat <<'EOF'` heredoc) — on Windows, run them from Git Bash or WSL, or create `apps/web/.env.local` by hand with the same contents.

```bash
pnpm install

# 0. create the database (name assumed by the examples below: agentplatform)
createdb agentplatform

# 1. migrate (DATABASE_URL from the environment) — this connects to an
#    existing database; it does not create one
DATABASE_URL=postgres://postgres:postgres@localhost:5432/agentplatform \
  pnpm --filter @agentlathe/db migrate

# 2. optional seed
DATABASE_URL=postgres://postgres:postgres@localhost:5432/agentplatform \
  pnpm --filter @agentlathe/db seed:demo

# 3. env for the dev server
cat > apps/web/.env.local <<'EOF'
DATABASE_URL=postgres://postgres:postgres@localhost:5432/agentplatform
PROVIDER_API_KEY=sk-or-...
EOF

# 4. run
pnpm dev
```

`apps/web/.env.local` is gitignored and is also where the e2e suite looks for `PROVIDER_API_KEY` — and where `AGENTLATHE_SECRET_*` variables (MCP auth references, see [docs/USAGE.md](USAGE.md#mcp-servers)) go when running without compose.

Note that `pnpm dev` does **not** bind to localhost the way the compose stack does — Next's dev server listens on all interfaces unless you pass a hostname (`next dev -H 127.0.0.1`).

## Production deployment

The [`Dockerfile`](../Dockerfile) is a multi-stage build with two consumable targets:

- **`runner`** — the runtime image. Next.js standalone output only: no pnpm, no workspace source, no devDependencies. This is what serves traffic.
- **`migrator`** — the full builder stage, kept because `pnpm --filter @agentlathe/db migrate` (which runs `drizzle-kit migrate`) needs `drizzle-kit` and the `packages/db/drizzle` folder, neither of which ships in the standalone output. Run it once per deploy, before the app starts.

[`docker-compose.yml`](../docker-compose.yml) is a working reference for that wiring — health check on postgres, `service_completed_successfully` on the migrator, `restart: unless-stopped` on the long-lived services. Adapt it rather than starting from scratch.

**The compose Postgres is `pgvector/pgvector:0.8.6-pg16-trixie`**: Postgres 16 with the `vector` extension, on Debian trixie like the current `postgres:16` image, so a `postgres_data` volume created by `postgres:16` is reused as is. A volume first created by a `postgres:16` image from before mid-2025, which was based on Debian bookworm, logs a collation version mismatch on start, because the C library changed underneath it; fix it once with `docker compose exec postgres psql -U postgres -d agentplatform -c 'REINDEX DATABASE agentplatform'` followed by `ALTER DATABASE agentplatform REFRESH COLLATION VERSION` the same way, then that `ALTER DATABASE` for `postgres` and `template1`, which log the mismatch too. The tag is pinned, so Postgres minor releases arrive when agentlathe updates it rather than on `docker compose pull`. The stack builds no vector index; should you add an HNSW one, building it needs more shared memory than Docker's default 64 MB `/dev/shm` — raise `shm_size` on the `postgres` service.

**Health endpoint.** `GET /api/health` does a `select 1` against the database and returns `200 {"status":"ok"}` or `503 {"status":"error"}`. Use it as your orchestrator's liveness/readiness probe and as the upstream check in your proxy; the compose stack already uses it as the app container's health check.

**Put a reverse proxy with authentication in front of it. This is not optional.** agentlathe has no auth of its own. Anyone who reaches the dashboard can read every transcript you recorded, edit every agent, call every tool those agents can reach, and run JavaScript in the skill sandbox on your server. Terminate TLS and authenticate at the proxy (nginx/Caddy with OAuth2 or basic auth, an authenticating load balancer, a VPN), and keep the app itself bound to loopback or a private network.

**If the proxy authenticates the callers of `/v1` or MCP, let it name the subject.** agentlathe takes `x-subject-id` as sent, and a run's subject picks which memory it reads and writes. Have the proxy set `x-subject-id` from the identity it checked, overwriting any value the client sent, so one caller cannot act as another; the header is agentlathe's own name, not one auth proxies set for you (such as `x-user` or `x-forwarded-user`). See [SECURITY.md](../SECURITY.md#memory-trusts-the-callers-labels-and-keeps-what-it-is-told).

**Back up the `postgres_data` volume.** It holds everything: agents, tool definitions, MCP credentials **in plaintext** (except headers stored as `AGENTLATHE_SECRET_*` env references, which carry only the variable name — see [SECURITY.md](../SECURITY.md#secrets-are-stored-in-plaintext)), runs, transcripts, agent memory and knowledge documents (the original files and their text) **in plaintext**. A database dump is therefore a dump of every secret and every recorded conversation — treat the backups with the same care as the database. See [SECURITY.md](../SECURITY.md).

**This is not a Vercel deployment.** It needs a persistent Postgres it owns (not just any connection string — the TTL sweeps, the run recorder and the migration story assume it) and a long-lived process: streaming completions, MCP clients held open for the duration of a run, MCP approval elicitations that block on a human, run evaluations and knowledge documents that are processed in the background after the response has gone out, and the [scheduler](#the-scheduler). A container platform (Docker Compose, Fly, Railway, a VM, Kubernetes) fits; a serverless function does not.

**With several replicas, pin each MCP client to one.** An approval asked through MCP elicitation is held in the memory of the process that is running the agent, and the client's answer is a separate request. Behind a load balancer that request can reach another replica, which knows nothing about it: the approval is then denied after two minutes. Use sticky sessions, or serve `/mcp` from a single process. `/v1` and the dashboard are not affected.

**Skill scripts run inside the app process.** Each runs in a short-lived worker thread: up to three seconds of one core and 64 MB per run, four at a time per process. Size the container for four cores' worth of bursts and about half a gigabyte, or scripts will compete with requests. The builder needs no deployment step: it is off until "Builder model" is set in Settings.

**Database statements are stopped after 60 seconds.** `DB_STATEMENT_TIMEOUT_SECONDS` is how long one statement may run before Postgres cancels it, so a stuck query fails instead of holding a connection of the pool; `0` sends no limit and leaves the server's own. It applies to the app's connections, not to migrations. Compose reads it from `.env`.

**Runs are stopped after 30 minutes.** `RUN_TIMEOUT_SECONDS` is how long a run may take before it is stopped and recorded as failed, 1800 by default; raise it for agents that legitimately run longer. Compose reads it from `.env`.

**An endpoint that reports no context sizes needs `CONTEXT_LIMIT_FALLBACK`.** It is the context size, in tokens, assumed for a model whose size the provider's `/models` does not report (Ollama, LiteLLM, vLLM), 128,000 by default. Set it to your smallest such model's context, or long conversations on it end in a provider error instead of being trimmed. Compose reads it from `.env`.

## The scheduler

Every app process runs a scheduler loop alongside the server: every 30 seconds it starts the [schedules](USAGE.md#schedules) that are due and picks up [knowledge documents](#knowledge-processing) waiting to be processed, and every ten minutes or so it sweeps expired runs and transcripts. There is no separate worker to deploy.

- **It needs a long-lived process.** Schedules only fire while an app process is up. A schedule that came due while none was running is skipped, not caught up.
- **Several replicas are fine.** Due schedules are claimed in Postgres, so two processes never start the same occurrence. To keep the scheduler out of some replicas — a web-only replica, a staging copy pointed at production data — set `SCHEDULER_ENABLED=false` on them. The Schedules page warns when no process has ticked in the last 90 seconds.
- **Give it time to stop.** On `SIGTERM` the app stops claiming, waits up to 20 seconds for scheduled runs in progress, those started with **Run now** included, then aborts the rest and marks them interrupted. The runner image sets `NEXT_MANUAL_SIG_HANDLE=true` so that Next.js does not exit before that, and the compose stack sets `stop_grace_period: 30s` (Docker's default is 10 seconds before `SIGKILL`). Under another orchestrator, allow at least 30 seconds. While it drains, the app still serves HTTP, and requests in flight when it exits are cut.
- **Without Docker,** run `next start` or the standalone `server.js` with `NEXT_MANUAL_SIG_HANDLE=true` in the environment (not in a `.env` file, which is read too late) to get the same drain. Without it, Next.js exits at once and runs in progress end up marked interrupted three minutes later.

In development `pnpm dev` runs the scheduler too, against whatever database `apps/web/.env.local` points at; set `SCHEDULER_ENABLED=false` there to keep it quiet. Editing the scheduler's code needs a restart of the dev server: hot reload does not restart the loop. The browser E2E suite starts its server with the scheduler off.

## Knowledge processing

Uploaded documents are indexed by the app itself: extracted, split and embedded in the background, two at a time per process, with no separate worker.

- **The provider must serve embeddings.** Documents and search queries are embedded with `EMBEDDING_MODEL` (default `openai/text-embedding-3-small`) through `PROVIDER_BASE_URL` and `PROVIDER_API_KEY`, on its OpenAI-compatible `/embeddings` endpoint. OpenRouter serves it; for another provider, set `EMBEDDING_MODEL` to a model it serves. Compose forwards it from `.env`.
- **Every replica must use the same `EMBEDDING_MODEL`.** Each process re-embeds any document indexed with a model other than its own, so two values keep re-embedding each other's documents. Changing it on purpose re-embeds every document once, reusing the stored text; until a document is done, search does not find it.
- **Several replicas are fine.** Documents are claimed in Postgres like schedules, so two processes never index the same one.
- **Processing outside the upload needs the scheduler.** A document is processed right after its upload. Retries (up to three attempts, two minutes apart), documents interrupted by a restart and the re-embedding after a model change are picked up by the scheduler tick, or by the next upload or retry, which processes whatever is due; with `SCHEDULER_ENABLED=false` on every process, they wait for one of those. On `SIGTERM` with the scheduler on and `NEXT_MANUAL_SIG_HANDLE` set (the image sets it), the process gives back the documents it was indexing without spending an attempt; otherwise another process takes them over after 10 minutes.
- **Uploads are up to 20 MiB.** A proxy in front of the app must accept request bodies a little larger than that, for the multipart overhead: `client_max_body_size 25m` in nginx, whose default is 1 MB.

## Binding and CSRF

agentlathe is **single-tenant and has no authentication or authorization layer**. This is a deliberate scope decision, not an oversight. `docker-compose.yml` binds the app to `127.0.0.1` only (`127.0.0.1:3000:3000`), so it is not reachable from outside the host by default. Running via `pnpm dev` does **not** have this restriction — Next's dev server listens on all interfaces unless you pass a hostname yourself, e.g. `next dev -H 127.0.0.1`.

**If you expose this beyond localhost, you are responsible for putting your own reverse proxy and/or authentication in front of it.** Do not bind agentlathe directly to a public interface without one.

Mutating requests do go through a CSRF check (`apps/web/proxy.ts`): browser-initiated cross-site requests are rejected via `Sec-Fetch-Site`/`Origin`, and the `Host` header must be on the allowlist (`localhost:3000`, `127.0.0.1:3000`, or the host of `APP_URL`). Set `APP_URL` when serving on any other host **or port** — including the easy-to-miss case where port 3000 is busy and `next dev` silently moves to 3001: the dashboard loads fine, and every POST is rejected with 403 until `APP_URL=http://localhost:3001` is set. Non-browser clients (curl, OpenAI SDKs, MCP clients) are unaffected.
