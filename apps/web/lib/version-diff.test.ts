import { describe, expect, it } from "vitest";
import {
  diffText,
  diffVersions,
  readSnapshot,
  type VersionSnapshot,
} from "./version-diff";

const base: VersionSnapshot = {
  model: "openrouter/model-a",
  systemPrompt: "You help with orders.\nBe concise.\nNever promise refunds.",
  maxSteps: 10,
  skills: [
    { name: "Support tone", description: "How to talk", content: "Be kind." },
  ],
  httpTools: [
    {
      name: "Lookup order",
      description: "Finds an order",
      endpoint: "https://api.example.com/sha256:aaaaaaaaaaaa",
      inputSchema: { type: "object", properties: { id: { type: "string" } } },
      needsApproval: false,
    },
  ],
  mcpServers: [
    {
      name: "GitHub",
      serverUrl: "https://mcp.example.com",
      toolNames: ["search_issues"],
      approvalToolNames: [],
    },
  ],
  subAgents: [{ slug: "writer", description: "Writes replies" }],
  memoryStores: [],
  knowledge: [],
  descendants: [{ slug: "writer", hash: "h1" }],
};

const edit = (changes: Partial<VersionSnapshot>): VersionSnapshot => ({
  ...base,
  ...changes,
});

describe("diffVersions — MCP servers with the same name", () => {
  const warehouse = (
    host: string,
    description?: string,
  ): VersionSnapshot["mcpServers"][number] => ({
    name: "Warehouse",
    serverUrl: `https://${host}.example.com`,
    toolNames: ["search"],
    approvalToolNames: [],
    ...(description && { toolDescriptions: { search: description } }),
  });
  const changes = (
    from: VersionSnapshot["mcpServers"],
    to: VersionSnapshot["mcpServers"],
  ) => {
    const { entities, summary } = diffVersions(
      edit({ mcpServers: from }),
      edit({ mcpServers: to }),
    );
    return [summary, ...entities.map(({ name, status }) => [name, status])];
  };
  const one = warehouse("one", "First.");
  const two = warehouse("two", "Second.");
  const ONE = "Warehouse (https://one.example.com)";
  const TWO = "Warehouse (https://two.example.com)";

  it("shows what changed in each, and tells them apart", () => {
    expect(changes([one, two], [warehouse("one", "Edited."), two])).toEqual([
      "1 MCP server edited",
      [ONE, "changed"],
    ]);
    expect(
      changes([one, two], [warehouse("two", "Edited."), warehouse("one")]),
    ).toEqual(["2 MCP servers edited", [ONE, "changed"], [TWO, "changed"]]);
    expect(changes([one, two], [two, one])).toEqual(["no visible change"]);
  });

  it("shows when one of the two is added or removed", () => {
    expect(changes([one], [one, two])).toEqual([
      "+1 MCP server",
      [TWO, "added"],
    ]);
    expect(changes([one, two], [two])).toEqual([
      "−1 MCP server",
      [ONE, "removed"],
    ]);
  });

  it("tells apart even two with the same address", () => {
    const twin = warehouse("one", "Second.");
    expect(changes([one, twin], [twin])).toEqual([
      "−1 MCP server",
      [`${ONE} #2`, "removed"],
    ]);
    expect(changes([one, twin], [one, warehouse("one", "Edited.")])).toEqual([
      "1 MCP server edited",
      [`${ONE} #2`, "changed"],
    ]);
  });

  it("keeps the plain name, and the change of address, of a name used once", () => {
    expect(changes([one], [warehouse("two", "First.")])).toEqual([
      "1 MCP server edited",
      ["Warehouse", "changed"],
    ]);
  });
});

