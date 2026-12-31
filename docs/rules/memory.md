# Memory

The mechanism is in [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md#memory). What you must not break:

- **One memory per agent.** `memory_stores` is owned by its agent (`owner_agent_id`, cascade) with at most one row per scope and one active; there is no shared memory. A custom key is a selector the request must match, not a store other agents can use.
- **A run reads a frozen snapshot and writes at the end.** The memory tools only append to `RuntimeCtx.memoryDrafts`, shared by reference with sub-agents like `subAgentBudget`; `createRunRecorder` commits them after `recordAgentRun`, because the run id does not exist before. Writing to the database from a tool's `execute` breaks "seen from the next run", the per-run diff, and the run id on every version.
- **Versions are append-only.** Every change to an entry's text, deletions and restores included, is a new `memory_entry_versions` row under a new partition revision, through `applyMemoryOps` (`packages/db/src/memory.ts`); nothing updates or deletes a version except deleting the partition (and `run_id` going null when its run expires). Pinning is a flag on the entry, not a version. `memory_seen` stores only revisions, and the run page rebuilds content with `readPartitionAt`: an in-place edit would rewrite what past runs saw.
- **Compaction never overwrites a newer change.** It applies with `expectedRevision` and under an advisory lock per partition, runs off the response via `after()`, and its failures are recorded, never thrown at the run.
- **A missing subject or key is a warning, never an error.** The run goes on without memory and records `warnings` (`agent_runs.warnings`); a transport must not refuse the request for it.
- **Forgetting a subject leaves no trace of the id.** `forgetSubject` deletes rows rather than tombstoning them; anything new that stores a subject id must be added to it.
