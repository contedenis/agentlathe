# Transports

The mechanism is in [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md#invocation-surfaces). What you must not break:

- **Dashboard (Playground)**: `POST /api/agents/[id]/chat` → `streamAgentForUI` (UIMessageStream for `useChat`). `needs_approval` tools pause the loop and surface an approval banner. Records run + transcript, and returns the thread id in `x-thread-id`. The subject and memory key come in the body (`subjectId` / `memoryKey`).
- **Public `/v1` (OpenAI-compatible)** is **stateless**: the client owns the full `messages` array. Requires an API key (`Authorization: Bearer`). Accepts optional `x-thread-id`, `x-subject-id` and `x-memory-key` headers (the last two through `readLabelHeader`, `apps/web/lib/run-context.ts`); the run's subject comes from `callerSubject`, never straight from the header. The client's `system` and `developer` messages are passed on (`allowSystemInMessages`, which the SDK leaves off and the chat and the Playground must too). Headless `needs_approval` tools are **denied** with an explanatory tool-result, never left hanging.
- **MCP** (`/mcp/agents/[id]`): one tool per agent (`ask_{slug}`), with elicitation-based approval when the client supports it, headless auto-deny when it does not. Requires an API key and reads `x-subject-id` / `x-memory-key` from the HTTP request, like `/v1`.
- **Agent lookup is centralised in `loadActiveAgent`** (`packages/runner/src/loaders.ts`) and every transport uses it: if the string is a uuid, look up by id; otherwise by **slug (preferred)**, falling back to name. Never compare an arbitrary name against a uuid column, and never query `agents` by hand in a transport.
- **Every transport that acts for a person or a key checks `limitReached` first**: see [recording](recording.md).
- **Every transport starts its run with `startRun` and passes on its signal**, or stopping and shutting down do not reach it: see [recording](recording.md).