describe("diffVersions — HTTP tools with the same name", () => {
  const lookup = (
    host: string,
    description = "Looks it up.",
  ): VersionSnapshot["httpTools"][number] => ({
    name: "Lookup",
    description,
    endpoint: `https://${host}.example.com`,
    inputSchema: { type: "object" },
    needsApproval: false,
  });
  const changes = (
    from: VersionSnapshot["httpTools"],
    to: VersionSnapshot["httpTools"],
  ) => {
    const { entities, summary } = diffVersions(
      edit({ httpTools: from }),
      edit({ httpTools: to }),
    );
    return [summary, ...entities.map(({ name, status }) => [name, status])];
  };
  const ONE = "Lookup (https://one.example.com)";
  const TWO = "Lookup (https://two.example.com)";

  it("shows what changed in each, and when one is added or removed", () => {
    const [one, two] = [lookup("one"), lookup("two")];
    expect(changes([one, two], [lookup("one", "Edited."), two])).toEqual([
      "1 tool edited",
      [ONE, "changed"],
    ]);
    expect(changes([one], [one, two])).toEqual(["+1 tool", [TWO, "added"]]);
    expect(changes([one, two], [two])).toEqual(["−1 tool", [ONE, "removed"]]);
    expect(changes([one, two], [two, one])).toEqual(["no visible change"]);
    expect(changes([one], [two])).toEqual([
      "1 tool edited",
      ["Lookup", "changed"],
    ]);
  });
});

describe("diffText — line diffs with context", () => {
  it("returns no hunks for equal text", () => {
    expect(diffText("a\nb", "a\nb")).toEqual([]);
  });

  it("marks removed and added lines, keeping context around them", () => {
    expect(diffText("one\ntwo\nthree", "one\n2\nthree\nfour")).toEqual([
      [
        { kind: "context", text: "one" },
        { kind: "removed", text: "two" },
        { kind: "added", text: "2" },
        { kind: "context", text: "three" },
        { kind: "added", text: "four" },
      ],
    ]);
  });

  it("treats a missing trailing newline as no change", () => {
    expect(diffText("a\nb", "a\nb\n")).toEqual([]);
  });

  it("splits distant edits into separate hunks", () => {
    const from = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n");
    const to = from.replace("line 1\n", "LINE 1\n").replace("line 18", "x");
    expect(diffText(from, to)).toHaveLength(2);
  });
});

