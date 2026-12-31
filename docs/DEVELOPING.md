# Developing

How to work on the agentlathe codebase — scripts, test levels, and conventions. For getting it running in the first place, see the [quickstart](../README.md#quickstart) or [running without Docker](DEPLOYMENT.md#running-without-docker).

## Prerequisites

The [requirements](../README.md#requirements) plus one thing: **Docker**, which development needs and running the app does not. It is required for `test:integration` and `test:e2e`, and not for `test`, `lint`, `typecheck` or `build`.

## Signing in locally

The dashboard needs a sign-in, and sign-in needs an OIDC identity provider. For development, `docker-compose.yml` has a [Dex](https://dexidp.io) under the `dev-idp` profile, configured in [`dev/dex.yaml`](../dev/dex.yaml) with three users whose password is `password`: `admin@agentlathe.test`, `editor@agentlathe.test` and `user@agentlathe.test`. Start it with:

```bash
docker compose --profile dev-idp up -d dex
```

Compose reads the whole file to start one service, so the root `.env` needs `PROVIDER_API_KEY` and `AUTH_SECRET` even for this. Then point `pnpm dev` at it in `apps/web/.env.local`:

```bash
AUTH_SECRET=dev-only-secret-dev-only-secret-dev-only
OIDC_ISSUER=http://localhost:5556/dex
OIDC_CLIENT_ID=agentlathe
OIDC_CLIENT_SECRET=agentlathe-dev-secret
OIDC_PROVIDER_NAME=Dex
ADMIN_EMAIL=admin@agentlathe.test
```

Sign in as the admin first; the editor and the user start as pending until the admin gives them a role on **Users**. Dex only redirects back to `http://localhost:3000`: to run the dev server elsewhere, add that origin's `/api/auth/callback/oidc` to `redirectURIs` in `dev/dex.yaml` and set `APP_URL`. The issuer is `localhost`, which the `app` container cannot reach, so this setup is for `pnpm dev`, not for the compose `app`. Dex keeps nothing on disk; the accounts live in agentlathe's database. The browser E2E suite starts a Dex of its own and needs none of this.

## Attachments in S3 locally

Attachments go to Postgres unless `S3_BUCKET` is set. To try the S3 path, `docker-compose.yml` has a [SeaweedFS](https://github.com/seaweedfs/seaweedfs) S3 server under the `dev-s3` profile; it checks no credentials and keeps nothing once removed. As for Dex, the root `.env` needs `PROVIDER_API_KEY` and `AUTH_SECRET`:

```bash
docker compose --profile dev-s3 up -d s3
curl -X PUT http://localhost:8333/agentlathe   # creates the bucket
```

Then in `apps/web/.env.local`:

```bash
S3_BUCKET=agentlathe
S3_ENDPOINT=http://localhost:8333
S3_ACCESS_KEY_ID=dev
S3_SECRET_ACCESS_KEY=dev
```

The integration suite of `packages/db` starts a SeaweedFS of its own and needs none of this.

## Scripts

Run from the repo root; Turborepo fans each one out to every package that defines it.

| Command | What it does |
|---|---|
| `pnpm dev` | Start Next.js (Turbopack) in dev mode |
| `pnpm build` | Production build of the web app (Next.js) |
| `pnpm lint` | Biome check: lint + import organization + format check |
| `pnpm format` | Biome: write formatting fixes |
| `pnpm typecheck` | `tsc --noEmit` per package |
| `pnpm test` | Unit suites — no database, no Docker |
| `pnpm test:coverage` | Unit suites with a v8 coverage report |
| `pnpm test:integration` | Testcontainers suites — needs Docker |
| `pnpm test:e2e` | End-to-end suites — needs Docker and a real `PROVIDER_API_KEY` |

## Test levels

Three levels, increasing in cost:

1. **Unit** (`*.test.ts`, colocated with source) — free and fast, no external dependencies. Includes `*.sdk.test.ts` files, which run the real `ToolLoopAgent` against a scripted `MockLanguageModelV4`; still no network or Docker. Also includes `*.test.tsx` component tests in `apps/web`, colocated with the component and rendered with Testing Library under jsdom. Run with `pnpm test`. The sandbox unit tests run the real QuickJS VM but replace the worker thread with an in-process stand-in; the real worker is only crossed by the browser E2E (the skill form's **Run script**), so a change to `sandbox.ts`, the worker or the QuickJS variant needs `pnpm test:e2e` or the standalone check in [the skill script rules](rules/skill-scripts.md).
2. **Integration** (`*.integration.test.ts`, under `tests/integration/` in `apps/web`, `packages/db` and `packages/runner`) — spins up a real Postgres via Testcontainers. Needs Docker; fails loudly (not a skip) if Docker is unavailable. Run with `pnpm test:integration`.
3. **E2E** (`*.e2e.test.ts` in `packages/runner/tests/e2e/`, `*.e2e.spec.ts` in `apps/web/tests/e2e/`) — needs Docker **and** a real `PROVIDER_API_KEY` (env or `apps/web/.env.local`), and calls a real model through OpenRouter, which **consumes OpenRouter credits** — the browser suite also has a run and an agent's test cases judged by the real Jev judge through OpenRouter's Decisions API, and the knowledge test embeds its documents and searches through the real embeddings endpoint. Run with `pnpm test:e2e`. The browser suite boots its own `next dev` on port 3100, and Next refuses to start a second dev server for the same `apps/web`: stop any `pnpm dev` first. Before the first run, install the Playwright browser once: `pnpm --filter web exec playwright install chromium`. The default model is `~deepseek/deepseek-v4-flash-latest` (the leading `~` is not a typo — it's OpenRouter's convention for an alias that always tracks the latest version of a model); set `E2E_MODEL` to point the suites at a different one.

CI (`.github/workflows/ci.yml`) runs levels 1 and 2 (`lint`, `typecheck`, `test`, `test:integration`, `build`) and builds the Docker `runner` image on every push to `main` and every pull request — it does not run e2e. A separate workflow (`.github/workflows/e2e.yml`) runs the e2e suite on manual `workflow_dispatch` only; its nightly cron trigger is commented out by default (see the workflow file for how to enable it). It needs the `PROVIDER_API_KEY` secret configured on the repository, and skips cleanly (no failure) when that secret isn't set — which is the case for forks that haven't configured it.

## Formatting and linting

Biome, not ESLint/Prettier. `pnpm lint` checks; `pnpm format` writes fixes. Config in `biome.json`: 2-space indent, Next + React linter domains, `organizeImports` on.

## Commit messages

Conventional Commits (`feat:`, `fix:`, `test:`, `docs:`, `build:`, etc.).

## Before opening a PR

`pnpm lint && pnpm typecheck && pnpm test && pnpm build`. Add or update tests for whatever you change. Read [CONTRIBUTING.md](../CONTRIBUTING.md) first for what to expect from the review side.
