import type { AgentBuild } from "@agentlathe/db/constants";
import { describe, expect, it } from "vitest";
import {
  changedFields,
  describeChanges,
  rebaseDraft,
  removedApprovals,
} from "./draft-changes";

const build = (change: Partial<AgentBuild> = {}): AgentBuild => ({
  model: "test/model",
  systemPrompt: "Be brief.",
  maxSteps: 6,
  skillIds: ["s1", "s2"],
  toolIds: [],
  subAgentIds: [],
  mcpTools: [{ serverId: "m1", toolName: "send", needsApproval: true }],
  knowledge: [{ collectionId: "k1", mode: "search" }],
  ...change,
});

describe("changedFields", () => {
  it("ignores the order of a selection and of the keys the database returns", () => {
    expect(
      changedFields(
        build(),
        build({
          skillIds: ["s2", "s1"],
          mcpTools: [{ needsApproval: true, serverId: "m1", toolName: "send" }],
        }),
      ),
    ).toEqual([]);
    expect(
      changedFields(build({ systemPrompt: null }), build({ systemPrompt: "" })),
    ).toEqual([]);
  });

  it("sees an approval or a mode that changed", () => {
    expect(
      changedFields(
        build(),
        build({
          mcpTools: [
            { serverId: "m1", toolName: "send", needsApproval: false },
          ],
          knowledge: [{ collectionId: "k1", mode: "always" }],
        }),
      ),
    ).toEqual(["mcpTools", "knowledge"]);
  });
});

describe("rebaseDraft", () => {
  it("keeps what was published after the draft started, next to the draft's own edits", () => {
    const draft = { base: build(), config: build({ skillIds: ["s1"] }) };
    const result = rebaseDraft(draft, build({ maxSteps: 8 }));

    expect(result.config).toEqual(build({ skillIds: ["s1"], maxSteps: 8 }));
    expect(result.moved).toEqual(["maxSteps"]);
    expect(result.conflicts).toEqual([]);
    expect(result.base).toEqual(build({ maxSteps: 8 }));
  });

  it("asks when both sides changed the same field, and not when they agree", () => {
    const draft = { base: build(), config: build({ maxSteps: 10 }) };

    const conflict = rebaseDraft(draft, build({ maxSteps: 8 }));
    expect(conflict.conflicts).toEqual(["maxSteps"]);
    expect(conflict.config.maxSteps).toBe(10);
    expect(rebaseDraft(conflict, build({ maxSteps: 8 })).conflicts).toEqual([
      "maxSteps",
    ]);

    expect(rebaseDraft(draft, build({ maxSteps: 10 })).conflicts).toEqual([]);
  });
});

describe("what a publish shows", () => {
  const next = build({
    skillIds: ["s1", "s3"],
    mcpTools: [{ serverId: "m1", toolName: "send", needsApproval: false }],
  });

  it("names what is added and removed", () => {
    expect(
      describeChanges(build(), next, {
        s2: "Refunds",
        s3: "Tone",
        m1: "helpdesk",
      }),
    ).toEqual([
      {
        label: "Skills",
        kind: "text",
        hunks: [
          [
            { kind: "removed", text: "Refunds" },
            { kind: "added", text: "Tone" },
          ],
        ],
      },
      {
        label: "MCP tools",
        kind: "text",
        hunks: [
          [
            { kind: "removed", text: "helpdesk · send (asks first)" },
            { kind: "added", text: "helpdesk · send" },
          ],
        ],
      },
    ]);
  });

  it("names a tool that loses its approval, not one that is removed", () => {
    expect(removedApprovals(build(), next)).toEqual(["send"]);
    expect(removedApprovals(build(), build({ mcpTools: [] }))).toEqual([]);
  });
});