describe("diffVersions — what changed between two agent versions", () => {
  it("reports agent fields and summarizes them first", () => {
    const changes = diffVersions(
      base,
      edit({
        model: "openrouter/model-b",
        maxSteps: 20,
        systemPrompt: base.systemPrompt.replace("Be concise.", "Be brief."),
      }),
    );

    expect(changes.agent).toEqual([
      {
        label: "Model",
        kind: "value",
        from: "openrouter/model-a",
        to: "openrouter/model-b",
      },
      { label: "Max steps", kind: "value", from: "10", to: "20" },
      {
        label: "System prompt",
        kind: "text",
        hunks: [
          [
            { kind: "context", text: "You help with orders." },
            { kind: "removed", text: "Be concise." },
            { kind: "added", text: "Be brief." },
            { kind: "context", text: "Never promise refunds." },
          ],
        ],
      },
    ]);
    expect(changes.entities).toEqual([]);
    expect(changes.summary).toBe("prompt edited · model · max steps");
  });

  it("reports added, removed and edited entities by name", () => {
    const changes = diffVersions(
      base,
      edit({
        skills: [
          {
            name: "Support tone",
            description: "How to talk",
            content: "Be warm.",
          },
          {
            name: "Refunds",
            description: "Refund policy",
            content: "Ask first.",
          },
        ],
        httpTools: [],
      }),
    );

    expect(
      changes.entities.map(({ kind, name, status }) => [kind, name, status]),
    ).toEqual([
      ["skill", "Refunds", "added"],
      ["skill", "Support tone", "changed"],
      ["tool", "Lookup order", "removed"],
    ]);
    const edited = changes.entities.find((e) => e.name === "Support tone");
    expect(edited?.fields).toEqual([
      {
        label: "Content",
        kind: "text",
        hunks: [
          [
            { kind: "removed", text: "Be kind." },
            { kind: "added", text: "Be warm." },
          ],
        ],
      },
    ]);
    expect(changes.summary).toBe("+1 skill · 1 skill edited · −1 tool");
  });

  it("reports a script a skill gained, and reads a version stored before skills had scripts", () => {
    const changes = diffVersions(
      base,
      edit({
        skills: [
          {
            name: "Support tone",
            description: "How to talk",
            content: "Be kind.",
            script: "return 1;",
            inputSchema: null,
            needsApproval: true,
          },
        ],
      }),
    );

    const edited = changes.entities.find((e) => e.name === "Support tone");
    expect(edited?.fields.map((field) => field.label)).toEqual([
      "Script",
      "Script input schema",
      "Script approval",
    ]);
    expect(edited?.fields[2]).toMatchObject({ from: "", to: "required" });
    expect(diffVersions(base, base).entities).toEqual([]);
  });

  it("shows every field of an added entity against nothing", () => {
    const changes = diffVersions(edit({ httpTools: [] }), base);
    const [added] = changes.entities;
    expect(added).toMatchObject({ kind: "tool", status: "added" });
    expect(added.fields.map((field) => field.label)).toEqual([
      "Description",
      "Endpoint",
      "Input schema",
      "Requires approval",
    ]);
    expect(added.fields[3]).toEqual({
      label: "Requires approval",
      kind: "value",
      from: null,
      to: "no",
    });
  });

  it("diffs tool schemas as formatted JSON and approval as yes/no", () => {
    const [tool] = base.httpTools;
    const changes = diffVersions(
      base,
      edit({
        httpTools: [
          {
            ...tool,
            needsApproval: true,
            inputSchema: {
              type: "object",
              properties: { id: { type: "number" } },
            },
          },
        ],
      }),
    );
    const fields = changes.entities[0].fields;
    expect(fields.map((field) => field.label)).toEqual([
      "Input schema",
      "Requires approval",
    ]);
    expect(fields[0]).toMatchObject({ kind: "text" });
    expect(JSON.stringify(fields[0])).toContain('\\"type\\": \\"number\\"');
    expect(fields[1]).toEqual({
      label: "Requires approval",
      kind: "value",
      from: "no",
      to: "yes",
    });
    expect(changes.summary).toBe("1 tool edited");
  });

  it("lists MCP tool selection changes line by line", () => {
    const [server] = base.mcpServers;
    const changes = diffVersions(
      base,
      edit({
        mcpServers: [
          {
            ...server,
            toolNames: ["create_issue", "search_issues"],
            approvalToolNames: ["create_issue"],
          },
        ],
      }),
    );
    const [entity] = changes.entities;
    expect(entity).toMatchObject({
      kind: "mcp",
      name: "GitHub",
      status: "changed",
    });
    expect(entity.fields[0]).toEqual({
      label: "Selected tools",
      kind: "text",
      hunks: [
        [
          { kind: "added", text: "create_issue" },
          { kind: "context", text: "search_issues" },
        ],
      ],
    });
    expect(changes.summary).toBe("1 MCP server edited");
  });

  it("shows a corrected MCP description added, edited and removed, tool by tool", () => {
    const withDescriptions = (toolDescriptions?: Record<string, string>) =>
      edit({
        mcpServers: [
          {
            ...base.mcpServers[0],
            ...(toolDescriptions ? { toolDescriptions } : {}),
          },
        ],
      });
    const changes = diffVersions(
      withDescriptions({ a_edited: "Old.", b_removed: "Gone.", same: "Same." }),
      withDescriptions({ a_edited: "New.", c_added: "Here.", same: "Same." }),
    );
    expect(changes.entities).toEqual([
      {
        kind: "mcp",
        name: "GitHub",
        status: "changed",
        fields: [
          {
            label: "Corrected description of a_edited",
            kind: "text",
            hunks: [
              [
                { kind: "removed", text: "Old." },
                { kind: "added", text: "New." },
              ],
            ],
          },
          {
            label: "Corrected description of b_removed",
            kind: "text",
            hunks: [[{ kind: "removed", text: "Gone." }]],
          },
          {
            label: "Corrected description of c_added",
            kind: "text",
            hunks: [[{ kind: "added", text: "Here." }]],
          },
        ],
      },
    ]);

    const first = diffVersions(
      withDescriptions(),
      withDescriptions({ search_issues: "Finds issues." }),
    );
    expect(first.entities[0].fields).toMatchObject([
      { label: "Corrected description of search_issues" },
    ]);
    expect(first.summary).toBe("1 MCP server edited");
  });

  it("notes a sub-agent whose own configuration changed, direct or not", () => {
    const changes = diffVersions(
      edit({
        descendants: [
          { slug: "deep", hash: "d1" },
          { slug: "writer", hash: "h1" },
        ],
      }),
      edit({
        descendants: [
          { slug: "deep", hash: "d2" },
          { slug: "writer", hash: "h2" },
        ],
      }),
    );

    expect(changes.entities.map(({ name, status }) => [name, status])).toEqual([
      ["deep", "changed"],
      ["writer", "changed"],
    ]);
    expect(changes.entities[0].fields[0]).toMatchObject({
      kind: "note",
      text: expect.stringContaining("reached through another sub-agent"),
    });
    expect(changes.entities[1].fields[0]).toMatchObject({
      kind: "note",
      text: expect.stringContaining("Its own configuration changed"),
    });
    expect(changes.summary).toBe("2 sub-agents edited");
  });

  it("does not report a sub-agent that only appeared, beyond its addition", () => {
    const changes = diffVersions(
      edit({ subAgents: [], descendants: [] }),
      base,
    );
    expect(changes.entities).toEqual([
      expect.objectContaining({ name: "writer", status: "added" }),
    ]);
  });

  it("reports a memory added or edited, and reads versions saved before memory existed", () => {
    const store = {
      name: "Lessons",
      scope: "agent" as const,
      purpose: "What you learned.",
      charLimit: 8000,
      requireApproval: false,
    };
    const { memoryStores: _, ...older } = base;

    expect(diffVersions(older, edit({ memoryStores: [store] })).summary).toBe(
      "+1 memory",
    );
    expect(
      diffVersions(
        edit({ memoryStores: [store] }),
        edit({ memoryStores: [{ ...store, charLimit: 12000 }] }),
      ).entities,
    ).toEqual([
      {
        kind: "memory",
        name: "Lessons",
        status: "changed",
        fields: [
          {
            label: "Character limit",
            kind: "value",
            from: "8000",
            to: "12000",
          },
        ],
      },
    ]);
  });

  it("says so when nothing visible changed", () => {
    expect(diffVersions(base, base).summary).toBe("no visible change");
  });
});

