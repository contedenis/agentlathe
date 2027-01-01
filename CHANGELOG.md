# Changelog

What changed in each version of agentlathe, written for the people running an instance. Each version lists what you need to do when you upgrade under **Upgrading**. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/); before 1.0, a minor version may carry breaking changes, always listed under **Upgrading**.

## [Unreleased]

## [0.15.0] - 2027-01-01

### Added

- The description of an MCP tool can be corrected without touching its server, with the pencil on a selected tool in an agent's **Build** tab. The agent gets your text instead of the server's, at once and in every agent that uses the tool. See [MCP servers](docs/USAGE.md#mcp-servers).
- Running the test cases with a draft shows what the answers cost with the published agent and with the draft, without the judge. See [Test cases](docs/USAGE.md#test-cases).
- Test cases for an agent that has no runs yet: **Write a case**, in its **Evaluation** tab, takes a message and a yes/no question for the judge, and the builder can propose up to ten. They run with the agent's memory empty. The builder's model now also gets the latest written cases of the agent it is helping with. See [Test cases](docs/USAGE.md#test-cases).

### Changed

- `seed:demo` includes a corrected MCP description and written test cases that have not run, and `seed:runs` gives Ticket classifier two written ones with a result, and what each answer cost.

### Fixed

- On a phone, a long MCP tool name was cut off in the list that **Load tools** opens, and could push the rest of the panel sideways.
- A double click on **Create** could save a criterion, a skill, a tool, an MCP server or a chat folder twice, and copying criteria could copy them twice.
- When the provider reported a cost for only part of a run, or only for the agent or its sub-agent, the rest was left out of **Metrics** and of spending limits. Now it is estimated, with the price of the model that ran it, and a cost that cannot be known is not shown as a smaller one.
- A negative or impossible cost or token count from a provider could lower what had been spent.
- Two MCP servers, or two HTTP tools, with the same name hid each other's changes when comparing versions of an agent.
- In a test case, a tool could get the result kept for a different one with the same name.
- A null character or half an emoji in a text ended in "Internal server error" or was saved as another character. Now it is refused, saying why.
- Marking the same MCP tools as **Only reads** from two places at once could fail.

## [0.14.0] - 2027-01-01

### Added

- The page of a run shows what each sub-agent did: its task, its steps, the tools it called with their results, and the ones it was denied, at every level. Only its final answer was kept before, so a call denied or failed inside a sub-agent left no trace. It is stored with the transcript, under the recording setting of the agent that received the call. Runs from before this version do not have it. See [Sub-agents](docs/USAGE.md#sub-agents).
- Monthly spending limits, in US dollars: one for everyone, one for each member of a group and one per person, on **Users**, and one per service key, on **API keys**. Both pages show what each has spent this month. At the limit, new runs are refused until the next month and those in progress finish. There is no limit until you set one. See [Spending limits](docs/USAGE.md#spending-limits).

### Changed

- Searches in the dashboard and the chat ignore accents, so "maria" finds "María".
- The members of a group are picked in a table with a search. A long name or email no longer runs out of the dialog.
- The **Support team** group of `seed:demo` has a spending limit.

### Fixed

- When the server refused a message in the chat, the error was shown as raw JSON, and an edited message was lost.
- When the server refused to regenerate an answer in the Playground, the previous one disappeared from the screen.
- A null character in what a tool returned lost the whole transcript of the run.
- `seed:runs` could leave **Support coordinator** without runs.

## [0.13.0] - 2026-12-31

### Added

- Runs have a new status, **interrupted**, for the ones cut from outside: someone clicked **Stop** or closed the Playground, the client closed the connection, or the app restarted. They were recorded as fine, or as failed when they came from MCP or a schedule. Their page says why; they do not count as failed, are not judged on their own and do not go to **Needs attention**. See [Agents](docs/USAGE.md#agents).
- In the chat, an answer that was cut off says so and offers **Try again**, naming the tools it had already used, because trying again may repeat what they did. The agent is told about it in the next message.
- `MODEL_SILENCE_SECONDS` stops a run whose model sends nothing for that long, 5 minutes by default and 10 for the calls that are not streamed. Before, it waited for the 30 minutes of the whole run. The time tools take does not count.
- `seed:runs` includes a few interrupted runs.

### Changed

- When the app stops, it waits up to 20 seconds for every run in progress, not only the scheduled ones, and records the ones it has to cut. Meanwhile it takes no new runs: `/v1`, MCP, the chat and the Playground answer 503. A `/v1` client whose run is cut gets an error instead of what looked like a complete answer.
- A schedule pauses itself after 5 or more failures in a row over at least 24 hours. An hourly one used to pause after an outage of five hours.

### Fixed

- The transcript of a run that failed or was cut in `/v1`, MCP or a schedule keeps the steps it had finished. It was stored without an answer.
- A run whose MCP client left while it was being asked for an approval went on for up to two minutes. It now ends at once.
- A schedule that paused itself went on showing a next run.
- The latency chart on **Metrics** cut off the first digit of 100 seconds or more.
- After **Stop** in the Playground, a tool in progress went on showing as running.
- If the app stopped while an approved tool was running in the chat, the approval stayed open and could be given twice.

## [0.12.0] - 2026-12-31

### Added

- With `PROVIDER_BASE_URL` pointing straight at OpenAI, Mistral, Groq, DeepSeek or xAI, **Metrics** estimates the cost, each model has its own context size, and images are not sent to a model that the list says cannot read them. With OpenAI, PDFs go whole to the models that read them, instead of as their text. They come from LiteLLM's public list of models, since those providers do not publish them: see [Model provider](docs/DEPLOYMENT.md#model-provider).
- **Builder model** and **Judge model**, on **Settings**, let you pick from a list, like the model of an agent. With OpenRouter, the second lists all its decision models, not only Jev. A model that is not listed can still be typed.
- Opening any of these lists shows the available models, not only the one already chosen.
- `/v1` accepts `response_format`, so a client can ask an agent for JSON, with or without a schema. It was ignored before. The parameters that still have no effect, such as `temperature`, `max_tokens` and `tools`, are now [documented](docs/USAGE.md#openai-compatible-api-v1), and a run whose client sent `tools` shows a warning.
- When an attached file is too long for the agent to get all its text, or has no text it can read, an ⓘ by its name says so before the message is sent.
- `DB_POOL_MAX` sets how many connections to Postgres each process keeps open, 10 by default.
- **Metrics** shows how much of the input the provider read from its cache.

### Changed

- The cost on **Metrics** is what the provider reported for each run, as OpenRouter does. It was an estimate with a single price per model, which could be far from what the seller that answered charges. Without a reported cost it is still estimated, now with cached input at its own price.
- An agent with memory and documents it always reads now gets its memory after them, so the provider can take the documents from its cache whoever is asking. In our measurements, that went from 0% to 95% of the input of such a request.
- A request waits at most 30 seconds for a free Postgres connection and then fails, instead of waiting forever.
- Runs are judged with Jev 1.16 by default instead of 1.13, at half the price.
- With OpenAI as the provider, runs and test cases are judged by OpenAI's own Decisions API (`gpt-6-luna` by default), with the same key and nothing else to set.

### Fixed

- Runs in the chat, the Playground and streamed `/v1` calls had no token count with a provider that only reports it when asked, such as LM Studio or Ollama. It is now always asked for.
- Grouping notes, drafting the question of a test case and compacting a memory failed with a provider that does not accept the JSON mode they ask for, such as LM Studio. They now ask again without it.
- The documentation said any OpenAI-compatible provider works as well as OpenRouter. [Model provider](docs/DEPLOYMENT.md#model-provider) now says what works with another one, what needs setting up and what is missing, and that Ollama drops the start of a long conversation unless you raise its context.
- Stopping an agent in the Playground while a tool was running broke that conversation: every later message failed. The agent now learns that the call was cut, and that it may have taken effect.
- With an approval waiting, a message sent from another tab broke the chat, and one sent in the Playground broke that conversation. The approval now has to be answered first.
- Approving a change to a memory could overwrite an edit made to the same entry at that very moment. The change is now rejected, as when the entry had changed before.
- With attachments in S3, files stayed in the bucket for good when one of several uploads of the same request failed.
- An attached image counted as if it were text, so one of about 300 KB could make an agent drop the results of its earlier tools, as if its model's context were full. The definitions of its tools, instead, were not counted. From the second step of a run, the count is now what the provider reports.
- On `/v1`, a streamed answer included the calls to tools that were denied for needing approval, as if the client had to run them, and most clients then failed on the next message. The same happened, streamed or not, when a run used up its steps on a denied or failed call. They no longer appear, and a run that uses up its steps ends with `finish_reason: "stop"`.
- A file of more than about 18 MB sent to `/v1` was refused as invalid JSON, although the limit is 20 MB. A request now takes up to 50 MB, and a larger one is refused saying so. If a proxy in front of the app limits request bodies, raise it to 50 MB.
- **Settings** said that any provider serves the Jev judge. It now names a judge only where there is one, and says what to set where there is not.

## [0.11.0] - 2026-12-29

### Added

- **Failures that repeat.** An agent's **Evaluation** tab lists what goes wrong most, by how many runs it happened in, with the runs behind each failure. Failed verdicts are joined by criterion. **Mark as fixed** takes a failure off the list, and it comes back if it happens again. Open notes and 👎 comments are joined when you press **Group them**, which sends them, and the agent's criteria, to the builder model.
- **Test cases.** From a failure that repeats, **Add cases** turns some of its runs into test cases, with a question that says whether it is fixed. Each failure shows how many cases it has, and is never offered the same conversation twice. **Add good runs** does it with runs people were happy with. Each case keeps its own copy of the conversation, so it does not expire with the run.
- **Run the test cases with a draft.** **Run with the draft** answers every case with the published agent and with the draft, and the judge says which pass. It works in the background. A call the original run made gets its recorded result, a new call to a tool marked **Only reads** is made once and kept, and any other is simulated: nothing is sent or changed. The result says what the draft fixes and what it breaks, each case opens to both answers, and **Review and publish** warns when a case does not pass, without stopping you. When the judge is not sure, you decide. Each case uses tokens of the agent's model and the judge's.
- **Let new accounts in as users.** With this switch on **Users**, whoever signs in for the first time with a verified email can use the chat at once, instead of waiting for an admin. It is off by default. Set `AUTH_ALLOWED_DOMAINS` if your provider signs in people from outside.
- Tools can be marked **Only reads**: HTTP tools in their form, MCP tools with the eye next to the shield.

### Changed

- Runs and their transcripts are kept for 180 days by default, instead of 90 and 14, so there is more history to review. Both can still be changed on **Settings**.
- Only an admin can delete a memory, or an agent that was used outside the Playground. Editors can still deactivate that agent, and delete one that was only tried.
- **Forget subject** says how many test cases it deletes, and points to **Users** when the subject is someone whose account can be turned off instead.
- `seed:runs` gives Ticket classifier a failure that repeats and four test cases, with a result for its draft.

### Upgrading

- This version needs a new database: its migrations are merged into one, which stops with an error on a 0.10.0 database and leaves it as it was.

## [0.10.0] - 2026-12-28

### Added

- **Drafts.** Changes to an agent's prompt, model, max steps, skills, tools, sub-agents and knowledge are now a draft: you talk to it next to the editor while people keep getting the published agent in the chat, `/v1`, MCP and schedules. **Review and publish** shows what changes, removed approvals first, and applies it for everyone. An agent has one draft, shared by its editors. Draft runs have the source **Draft**, use the agent's real tools, save nothing to memory, and stay out of the metrics and automatic evaluation.
- **History.** **History** in an agent's **Build** tab lists the versions published, the 50 most recent, with who published it, when and what changed. To go back to one, load it into the draft, try it and publish it.
- **Try a run with the draft.** **Try with draft**, on a run whose agent has one, repeats its last message with the draft and shows both answers side by side, with their calls, time, tokens and verdicts. A tool or sub-agent call identical to one of the original's returns the recorded result; before any other call to a tool or sub-agent, it asks you whether to skip it or run it for real. Each try uses tokens, and the judge's when the original has verdicts.

### Changed

- Editing an agent's prompt, model, tools or knowledge in the dashboard no longer reaches people until you publish it. `PATCH /api/agents/[id]` still changes the published agent at once.
- The agent page is now where you edit an agent. **Build** has the editor next to the Playground and **Settings** has its name, ID, memory, chat access and recording, which still apply when you save them. They replace the Playground and Configuration tabs and the edit page, whose links open the agent page.
- The builder's changes to an existing agent go into its draft.
- A run's **Fix drafts** tab is now **Fix notes**.
- Each knowledge search returns the ten closest passages instead of five, so the one with the answer is more likely to be among them. Each search puts about 1,000 more tokens in the model's context.
- Runs from MCP clients and schedules keep their tool calls in the transcript, not only the final answer, so you can review them and the judge sees them. Their transcripts take more space, and judging them more tokens.
- The database migrations run from the app's own image, so a deployment no longer builds or stores a second image of about 3 GB for them.
- `seed:demo` gives Ticket classifier a criterion, a draft and three published versions, and `seed:runs` gives it runs to open with **Try with draft**.

### Fixed

- `/v1` answered with an error to any request that carried a `system` or `developer` message, as most OpenAI clients send. They now reach the model after the agent's own prompt.
- An agent's **Model** field lost its value when you opened it and clicked away, and a typed model that is not in the catalog when you left the field.
- A Playground turn that failed had no link to its run.
- When an answer failed or was stopped before its first word, every message after it was refused, in the chat, the Playground and the builder.
- Changing tabs on an agent's page while it was refreshing, as right after saving, could reload the page and lose the Playground conversation.
- The chat's list of agents cut off the first ones when there were too many for the screen.
- An agent proposed by the builder opened in the form without an ID, so it could not be saved until you wrote one.
- An agent page with an invalid address showed an error instead of **Not found**.
- An agent called over MCP that paused for an approval after calling other tools forgot those calls when it went on.

### Upgrading

- This version needs a new database: its migrations are merged into one, which stops with an error on a 0.9.0 database and leaves it as it was.
- The Dockerfile's `migrator` target is gone. If you deploy without the compose file, build only `runner` and apply the migrations with it: `node db/dist/migrate.mjs`. The demo data is loaded the same way, with `node db/dist/seed-demo.mjs`. After upgrading, `docker image prune` frees the space of the old image.

## [0.9.0] - 2026-12-03

### Added

- **Sign-in.** The dashboard asks people to sign in through your OpenID Connect identity provider: Google, Microsoft Entra ID, Okta, Keycloak, Authentik or any other. agentlathe stores no passwords and keeps no tokens from the provider. [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#sign-in) walks through registering it, with Google step by step.
- **Roles and a Users page.** Accounts are **admin** (users, Settings, MCP servers, skill scripts), **editor** (the rest of the dashboard) or **user** (the chat only). A new account waits as **pending** until an admin gives it a role on **Users**, where an admin can also turn an account off. `AUTH_ALLOWED_DOMAINS` limits which email domains can create an account at all.
- **Chat.** `/chat` is a chat for your agents: people with the **user** role land there, editors and admins open it from the sidebar. Each chat keeps its history, says what the agent is doing (searching the documents, asking another agent), folded into one line once it is done, without showing what its tools were sent or returned or what the model reasoned, shows a tool's exact arguments before you approve it, and keeps the agent working if you close the page. Images, PDFs and text files can be attached: images go to models that read them, PDFs whole to models that read files and as text to the rest. Chats can be renamed, pinned, filed in folders, searched by title and deleted; the last answer can be regenerated and the last message edited. A line under the message box tells people that their conversations can be reviewed. Every turn is a run you can review, with source **Chat**. The chat works on a phone, where the list of chats opens from the header.
- **Feedback from the chat.** 👍/👎 under each answer, with an optional comment on 👎. A 👎 lands in **Needs attention** (Home and Runs) until someone marks it reviewed on the run page; **Runs** can be filtered by feedback and shows it on each row.
- **Attachments in the Playground and on `/v1`.** The Playground has the chat's 📎, and `/v1` takes OpenAI `image_url` parts (base64 or `https`) and `file` parts (base64). The same file sent again, as `/v1` and the Playground resend the conversation, is stored once, and the run page shows it.
- Attachments can be stored in any S3-compatible bucket (AWS S3, Cloudflare R2, Garage, SeaweedFS) instead of Postgres: set `S3_BUCKET` ([docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#attachment-storage)).
- The Playground looks like the chat: answers without a bubble next to the agent's initials, a single message box with 📎 inside, and **Copy** next to **Note a fix** and **Open run**. The run page shows transcripts the same way.
- The dashboard's sidebar keeps the MCP and API addresses behind a **Connect** button, so the whole menu fits on a laptop screen.
- `DASHBOARD_ENABLED=false` serves only the chat from a deployment, to expose it while the dashboard stays private.
- **API keys for `/v1` and MCP**, under **API keys**. A personal key acts as the person who made it, with their memory, on every agent or the ones they pick; a service key, made by an admin, reaches only the agents it lists and names each run's subject with `x-subject-id`, for an integration that serves other people. A key is shown once and can be revoked.
- **Groups**, on **Users**, and a **Chat** card in the agent form: an agent is in the chat for nobody (the default), for everyone, or for some groups. The card warns when an agent with one shared memory would carry what one person says to another.
- Each run page says who started it: the person in the Playground, the API key (and its owner) on `/v1` and MCP.
- An agent can show its reasoning in the chat (**Show its reasoning in the chat**, on its **Chat** card, off by default): people open it from a folded block above the answer, when the model shares its reasoning. The Playground and the run page show it folded for every run.
- The **Guide** has a section on the chat and access: publishing an agent, groups, roles, API keys and feedback. The agent form's **Chat** card links to it.
- `seed:demo` puts General orchestrator in the chat for everyone and Support coordinator, showing its reasoning, for a new **Support team** group, also on a demo seeded before. Run after someone has signed in, `seed:runs` adds chat runs for those agents, some rated 👍 or 👎, a few of the 👎 still waiting for review.
- `seed:demo` gives its **agentlathe local** MCP server a service key for Response writer, now that `/mcp` asks for one, also on a demo seeded before. The key is stored in the server's headers like any MCP credential; revoke it on **API keys** if you do not want it.
- For development, `docker-compose.yml` has a Dex identity provider with test users under the `dev-idp` profile ([docs/DEVELOPING.md](docs/DEVELOPING.md#signing-in-locally)) and a SeaweedFS S3 server under `dev-s3`.

### Changed

- Only an admin can forget a subject, now that it also deletes a person's chats and their name on the runs they started.
- A chat or Playground message carries at most 10 files.
- **API keys** shows admins who made each service key.
- Only an admin can add, change or test-run a skill's script; editors see it read-only and can still attach the skill to an agent.
- Settings and MCP servers are admin-only. An editor can still pick an MCP server's tools in the agent form, from the server's saved address.
- The builder's message box is the same as the chat's and the Playground's: one rounded box that grows with the text, with the send button inside it.

### Security

- Files attached in the chat, the Playground or `/v1` go to the agent's model provider with the message: images to models that read them, PDFs whole to models that read files. An `https` image URL sent to `/v1` is passed to the provider, which fetches it.
- With `S3_BUCKET` set, attachments are stored in that bucket, outside the database: back it up and protect it like the database.
- Chat messages are kept with no TTL and no redaction until the person deletes the chat, and every editor and admin can read them, with the transcripts of their runs. A line under the message box tells people so. See [SECURITY.md](SECURITY.md#the-chat-keeps-what-people-write-and-editors-can-read-it).

### Upgrading

- **Sign-in is required from this version on.** Before upgrading, register agentlathe at your identity provider with the redirect URI `<APP_URL>/api/auth/callback/oidc`, and set in `.env`: `AUTH_SECRET` (`openssl rand -base64 32`; compose refuses to start without it), `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` and `ADMIN_EMAIL`, the address that signs in as the first admin. Optional: `OIDC_PROVIDER_NAME` for the button, `AUTH_ALLOWED_DOMAINS`. Without the `OIDC_*` values the login page says what is missing and nobody can sign in.
- **Set `APP_URL` to the exact URL people open**, `https://…` in production: sign-in redirects back to it and the session cookie is set for it.
- **`/v1` and MCP require an API key from this version on**, as `Authorization: Bearer <key>`: every existing client gets a 401 until it sends one. Create the keys under **API keys** before upgrading clients: a service key for each integration that sends `x-subject-id` for its users, personal keys for people calling their agents from their own tools (a personal key ignores `x-subject-id`). Scripts and `curl` calls to the dashboard's `/api/*` routes now need a session cookie.

## [0.8.0] - 2026-11-28

### Added

- **Guide.** The sidebar has a **Guide** page: how to set up a first agent, which option to use for what (system prompt, skills, tools, sub-agents, knowledge, memory), the kinds of memory with examples, knowledge's two modes, and answers to the usual "why did my agent…" questions. Each card of the agent form links to its section, in a new tab so the form keeps what you typed.
- The agent form explains its less obvious fields in a tooltip next to them (ⓘ): the model, the description, max steps, each kind of tool, the memory types and the memory key. Each card also says in a line what it is for.

### Changed

- The demo seeds cover what the last releases added. `seed:demo` creates a skill with a script, also on a demo seeded before; `seed:runs` gives its synthetic runs a transcript, verdicts for the agents that have criteria and a few open notes, so the Runs page, the evaluation charts and **Improve with builder** have something to show. All of it is invented data, as before.

### Removed

- The minimal `seed` command (one agent, one skill, one HTTP tool). `seed:demo` creates everything it did and more, so there is one example set to choose instead of two.

### Upgrading

- No migration. If a script of yours runs `pnpm --filter @agentlathe/db seed`, run `seed:demo` instead. Databases seeded with it keep their "General assistant" agent, its skill and its tool: delete them by hand if you no longer want them.

## [0.7.1] - 2026-11-27

### Changed

- A database statement that runs longer than 60 seconds is stopped and fails, instead of holding a connection for as long as it takes. `DB_STATEMENT_TIMEOUT_SECONDS` changes the limit.
- Expired runs and transcripts are deleted a thousand at a time. An instance with a large backlog, after lowering a retention setting for example, no longer cleans it up in one long statement that blocks other writes.

### Fixed

- A run started with **Run now** is part of the shutdown: on `SIGTERM` the app waits for it like for a scheduled run, and marks it interrupted if it has to cut it. Before, it was cut at once and stayed "running" until a scheduler noticed three minutes later, or indefinitely with the scheduler off.

### Upgrading

- No migration. If your `DATABASE_URL` goes through PgBouncer or another pooler that rejects the `statement_timeout` startup parameter, the app cannot connect after this upgrade: set `DB_STATEMENT_TIMEOUT_SECONDS=0`, which leaves the limit to the server, or allow the parameter in the pooler (`ignore_startup_parameters` in PgBouncer).
- If you run statements against a very large instance that legitimately take more than a minute, such as knowledge search without pgvector over hundreds of thousands of passages, raise `DB_STATEMENT_TIMEOUT_SECONDS`.

## [0.7.0] - 2026-11-27

### Added

- **Agent builder.** **New agent** has a **Describe it to the builder** button. Say what the agent is for and the builder, which knows what this instance has and which models your provider serves, proposes a configuration: model, system prompt, what to attach and why, and what the agent would need that the instance does not have yet. **Load into form** puts the proposal in the agent form for you to review and save; the builder never saves anything. See [USAGE.md](docs/USAGE.md#the-agent-builder).
- **Improve with builder.** An agent's page has **Improve with builder**. There the builder reads the open notes on that agent's runs, the verdicts where a run failed a criterion or the judge was unsure, and the runs themselves, and looks for the cause they share. Its proposal says what differs from the saved configuration and how many open notes it answers, and loads into the edit form. After you save, it offers to mark those notes applied.
- **Skill scripts.** A skill can carry a JavaScript script besides its text, for what models get wrong on their own: arithmetic, dates, parsing and validating data. The agent gets it as a tool of its own, named after the skill, with an optional JSON Schema for its input; the script receives that input and returns a JSON value. The skill form runs the script against a test input before you save it, and a script can require approval before running, like a tool. A script's runs show on the run page and as a row of their own on the metrics page, apart from the loads of the skill's text, and editing a script creates a new agent version. See [USAGE.md](docs/USAGE.md#scripts).
- The builder also proposes what is missing: a new skill, with a script when the job is computing; a schedule for an agent; and evaluation criteria, such as one that would catch a problem it just fixed. Each opens in its own form.

### Security

- The builder sends its model, at the same provider your agents use, the names and descriptions of this instance's active HTTP tools (with their input schemas and whether they need approval), skills, knowledge collections and agents, the names of its MCP servers, and the tools of a server it looks up. When it works on an agent it also sends that agent's configuration, system prompt and memory key included, its schedules and criteria, and the notes, verdicts, run errors and transcripts it reads. Outside those transcripts, which carry whatever the run's tools returned, it never sends an endpoint, a credential, a skill's text or script, or another agent's prompt. Its conversations are not recorded on the server: no run, no transcript, no cost on the metrics page. The browser tab keeps them until it is closed.
- What the builder reads can carry text written to steer it. It cannot save anything, and the card of a proposal names what it changes, so read it before saving. See [SECURITY.md](SECURITY.md#the-builder-sends-your-catalog-to-its-model).
- A skill's script runs in a sandbox inside the app process: no network, no files, no environment variables and no packages, two seconds and 64 MB at most, and a result cut at the same limit as a tool's. Four run at a time per process; sixteen more wait their turn and any beyond that fail at once. Anyone who reaches the dashboard can write and run a script in that sandbox, and a script is stored in the agent's versions like the skill's text. See [SECURITY.md](SECURITY.md#skill-scripts-run-in-a-sandbox-and-only-admins-can-write-one).

### Upgrading

- A migration adds the script columns to skills and the builder model setting. The compose `migrator` applies it on `docker compose up --build`; without Docker, run `pnpm --filter @agentlathe/db migrate` before starting the app. The dependencies changed too: without Docker, run `pnpm install` first.
- The builder is off until you set "Builder model" under **Settings** to a model your provider serves. Pick a capable one: it writes system prompts. Its calls are billed by your provider like any other. Setting it is also what lets the catalog, and the notes, verdicts and transcripts of an agent you improve, be sent to that provider.
- Existing skills are unchanged: a skill has no script until you write one.
- Scripts run inside the app process, each in a short-lived worker thread: up to three seconds of one core and 64 MB per run, four at a time per process. Leave the container room for it if your agents use them.

## [0.6.0] - 2026-11-27

### Added

- **Connect tab.** Each agent has a **Connect** tab with a curl call, OpenAI SDK snippets in Python and TypeScript, and an MCP client block, filled in with that agent's ID and this instance's address, ready to copy. See [USAGE.md](docs/USAGE.md#calling-your-agents).
- **A review queue you can walk.** **Runs** filters by **Needs attention** (runs that failed or carry an open note, the list Home shows) and, from an agent's **Runs** link, by agent; both combine with the existing filters. A run opened from the list has arrows to the newer and the older run in that same filtered list, so you no longer return to the list between runs. Home's list links to that queue. See [USAGE.md](docs/USAGE.md#reviewing-verdicts).
- **A context size for endpoints that report none.** `CONTEXT_LIMIT_FALLBACK` sets the context size assumed for a model whose size your provider does not report, which is every model on Ollama, LiteLLM or vLLM. Until now those were all treated as 128,000 tokens, so a long conversation on a smaller model was never trimmed and ended in a provider error.
- The Playground has a **New conversation** button, instead of reloading the page to start a new thread.

### Changed

- **Run time limit.** A run that takes longer than 30 minutes (`RUN_TIMEOUT_SECONDS`) is stopped and recorded as failed, instead of waiting on a provider or a tool that never answers. A stuck scheduled run used to hold its slot indefinitely while every later occurrence was skipped as overlapping; it now fails, counts toward the five failures that pause the schedule, and frees the slot. A sub-agent's work counts toward its caller's limit, and the time spent waiting for a tool approval does not count. In the Playground the conversation says the run exceeded its time limit.
- **Tool result size.** HTTP tool results are cut at a quarter of the agent's model context, counting four characters per token, instead of at a fixed 256 KB: about 1 MB on a model with a 1,000,000-token context, 128 KB on a 128,000-token one, 8 KB on a local 8,000-token one. The fixed limit wasted most of a large context and overflowed a small one. MCP tool results, which were not cut at all, get the same limit.
- **`/v1` streaming errors.** A streaming `/v1` call that fails no longer sends the provider's or the tool's error text to the client. It ends with the same generic message a non-streaming call already returned, `The server had an error while processing your request.`; the real error is on the run. A streaming run stopped by the time limit says so.
- **Agent page tabs.** The agent page is organized in tabs, Playground, Configuration, Evaluation and Connect, each using the full width; the Playground keeps its conversation while you look at another tab. **Runs** and **Metrics** links open that agent's runs and its results by version. The address follows the tab, so a reload or a shared link opens the same one: `?tab=evaluation`, `configuration` or `connect`.
- **Sidebar groups.** **Build** holds Agents, Schedules and Memory; **Library** holds what agents share — HTTP Tools, Skills, MCP Servers and Knowledge — and can be collapsed, which your browser remembers; **Review** holds Runs and Metrics. Every page is where it was.
- **Settings page.** What to record, how long runs and transcripts are kept, and the judge model moved from a popover on the Metrics page to **Settings**, at the bottom of the sidebar. The indicator on the Metrics page that shows which sources are recorded now links there.
- **Clearer names.** Three names that meant two things each were split. The Home list of failed runs and runs with open notes is now **Needs attention**; "to review" is only ever about verdicts the judge was unsure of. The **Runs** filter for runs with a failing verdict is **Failed a criterion**, so "failed" alone always means the run itself failed. The **Tools** section is now **HTTP Tools**, since agents also get tools from MCP servers and sub-agents.
- The Playground shows **Memory key** only for agents that have a custom-key memory.
- The model catalog an agent's context size is read from is refreshed every hour, so a model your provider added after the app started no longer needs a restart to get its real context size.

### Fixed

- A tool whose name is longer than 64 characters for the model (a sub-agent with a long ID, a long HTTP tool name, or a long MCP server name plus tool name) no longer makes providers reject the whole call: the name is shortened to 64 characters, ending in a short code that keeps it distinct.
- An MCP tool that returns a very large result no longer puts all of it in the model's context and the stored transcript: it is cut and marked `[truncated]`, as HTTP tool results already were, and a response from an MCP server larger than 8 MB is refused while it is read.
- Processing a very large knowledge document no longer holds all of its passages in memory at once (a 20 MB text file could take several hundred MB, enough to stop a small container): passages are stored as they are embedded. A document only becomes searchable once all of them are in, and one that fails for good keeps none.
- A memory compaction whose model never answers no longer holds a database connection until the process restarts: it gives up after three minutes and is recorded as failed.
- An MCP server that answers just after the 30-second connection limit no longer leaves its connection open for the life of the process.

### Security

- Next.js is updated from 16.2.9 to 16.4.6, which closes 25 published advisories. Among them: a way around the proxy that carries this app's cross-site request check, remote code execution through the image optimization endpoint (`/_next/image`, which is on even though the app does not use it) and on servers hosted on Windows, and two denial-of-service bugs. Upgrade even if the instance is only reachable through your proxy.
- A `/v1` request with a very long invalid `messages` array can no longer exhaust the process's memory.
- No dependency of the running app has a published advisory left.

### Upgrading

- There is no migration in this version, but its dependencies changed: `docker compose up --build` rebuilds the image; without Docker, run `pnpm install` before starting the app.
- Runs are now stopped after 30 minutes. If your agents legitimately run longer, for example with slow local models, raise `RUN_TIMEOUT_SECONDS` (new, optional, 1800 by default).
- HTTP tool results are cut at a quarter of the model's context instead of at 256 KB, and MCP tool results, uncut until now, at the same limit. On a model with a 1,000,000-token context a tool that returns a lot now puts about four times more into every later step of the run, and into its cost (more on larger models, up to 8 MB); on a model with less than about 262,000 tokens of context, HTTP tool results are cut earlier than before.
- An MCP server whose response to one call is larger than 8 MB now fails that call; until now it was read whole.
- If `PROVIDER_BASE_URL` points at an endpoint that does not report context sizes (Ollama, LiteLLM, vLLM), set the new, optional `CONTEXT_LIMIT_FALLBACK` to your smallest model's context in tokens. Without it every model is assumed to have 128,000, as before, and that is also what the quarter for tool results is taken of.
- A client of `/v1` that showed or parsed the error text of a failed streaming call now gets the generic message; look the failure up on the **Runs** page.
- Tools with a name longer than 64 characters appear under their shortened name in runs recorded from now on; on the metrics page their earlier calls stay under the old name.
- Not new, but now documented: with several replicas, tool approvals asked over MCP need each MCP client pinned to one replica. See [DEPLOYMENT.md](docs/DEPLOYMENT.md#production-deployment).

## [0.5.0] - 2026-11-25

### Added

- **Knowledge.** The new **Knowledge** section holds collections of documents agents can consult: PDF with a text layer, Markdown and plain text, up to 20 MB each. Each document is processed in the background — text extracted, split into passages and embedded with `EMBEDDING_MODEL` — and shows whether it is waiting, processing, ready or failed, and why; one that failed at the provider can be retried. The document page shows the extracted text, which is what agents read (the beginning of it, for a long document), and the original can be downloaded. Attach collections in the agent's new **Knowledge** card: by default the agent gets a `search_knowledge` tool and its instructions list the collections with their descriptions, so describe what each one holds. Each search returns the five closest passages with their collection, document and page. See [USAGE.md](docs/USAGE.md#knowledge).
- **Always read.** A collection attached as **Always read** goes whole into the agent's instructions, as reference material and not as instructions. The collections read whole share a quarter of the model's context: the agent form shows how much of it they take, and a collection that does not fit is searched instead for that run, which says so on the run and the agent page.
- The run page shows each knowledge search with its query and the passages it returned. An agent's version now includes the name, description and mode of each attached collection, not its documents: adding a document to a collection does not create a new version.

### Security

- The text of every document you upload is sent to the embedding provider (`PROVIDER_BASE_URL`, OpenRouter by default), and the passages an agent finds, or the documents it reads whole, reach the agent's model as part of its runs. Documents and their text have no TTL and no redaction, and anyone who reaches the dashboard can read and download them.
- A document can carry text written to steer the agent. Documents read whole are framed as data, not instructions, and search results arrive as tool output, but a model can still follow what it reads. See [SECURITY.md](SECURITY.md#knowledge-is-sent-out-to-be-indexed-and-read-as-data).

### Upgrading

- A migration adds the knowledge tables. The compose `migrator` applies it on `docker compose up --build`; without Docker, run `pnpm --filter @agentlathe/db migrate` before starting the app.
- The compose stack now runs Postgres from `pgvector/pgvector:0.8.6-pg16-trixie` instead of `postgres:16`: the same Postgres 16 on the same Debian release, so the existing `postgres_data` volume is reused. A volume first created by a `postgres:16` image from before mid-2025 (Debian bookworm) logs a collation version mismatch; run `REINDEX DATABASE agentplatform` and then `ALTER DATABASE agentplatform REFRESH COLLATION VERSION` once, and the same `ALTER DATABASE` for `postgres` and `template1`, which log it too. The image tag is pinned, so Postgres minor updates now arrive with agentlathe updates instead of on every pull.
- Without Docker, pgvector is optional. With the `vector` extension installed before you migrate (the `postgresql-16-pgvector` package, or your managed provider's switch), the migration creates it and search runs much faster; without it the migration logs a notice and goes on, and search uses plain SQL with the same results. Installing it later takes `CREATE EXTENSION vector` and a restart of the app. Once it exists, a `pg_dump` of the database only restores on a server that has pgvector.
- Documents are embedded with `EMBEDDING_MODEL` (default `openai/text-embedding-3-small`) through `PROVIDER_BASE_URL` and `PROVIDER_API_KEY`, so the provider must serve an OpenAI-compatible embeddings endpoint; OpenRouter does. Changing the model re-embeds every document, and until a document is re-embedded search does not find it. Every replica must use the same `EMBEDDING_MODEL`, or they keep re-embedding each other's documents.
- Uploaded documents are processed right after the upload; retries, documents interrupted by a restart and re-embedding after a model change wait for the next scheduler tick, or the next upload or retry. With `SCHEDULER_ENABLED=false` on every process, they wait for an upload or a retry.
- A reverse proxy in front of the app must accept request bodies of up to 25 MB for document uploads; nginx's `client_max_body_size` defaults to 1 MB, and larger uploads fail with 413.
- `search_knowledge` is now a tool name of its own. An HTTP or MCP tool of an agent with a searched collection that resolves to it is renamed for the model (`search_knowledge_2`), keeping its approval gate.

## [0.4.0] - 2026-11-07

### Added

- **Run subjects.** A run can say who it acted for: send `x-subject-id` on `/v1` or MCP, fill **Act as subject** in the Playground, or give a schedule a subject. The run page shows it and **Runs** filters by it. It is a label the caller picks, not an identity anyone checked.
- **Memory.** Give an agent one in its configuration: **Agent memory** (one for all its runs), **Agent memory per subject** (one per `x-subject-id`), or **Agent memory with a custom key**, used only when the request sends `x-memory-key` with the value set in the agent. Its entries are added to the end of the agent's instructions on every run, and the agent adds, edits and deletes them itself; changes are saved when the run ends and seen from the next run, or wait for your approval when the memory asks for it. When a memory passes 90% of its limit, the agent's model consolidates it to 60%, keeping pinned entries untouched; what it merged or dropped can be restored from each entry's history. The new **Memory** section edits, pins and restores entries and keeps every change; the run page shows the memory a run loaded and what it changed. A run without the subject or key its memory needs runs without it and says so on the run and the agent page, when that source is recorded. See [USAGE.md](docs/USAGE.md#memory).
- **Forget subject.** On a per-subject memory, or on **Runs** filtered by a subject, deletes that subject's memory in every agent, the transcripts and fix drafts of its runs, and the schedules that act for it. Its runs stay in metrics, without the subject.

### Security

- `x-subject-id` and `x-memory-key` are labels the caller picks: whoever sends one reads and writes that memory. Before giving memory to an agent that serves people you do not control, have your proxy set `x-subject-id` from the identity it authenticated, and turn on **Require approval** for that memory. What a memory holds reaches the instructions of later runs. Memory has no TTL and no redaction; see [SECURITY.md](SECURITY.md#memory-trusts-the-callers-labels-and-keeps-what-it-is-told).

### Upgrading

- `memory_add`, `memory_update` and `memory_delete` are now tool names of their own. An HTTP or MCP tool of an agent with memory that resolves to one of them is renamed for the model (`memory_add_2`), keeping its approval gate.
- A migration adds the run subject and the memory tables. The compose `migrator` applies it on `docker compose up --build`; without Docker, run `pnpm --filter @agentlathe/db migrate` before starting the app.
- Existing agents get no memory until you choose one in their configuration, and runs that send no `x-subject-id` are recorded as before.

## [0.3.0] - 2026-10-18

### Added

- **Schedules.** An agent can run on its own every hour, day, weekday, week or month, at a time in your time zone, with a message that can carry the date and when it last succeeded. Each time a schedule comes due it leaves an occurrence that says whether it ran, was skipped (missed or still running) or was blocked, and why; **Run now** starts one on demand. Five failed runs in a row pause the schedule. Managed in the new **Schedules** section, or through `/api/schedules`.
- Scheduled runs appear in **Runs** with the source **Scheduled**, with their transcript, and the agent and run pages link to their schedules. Approval-gated tools are denied in them, as on `/v1`.

### Changed

- Expired runs and transcripts are also deleted about every ten minutes while the app runs, not only when someone opens a page that shows runs.

### Security

- An instance that only serves `/v1` or MCP no longer keeps runs and transcripts past their retention, as long as its scheduler runs.
- Docker images built from a local checkout no longer contain your `.env` files. Until now `apps/web/.env.local`, with its `PROVIDER_API_KEY` and any `AGENTLATHE_SECRET_*` you kept there, was copied into the `migrator` image (the `app` image was not affected).

### Upgrading

- A migration adds the schedule tables. The compose `migrator` applies it on `docker compose up`; without Docker, run `pnpm --filter @agentlathe/db migrate` before starting the app.
- Scheduled runs are recorded by default, under a new **Schedules** switch in "What to record".
- Every app process now runs the scheduler, and several replicas can share one database. Set `SCHEDULER_ENABLED=false` on the processes that should not run it.
- On `SIGTERM` the app waits up to 20 seconds for scheduled runs in progress. The image sets `NEXT_MANUAL_SIG_HANDLE=true` for that, and the compose file gives the app `stop_grace_period: 30s`; under another orchestrator, allow at least 30 seconds before it kills the container. Without Docker, set `NEXT_MANUAL_SIG_HANDLE=true` in the environment of `next start` to get the same.
- If you built the images from a checkout that had `apps/web/.env.local`, rebuild them (`docker compose build`), delete the old `migrator` image and its build cache (`docker builder prune`), and rotate the `PROVIDER_API_KEY` and any `AGENTLATHE_SECRET_*` values that file held if the image ever left your machine.

## [0.2.0] - 2026-10-18

### Added

- **Evaluators.** Agents carry criteria: yes/no questions about each run, with optional descriptions of a pass and a fail, an "Only evaluate when" condition and their own thresholds. TypeSafe's Jev judges every new run with a stored transcript against them; verdicts the judge is unsure about land in a review queue, and your review overrides the judge. A fix draft turns into a criterion in one click, checked against the run it came from, and criteria can be copied between agents. Managed in the agent page's **Evaluation** tab.
- **Agent versions.** Every recorded run points at the configuration it ran with. The run page opens that configuration from its short hash.
- **Evaluation metrics.** Pass rate per criterion and agent version, with what changed between one version and the next, the pass rate over time, and how often your reviews agree with the judge. `/metrics` adds the overall pass rate and the runs awaiting review.
- **A judge endpoint of your own.** `JUDGE_URL` and `JUDGE_API_KEY` point the judge at TypeSafe's own API or any other host that serves Jev; the judge model is a setting under "What to record" in `/metrics`.

### Changed

- The run page shows its counts in one line and its review work in two tabs, **Evaluation** and **Fix drafts**, each labelled with what waits in it.
- The agent form groups "Record external traffic" and the new "Evaluate new runs automatically" under **Recording and evaluation**.

### Fixed

- A tool that fails, or input that does not match a tool's schema, no longer marks a Playground run as failed, hides the tool's error behind "An error occurred." or closes the agent's MCP connections mid-run.
- A Playground turn that continues after an approval is recorded with its real output instead of an empty one.
- `/v1` transcripts that carry an OpenAI tool-call history are read correctly, and a non-streaming `/v1` call can no longer be recorded twice.

### Security

- When an agent has active criteria, the transcripts of its evaluated runs are sent to the judge: TypeSafe, through OpenRouter or the host `JUDGE_URL` names. Agents without criteria send nothing.
- Agent versions keep a snapshot of each configuration (system prompt, skills, tool schemas) for as long as the agent exists, without MCP auth and with URLs reduced to scheme and host. A secret typed into a prompt stays in that history after you edit it. See [SECURITY.md](SECURITY.md).

### Upgrading

- Two migrations add the version and evaluation tables. The compose `migrator` applies them on `docker compose up`; without Docker, run `pnpm --filter @agentlathe/db migrate` before starting the app.
- Automatic evaluation is on for every agent, existing ones included, but does nothing until an agent has criteria.
- The judge uses OpenRouter's Decisions API with `PROVIDER_API_KEY` by default. If `PROVIDER_BASE_URL` points at another provider, evaluations fail until you set `JUDGE_URL` and `JUDGE_API_KEY` (see `.env.example`).

## [0.1.0] - 2026-09-14

First public release: agents defined in Postgres and exposed through an in-app Playground, an OpenAI-compatible `/v1` and one MCP endpoint per agent, with HTTP tools, MCP servers, skills, sub-agents and approval gates. Every call becomes a run you can read and annotate with fix drafts, and `/metrics` covers runs, latency, tokens and cost.

[Unreleased]: https://github.com/contedenis/agentlathe/compare/v0.15.0...HEAD
[0.15.0]: https://github.com/contedenis/agentlathe/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/contedenis/agentlathe/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/contedenis/agentlathe/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/contedenis/agentlathe/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/contedenis/agentlathe/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/contedenis/agentlathe/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/contedenis/agentlathe/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/contedenis/agentlathe/compare/v0.7.1...v0.8.0
[0.7.1]: https://github.com/contedenis/agentlathe/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/contedenis/agentlathe/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/contedenis/agentlathe/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/contedenis/agentlathe/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/contedenis/agentlathe/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/contedenis/agentlathe/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/contedenis/agentlathe/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/contedenis/agentlathe/releases/tag/v0.1.0
