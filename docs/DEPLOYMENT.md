# Deployment

Running agentlathe outside the Docker quickstart, and what to get right before it serves anything real. For the tradeoffs behind the security posture described here, see [SECURITY.md](../SECURITY.md).

## Running without Docker

You supply the Postgres. **Give agentlathe a database of its own** — it cannot share one. The migrations create 54 tables in `public`, and ten of the names are generic enough to collide with something you already have: `agents`, `tools`, `skills`, `settings`, `schedules`, `mcp_servers`, `users`, `sessions`, `accounts`, `chats`. Pointed at a database that already uses one of those, the migration aborts on the first collision and prints the `CREATE TABLE` it could not run, without saying that the name was already taken.

Its own schema is not a way around this: a `DATABASE_URL` carrying `?options=-c%20search_path%3D...` does set the search path, but the generated foreign keys are qualified as `"public"."agents"`, so the run dies on the first constraint instead.

Both failures are safe — migrations run in a transaction, so a failed one rolls back completely and leaves your existing tables untouched. Point `DATABASE_URL` at a database of its own and run it again.

Two things to know when that database is a managed one (Neon, Supabase, RDS and friends):

- **TLS**: append `?sslmode=require` to `DATABASE_URL` — the `pg` driver honors it, and nothing else in the app needs configuring. Without it, most managed providers refuse the connection.
- **Poolers**: the app sets `statement_timeout` as a startup parameter of every connection (see below). PgBouncer rejects startup parameters it does not know unless they are listed in `ignore_startup_parameters`; either list it there or set `DB_STATEMENT_TIMEOUT_SECONDS=0`.
- **Role privileges**: the migration records its journal in a `drizzle` schema that it creates on first run, so the role needs `CREATE` on the *database*, not just on `public`. A role that owns the database is enough; a locked-down role that can only write to `public` fails on the journal, not on your tables. No extensions are required — the schema uses `gen_random_uuid()`, which is core Postgres since 13. pgvector is optional (see below); most managed providers offer it.