describe("diffVersions — knowledge", () => {
  it("reports a collection attached or switched to always read, and reads versions saved before knowledge existed", () => {
    const collection = {
      name: "Policies",
      description: "Company policies.",
      mode: "search" as const,
    };
    const { knowledge: _, ...older } = base;

    expect(
      diffVersions(older, { ...base, knowledge: [collection] }).summary,
    ).toBe("+1 collection");
    expect(
      diffVersions(
        { ...base, knowledge: [collection] },
        { ...base, knowledge: [{ ...collection, mode: "always" }] },
      ).entities,
    ).toEqual([
      {
        kind: "knowledge",
        name: "Policies",
        status: "changed",
        fields: [
          { label: "Mode", kind: "value", from: "Search", to: "Always read" },
        ],
      },
    ]);
  });
});

describe("readSnapshot — tolerating snapshots of another shape", () => {
  it("fills what is missing with empty values", () => {
    expect(readSnapshot({ model: "m", mcpServers: [{ name: "x" }] })).toEqual({
      model: "m",
      systemPrompt: "",
      maxSteps: 0,
      skills: [],
      httpTools: [],
      mcpServers: [{ name: "x", toolNames: [], approvalToolNames: [] }],
      subAgents: [],
      memoryStores: [],
      knowledge: [],
      descendants: [],
    });
  });

  it("keeps the corrected descriptions of a snapshot that has them", () => {
    const toolDescriptions = { search: "Finds an order." };
    expect(
      readSnapshot({ mcpServers: [{ name: "x", toolDescriptions }] })
        .mcpServers[0].toolDescriptions,
    ).toEqual(toolDescriptions);
  });

  it("diffs a malformed snapshot without throwing", () => {
    expect(() => diffVersions(null, base)).not.toThrow();
  });
});