**pgvector, optional.** [Knowledge](USAGE.md#knowledge) search works on plain Postgres and returns the same passages with or without the `vector` extension; with it, it is much faster (about 40 ms against 1 s over 10,000 passages in our measurements). To use it, install the extension on the server before you migrate — the `postgresql-16-pgvector` package on Debian/Ubuntu with the PGDG repository, or your managed provider's switch — and the migration creates it in the database. Without it, or without the privilege to create it, the migration goes on without it. Installed later, run `CREATE EXTENSION vector;` in the database and restart the app, which checks for it once per process. Once the extension exists, a `pg_dump` of the database fails on `CREATE EXTENSION vector` when restored on a server without pgvector.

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
AUTH_SECRET=<openssl rand -base64 32>
OIDC_ISSUER=...
OIDC_CLIENT_ID=...
OIDC_CLIENT_SECRET=...
ADMIN_EMAIL=you@example.com
EOF

# 4. run
pnpm dev
```

The `OIDC_*` values come from your identity provider ([Sign-in](#sign-in)); for a local Dex with test users, see [DEVELOPING.md](DEVELOPING.md#signing-in-locally). `apps/web/.env.local` is gitignored and is also where the e2e suite looks for `PROVIDER_API_KEY` — and where `AGENTLATHE_SECRET_*` variables (MCP auth references, see [docs/USAGE.md](USAGE.md#mcp-servers)) go when running without compose.

Note that `pnpm dev` does **not** bind to localhost the way the compose stack does — Next's dev server listens on all interfaces unless you pass a hostname (`next dev -H 127.0.0.1`).

## Production deployment

The [`Dockerfile`](../Dockerfile) builds one image, its `runner` target: the Next.js standalone output, with no workspace source and no devDependencies. It does two jobs, depending on the command:

- **Serve traffic**: its default command.
- **Apply the migrations**: `node db/dist/migrate.mjs`, with `DATABASE_URL` set. Run it once per deploy, before the app starts. It is idempotent.

[`docker-compose.yml`](../docker-compose.yml) is a working reference for that wiring — health check on postgres, `service_completed_successfully` on the migrator, `restart: unless-stopped` on the long-lived services. Adapt it rather than starting from scratch.

**The compose Postgres is `pgvector/pgvector:0.8.6-pg16-trixie`**: Postgres 16 with the `vector` extension, on Debian trixie like the current `postgres:16` image, so a `postgres_data` volume created by `postgres:16` is reused as is. A volume first created by a `postgres:16` image from before mid-2025, which was based on Debian bookworm, logs a collation version mismatch on start, because the C library changed underneath it; fix it once with `docker compose exec postgres psql -U postgres -d agentplatform -c 'REINDEX DATABASE agentplatform'` followed by `ALTER DATABASE agentplatform REFRESH COLLATION VERSION` the same way, then that `ALTER DATABASE` for `postgres` and `template1`, which log the mismatch too. The tag is pinned, so Postgres minor releases arrive when agentlathe updates it rather than on `docker compose pull`. The stack builds no vector index; should you add an HNSW one, building it needs more shared memory than Docker's default 64 MB `/dev/shm` — raise `shm_size` on the `postgres` service.

**Health endpoint.** `GET /api/health` does a `select 1` against the database and returns `200 {"status":"ok"}` or `503 {"status":"error"}`. Use it as your orchestrator's liveness/readiness probe and as the upstream check in your proxy; the compose stack already uses it as the app container's health check.

**Configure [sign-in](#sign-in) before anyone else can reach it.** The dashboard requires an account from your identity provider, and `/v1/*` and `/mcp/*` an API key, created under **API keys**. Terminate TLS at a reverse proxy, and keep the app itself bound to loopback or a private network.

**Give each integration its own service key, and let it name the subject.** With a service key agentlathe takes `x-subject-id` as sent, and a run's subject picks which memory it reads and writes, so the integration must set it from the identity it checked, never from what its users send. A personal key needs none of this: its runs act for its owner. See [SECURITY.md](../SECURITY.md#memory-trusts-the-callers-labels-and-keeps-what-it-is-told).

**Back up the `postgres_data` volume.** It holds everything: agents, tool definitions, MCP credentials **in plaintext** (except headers stored as `AGENTLATHE_SECRET_*` env references, which carry only the variable name — see [SECURITY.md](../SECURITY.md#secrets-are-stored-in-plaintext)), runs, transcripts, chats and their attachments, agent memory and knowledge documents (the original files and their text) **in plaintext**. With `S3_BUCKET` set, attachments live in that bucket instead: back it up together with the volume. A database dump is therefore a dump of every secret and every recorded conversation — treat the backups with the same care as the database. See [SECURITY.md](../SECURITY.md).

**This is not a Vercel deployment.** It needs a persistent Postgres it owns (not just any connection string — the TTL sweeps, the run recorder and the migration story assume it) and a long-lived process: streaming completions, MCP clients held open for the duration of a run, MCP approval elicitations that block on a human, run evaluations and knowledge documents that are processed in the background after the response has gone out, and the [scheduler](#the-scheduler). A container platform (Docker Compose, Fly, Railway, a VM, Kubernetes) fits; a serverless function does not.

**With several replicas, pin each MCP client to one.** An approval asked through MCP elicitation is held in the memory of the process that is running the agent, and the client's answer is a separate request. Behind a load balancer that request can reach another replica, which knows nothing about it: the approval is then denied after two minutes. Use sticky sessions, or serve `/mcp` from a single process. `/v1` and the dashboard are not affected.

**Skill scripts run inside the app process.** Each runs in a short-lived worker thread: up to three seconds of one core and 64 MB per run, four at a time per process. Size the container for four cores' worth of bursts and about half a gigabyte, or scripts will compete with requests. The builder needs no deployment step: it is off until "Builder model" is set in Settings.

**Database statements are stopped after 60 seconds.** `DB_STATEMENT_TIMEOUT_SECONDS` is how long one statement may run before Postgres cancels it, so a stuck query fails instead of holding a connection of the pool; `0` sends no limit and leaves the server's own. It applies to the app's connections, not to migrations. Compose reads it from `.env`.

**Each process keeps up to 10 connections to Postgres.** `DB_POOL_MAX` changes it: raise it if many people use the instance at once, and keep the sum over all replicas under the server's `max_connections` (100 by default in Postgres). A request that finds no free connection waits up to 30 seconds and then fails. Compose reads it from `.env`.

**Runs are stopped after 30 minutes.** `RUN_TIMEOUT_SECONDS` is how long a run may take before it is stopped and recorded as failed, 1800 by default; raise it for agents that legitimately run longer. Compose reads it from `.env`.

**A run also fails when its model goes silent.** `MODEL_SILENCE_SECONDS` is how long a model may send nothing while it answers, 300 by default, and twice that for the calls that are not streamed (schedules, MCP, sub-agents and `/v1` without `stream`), whose answer arrives all at once. The time a tool takes does not count. Raise it for a slow local model that takes longer to start. Compose reads it from `.env`.

**An endpoint that reports no context sizes needs `CONTEXT_LIMIT_FALLBACK`.** It is the context size, in tokens, assumed for a model whose size is not known (Ollama, LiteLLM, vLLM), 128,000 by default. Set it to your smallest such model's context, or long conversations on it end in a provider error, or lose their beginning without one, instead of being trimmed. **Ollama does the second**: it loads a model with a context of its own choosing, 4,096 tokens in our check, and drops what does not fit without saying so. Start it with `OLLAMA_CONTEXT_LENGTH` and give `CONTEXT_LIMIT_FALLBACK` the same value. Compose reads it from `.env`.

## Model provider

agentlathe calls one provider per instance, through the OpenAI Chat Completions format. OpenRouter is the default and the only one where everything works without more setup. `PROVIDER_BASE_URL` and `PROVIDER_API_KEY` point the instance at another; a local server that asks for no key still needs a value in `PROVIDER_API_KEY`.

Chat Completions is the only format it speaks, because nearly every provider serves it. OpenAI's Responses API and Anthropic's Messages API are not supported, so a model offered only through one of them cannot be called directly; check whether OpenRouter has it.

| | OpenRouter | Another OpenAI-compatible endpoint |
| --- | --- | --- |
| Agents, tools, streaming, token counts | Yes | Yes, if the endpoint supports tool calls and `stream_options` |
| Builder, grouping notes, memory compaction | Yes | Yes, with a model able to follow a JSON format |
| **Metrics**: runs, latency, errors, tokens, tool use | Yes | Yes |
| **Metrics**: cost | Yes, the real one | Estimated with a listed provider (below), or if its `/models` publishes prices the way OpenRouter does; otherwise it says "no published price" |
| Context size of each model | Yes | With a listed provider, or if its `/models` publishes `context_length`; otherwise one value for all: `CONTEXT_LIMIT_FALLBACK` |
| Images | Sent only to models that read them | Sent to every model, except those that a listed provider or its `/models` says do not read them |
| PDFs | Sent whole to models that read files, as their text to the rest | Sent whole to models that read them with OpenAI, or if its `/models` says so; otherwise as their text, without images or layout |
| Evaluating runs and test cases | Yes | Yes with OpenAI, through its own judge; otherwise needs `JUDGE_URL` and `JUDGE_API_KEY` |
| Knowledge search | Yes | Needs `EMBEDDING_MODEL` set to a model the endpoint serves |
| Demo agents | Yes | Needs `SEED_MODEL` when you seed them |

Checked with real models: OpenRouter, LM Studio and Ollama, images and embeddings included. Others that speak the same format, such as OpenAI, LiteLLM or vLLM, should behave like the second column, but nobody has checked them for this project yet.

**Listed providers: OpenAI, Mistral, Groq, DeepSeek and xAI**, called directly at their own address. They do not publish what their models cost, hold and read the way OpenRouter does, so agentlathe takes it from [LiteLLM's public list](https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json). A model missing from the list, such as a fine-tuned one, is treated like one of any other endpoint. The list is downloaded from `raw.githubusercontent.com` about once a day, only with these five, and nothing about your instance is sent. If your network blocks it, agents work as with any other endpoint. OpenAI refuses a request with more than 50 MB of files, counting those sent earlier in the same chat.

## Exposing only the chat

Set `DASHBOARD_ENABLED=false` on a deployment to serve only the chat (with sign-in, `/v1` and MCP): every dashboard page and its API answer 404, and `/` goes to `/chat`. Run it next to a normal deployment against the same database, for example the chat on the internet and the dashboard on a private network. Turn the scheduler off on one of them with `SCHEDULER_ENABLED=false` if you want it to run in one place.

The chat keeps a turn running after the person closes the page, in the process that started it. With several replicas, sticky sessions keep **Stop** working and one turn at a time per chat. A restart waits for the turns in flight and cuts the ones that do not end in time: see [Give it time to stop](#the-scheduler).

## Sign-in

agentlathe signs people in through an OpenID Connect identity provider: Google, Microsoft Entra ID, Okta, Keycloak, Authentik, or any other that publishes `/.well-known/openid-configuration`. It stores no passwords and keeps no tokens from the provider.

1. **Register agentlathe as an app at your provider** (a "web application" OAuth client), with the redirect URI `<APP_URL>/api/auth/callback/oidc`, for example `https://agents.example.com/api/auth/callback/oidc`. Ask for the `openid`, `email` and `profile` scopes.
2. **Set the environment** (in `.env` for compose, which forwards it):
   - `APP_URL` — the URL people open, `https://` in production. Sign-in redirects back to it and session cookies are set for it, so it must match exactly.
   - `AUTH_SECRET` — a random string that signs session cookies (`openssl rand -base64 32`). Changing it signs everyone out.
   - `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` — from step 1. `OIDC_PROVIDER_NAME` names the sign-in button.
   - `ADMIN_EMAIL` — the address that signs in as admin.
   - `AUTH_ALLOWED_DOMAINS` (optional) — comma-separated email domains allowed to create an account; anyone else is refused instead of waiting.
3. **Sign in as `ADMIN_EMAIL`**, then approve everyone else on **Users**. A new account starts as **pending** and sees nothing until an admin gives it a role. **Let new accounts in as users**, on the same page, gives the `user` role to new accounts with a verified email instead. The roles:

| Role | Can |
|---|---|
| `admin` | Everything: users, settings, MCP servers (they hold credentials), adding, changing or test-running a skill's script, deleting an agent used outside the Playground, and forgetting a subject. |
| `editor` | Everything else in the dashboard: agents, tools, skills, knowledge, memory, schedules, runs, metrics, criteria. Not deleting a memory, or an agent used outside the Playground. |
| `user` | The chat only: the agents published for everyone or for one of their groups. |

The provider must mark the admin's email as verified (`email_verified`), or that account starts as pending like any other: some providers let anyone type any address. `ADMIN_EMAIL` is also the way back in: that account is made an active admin again every time it signs in. Changing someone's role or turning their account off signs them out.

**Google.** In the Google Cloud console, open *APIs & Services → Credentials*, create an *OAuth client ID* of type *Web application* and add the redirect URI above. Configure the consent screen as *Internal* if you use Google Workspace, so only your organization can sign in. Then:

```bash
OIDC_ISSUER=https://accounts.google.com
OIDC_CLIENT_ID=<client id>.apps.googleusercontent.com
OIDC_CLIENT_SECRET=<client secret>
OIDC_PROVIDER_NAME=Google
```

With an *External* consent screen any Google account can create a pending account, or one with access to the chat if new accounts are let in as users; set `AUTH_ALLOWED_DOMAINS` to keep the list to your domains.

## The scheduler

Every app process runs a scheduler loop alongside the server: every 30 seconds it starts the [schedules](USAGE.md#schedules) that are due and picks up [knowledge documents](#knowledge-processing) waiting to be processed, and every ten minutes or so it sweeps expired runs and transcripts. There is no separate worker to deploy.

- **It needs a long-lived process.** Schedules only fire while an app process is up. A schedule that came due while none was running is skipped, not caught up.
- **Several replicas are fine.** Due schedules are claimed in Postgres, so two processes never start the same occurrence. To keep the scheduler out of some replicas — a web-only replica, a staging copy pointed at production data — set `SCHEDULER_ENABLED=false` on them. The Schedules page warns when no process has ticked in the last 90 seconds.
- **Give it time to stop.** On `SIGTERM` the app takes no new runs (`/v1`, MCP, the chat and the Playground answer 503), waits up to 20 seconds for the ones in progress, whatever started them, then cuts the rest and records them as interrupted. A `/v1` or MCP client whose run is cut gets an error. The runner image sets `NEXT_MANUAL_SIG_HANDLE=true` so that Next.js does not exit before that, and the compose stack sets `stop_grace_period: 30s` (Docker's default is 10 seconds before `SIGKILL`). Under another orchestrator, allow at least 30 seconds. While it drains, the app still serves everything else, and requests in flight when it exits are cut.
- **Without Docker,** run `next start` or the standalone `server.js` with `NEXT_MANUAL_SIG_HANDLE=true` in the environment (not in a `.env` file, which is read too late) to get the same drain. Without it, Next.js exits at once: scheduled runs in progress end up marked interrupted three minutes later, and the others leave no run.

In development `pnpm dev` runs the scheduler too, against whatever database `apps/web/.env.local` points at; set `SCHEDULER_ENABLED=false` there to keep it quiet. Editing the scheduler's code needs a restart of the dev server: hot reload does not restart the loop. The browser E2E suite starts its server with the scheduler off.

## Knowledge processing

Uploaded documents are indexed by the app itself: extracted, split and embedded in the background, two at a time per process, with no separate worker.

- **The provider must serve embeddings.** Documents and search queries are embedded with `EMBEDDING_MODEL` (default `openai/text-embedding-3-small`) through `PROVIDER_BASE_URL` and `PROVIDER_API_KEY`, on its OpenAI-compatible `/embeddings` endpoint. OpenRouter serves it; for another provider, set `EMBEDDING_MODEL` to a model it serves. Compose forwards it from `.env`.
- **Every replica must use the same `EMBEDDING_MODEL`.** Each process re-embeds any document indexed with a model other than its own, so two values keep re-embedding each other's documents. Changing it on purpose re-embeds every document once, reusing the stored text; until a document is done, search does not find it.
- **Several replicas are fine.** Documents are claimed in Postgres like schedules, so two processes never index the same one.
- **Processing outside the upload needs the scheduler.** A document is processed right after its upload. Retries (up to three attempts, two minutes apart), documents interrupted by a restart and the re-embedding after a model change are picked up by the scheduler tick, or by the next upload or retry, which processes whatever is due; with `SCHEDULER_ENABLED=false` on every process, they wait for one of those. On `SIGTERM` with the scheduler on and `NEXT_MANUAL_SIG_HANDLE` set (the image sets it), the process gives back the documents it was indexing without spending an attempt; otherwise another process takes them over after 10 minutes.
- **Uploads are up to 20 MiB.** A proxy in front of the app must accept request bodies of up to 50 MB, which is what `/v1` takes with files in base64: `client_max_body_size 50m` in nginx, whose default is 1 MB.

## Attachment storage

Files attached in the chat, the Playground and `/v1` are stored in Postgres by default, once per content. To keep them in an S3-compatible bucket instead (AWS S3, Cloudflare R2, Garage, SeaweedFS), create the bucket and set in `.env`:

```bash
S3_BUCKET=agentlathe-attachments
S3_ACCESS_KEY_ID=...
S3_SECRET_ACCESS_KEY=...
S3_REGION=eu-west-1                  # default us-east-1; R2 uses auto
S3_ENDPOINT=https://<account>.r2.cloudflarestorage.com  # omit for AWS S3; any other store needs it
```

- With `S3_ENDPOINT`, objects are addressed path-style (`<endpoint>/<bucket>/<key>`); without it, at AWS (`https://<bucket>.s3.<region>.amazonaws.com`). The key needs `s3:PutObject`, `s3:GetObject` and `s3:DeleteObject` on `attachments/*`.
- Files stored before you set it stay in Postgres and are still served; new ones go to the bucket. Do not unset it while the bucket holds files: they become unreadable, and agentlathe stops deleting them.
- agentlathe deletes an object when nothing refers to its file any more, so no lifecycle rule is needed, and one that expires objects would break chats.
- An upload fails while the bucket is unreachable.

## Binding and CSRF

The dashboard requires [sign-in](#sign-in); `/v1` and MCP require an API key. `docker-compose.yml` binds the app to `127.0.0.1` only (`127.0.0.1:3000:3000`), so it is not reachable from outside the host by default. Running via `pnpm dev` does **not** have this restriction — Next's dev server listens on all interfaces unless you pass a hostname yourself, e.g. `next dev -H 127.0.0.1`.

**If you expose this beyond localhost, put a reverse proxy with TLS in front of it**, as described under [Production deployment](#production-deployment).

Mutating requests do go through a CSRF check (`apps/web/proxy.ts`): browser-initiated cross-site requests are rejected via `Sec-Fetch-Site`/`Origin`, and the `Host` header must be on the allowlist (`localhost:3000`, `127.0.0.1:3000`, or the host of `APP_URL`). Set `APP_URL` when serving on any other host **or port** — including the easy-to-miss case where port 3000 is busy and `next dev` silently moves to 3001: the dashboard loads fine, and every POST is rejected with 403 until `APP_URL=http://localhost:3001` is set. Non-browser clients (curl, OpenAI SDKs, MCP clients) skip the cross-site check but not the `Host` one: their calls to `/v1` and `/mcp` must use one of those hosts too.
