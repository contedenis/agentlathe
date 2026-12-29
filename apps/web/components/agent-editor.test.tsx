import type { AgentBuild } from "@agentlathe/db/constants";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentTabs } from "@/components/agent-tabs";
import type { AgentDraft, DraftState } from "@/lib/agent-drafts";
import { EMPTY_MEMORY_CONFIG } from "@/lib/memory-settings";
import type { DraftTests } from "@/lib/test-outcomes";
import { AgentEditor } from "./agent-editor";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/builder-panel", async (original) => ({
  ...(await original<typeof import("./builder-panel")>()),
  BuilderPanel: ({ onLoadAgent }: BuilderPanelProps) => (
    <button
      type="button"
      onClick={() =>
        onLoadAgent(
          { systemPrompt: "Proposed.", description: "Proposed purpose." },
          [],
        )
      }
    >
      Load the proposal
    </button>
  ),
}));

type BuilderPanelProps = ComponentProps<
  typeof import("./builder-panel").BuilderPanel
>;

const published: AgentBuild = {
  model: "test/model",
  systemPrompt: "Old.",
  maxSteps: 20,
  skillIds: [],
  toolIds: [],
  subAgentIds: [],
  mcpTools: [{ serverId: "m1", toolName: "send", needsApproval: true }],
  knowledge: [],
};

const draftOf = (
  change: Partial<AgentBuild>,
  extra: Partial<AgentDraft> = {},
): AgentDraft => ({
  config: { ...published, ...change },
  base: published,
  revision: 3,
  savedBy: "Ana",
  savedAt: new Date().toISOString(),
  ...extra,
});

function answer(text: string): Response {
  const chunks = [
    { type: "start", messageId: crypto.randomUUID() },
    { type: "start-step" },
    { type: "text-start", id: "t1" },
    { type: "text-delta", id: "t1", delta: text },
    { type: "text-end", id: "t1" },
    { type: "finish-step" },
    { type: "finish", finishReason: "stop" },
  ];
  return new Response(
    `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("")}data: [DONE]\n\n`,
    { headers: { "content-type": "text/event-stream" } },
  );
}

function renderEditor(
  state: DraftState,
  responses: Response[] = [],
  tests: DraftTests = { cases: [], run: null },
) {
  const fetchMock = vi.fn();
  for (const response of responses) fetchMock.mockResolvedValueOnce(response);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <AgentTabs>
      <AgentEditor
        initial={{
          ...state.published,
          id: "agent-1",
          name: "Support",
          slug: "support",
          description: null,
          recordTraffic: false,
          autoEvaluate: true,
          showReasoning: false,
          memory: EMPTY_MEMORY_CONFIG,
          chat: { access: "none", groupIds: [] },
        }}
        state={state}
        tests={tests}
        names={{ s1: "Tone" }}
        catalogs={{
          skills: [{ id: "s1", name: "Tone" }],
          tools: [],
          mcpServers: [],
          subAgentCandidates: [],
        }}
        collections={[]}
        models={[]}
        contextFallback={128_000}
        groups={[]}
        acceptsImages
        showMemoryKey={false}
        builderConfigured={false}
        builderOpen={false}
      />
    </AgentTabs>,
  );
  return fetchMock;
}

const callOf = (fetchMock: ReturnType<typeof vi.fn>, index: number) => {
  const [url, init] = fetchMock.mock.calls[index] as [string, RequestInit];
  return {
    url,
    method: init?.method,
    body: init?.body ? JSON.parse(init.body as string) : undefined,
  };
};

const saved = (revision: number) =>
  Response.json({
    revision,
    savedBy: "Me",
    savedAt: new Date().toISOString(),
  });

async function send(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByRole("textbox", { name: "Message" }), "hi");
  await user.click(screen.getByRole("button", { name: "Send" }));
}

afterEach(() => {
  refresh.mockClear();
  vi.unstubAllGlobals();
});

describe("AgentEditor", () => {
  it("saves the edited draft before a turn runs with it", async () => {
    const user = userEvent.setup();
    const fetchMock = renderEditor({ published, draft: null }, [
      saved(1),
      answer("From the draft."),
    ]);
    expect(screen.getByText("No draft.")).toBeInTheDocument();

    const prompt = screen.getByLabelText("System prompt");
    await user.clear(prompt);
    await user.type(prompt, "New.");
    await user.click(screen.getByRole("tab", { name: "Tools" }));
    await user.click(screen.getByRole("checkbox", { name: "Tone" }));
    expect(
      screen.getByRole("tab", { name: "Tools changed" }),
    ).toBeInTheDocument();
    await send(user);

    expect(await screen.findByText("From the draft.")).toBeInTheDocument();
    expect(callOf(fetchMock, 0)).toEqual({
      url: "/api/agents/agent-1/draft",
      method: "PUT",
      body: {
        config: { ...published, systemPrompt: "New.", skillIds: ["s1"] },
        base: published,
        revision: null,
      },
    });
    expect(callOf(fetchMock, 1).body).toMatchObject({ draftRevision: 1 });
    expect(screen.getByText("Draft · 2 changes")).toBeInTheDocument();
  });

  it("runs the published agent, and creates no draft, while nothing changed", async () => {
    const user = userEvent.setup();
    const fetchMock = renderEditor({ published, draft: null }, [
      answer("Published."),
    ]);

    await send(user);

    expect(await screen.findByText("Published.")).toBeInTheDocument();
    expect(callOf(fetchMock, 0).url).toBe("/api/agents/agent-1/chat");
    expect(callOf(fetchMock, 0).body).not.toHaveProperty("draftRevision");
  });

  it("can test the published agent while a draft is open", async () => {
    const user = userEvent.setup();
    const fetchMock = renderEditor(
      { published, draft: draftOf({ systemPrompt: "New." }) },
      [answer("Published.")],
    );

    await user.click(screen.getByRole("tab", { name: "Published" }));
    await send(user);

    expect(await screen.findByText("Published.")).toBeInTheDocument();
    expect(callOf(fetchMock, 0).body).not.toHaveProperty("draftRevision");
    expect(screen.getByLabelText("System prompt")).toHaveValue("New.");
  });

  it("warns that the test cases have not run with the draft, and still publishes", async () => {
    const user = userEvent.setup();
    renderEditor({ published, draft: draftOf({ maxSteps: 9 }) }, [], {
      cases: [{ kind: "good", published: null, draft: null }],
      run: null,
    });
    await user.click(
      screen.getByRole("button", { name: "Review and publish" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Publish 1 change to Support?",
    });
    expect(
      within(dialog).getByText(
        "The test cases have not run with these changes.",
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Publish" }),
    ).toBeEnabled();
  });

  it("names a removed approval before it publishes", async () => {
    const user = userEvent.setup();
    const next = {
      ...published,
      mcpTools: [{ serverId: "m1", toolName: "send", needsApproval: false }],
    };
    const fetchMock = renderEditor(
      { published, draft: draftOf({ mcpTools: next.mcpTools }) },
      [Response.json(next)],
    );

    await user.click(
      screen.getByRole("button", { name: "Review and publish" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Publish 1 change to Support?",
    });
    expect(
      within(dialog).getByText(
        "Approval removed from send: it will run without asking.",
      ),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Publish" }));

    expect(await screen.findByText("No draft.")).toBeInTheDocument();
    expect(callOf(fetchMock, 0)).toEqual({
      url: "/api/agents/agent-1/draft/publish",
      method: "POST",
      body: { revision: 3 },
    });
  });

  it("runs nothing with a draft someone else replaced, and can take theirs", async () => {
    const user = userEvent.setup();
    const fetchMock = renderEditor(
      { published, draft: draftOf({ systemPrompt: "Mine." }) },
      [
        Response.json({ error: "Someone else saved it." }, { status: 409 }),
        Response.json({
          published,
          draft: draftOf({ systemPrompt: "Theirs." }, { revision: 4 }),
        }),
      ],
    );

    await send(user);

    expect(
      await screen.findByText(/Ana saved a newer draft/),
    ).toBeInTheDocument();
    expect(callOf(fetchMock, 0).body).toMatchObject({ draftRevision: 3 });
    expect(
      screen.getByText("The draft cannot run until you take the newer one."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Review and publish" }),
    ).toBeDisabled();
    expect(screen.getByLabelText("System prompt")).toHaveValue("Mine.");

    await user.click(
      screen.getByRole("button", { name: "Replace mine with theirs" }),
    );
    expect(screen.getByLabelText("System prompt")).toHaveValue("Theirs.");
    expect(
      screen.getByRole("button", { name: "Review and publish" }),
    ).toBeEnabled();
  });

  it("keeps unsaved edits when someone else published the draft", async () => {
    const user = userEvent.setup();
    const theirs = { ...published, maxSteps: 30 };
    renderEditor({ published, draft: draftOf({ maxSteps: 30 }) }, [
      Response.json({ error: "Gone." }, { status: 409 }),
      Response.json({ published: theirs, draft: null }),
    ]);

    await user.type(screen.getByLabelText("System prompt"), " More.");
    await user.click(screen.getByRole("button", { name: "Save draft" }));

    expect(
      await screen.findByText(/1 change so far\. People still get/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("System prompt")).toHaveValue("Old. More.");
  });

  it("refreshes the page's data after a save, and asks before a link drops an edit", async () => {
    const user = userEvent.setup();
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    renderEditor({ published, draft: null }, [saved(1)]);
    const link = document.createElement("a");
    link.href = "/runs";
    document.body.append(link);
    const followed = vi.fn((event: Event) => event.preventDefault());
    link.addEventListener("click", followed);

    await user.type(screen.getByLabelText("System prompt"), " More.");
    await user.click(link);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(followed).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByText(/saved by Me/)).toBeInTheDocument();
    expect(refresh).toHaveBeenCalledTimes(1);
    await user.click(link);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(followed).toHaveBeenCalledTimes(1);
    link.remove();
  });

  it("keeps what is typed while a message waits for the draft to be saved", async () => {
    const user = userEvent.setup();
    let finishSaving: (response: Response) => void = () => {};
    const fetchMock = renderEditor({ published, draft: null });
    fetchMock
      .mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          finishSaving = resolve;
        }),
      )
      .mockResolvedValueOnce(answer("Hello."));

    await user.type(screen.getByLabelText("System prompt"), " More.");
    await send(user);
    const box = screen.getByRole("textbox", { name: "Message" });
    await user.type(box, "next");
    finishSaving(saved(1));

    expect(await screen.findByText("Hello.")).toBeInTheDocument();
    expect(box).toHaveValue("next");
  });

  it("keeps saying what moved in the published agent after opening History", async () => {
    const user = userEvent.setup();
    const now = { ...published, maxSteps: 30 };
    const state = { published: now, draft: draftOf({ systemPrompt: "New." }) };
    renderEditor(state, [
      Response.json(state),
      Response.json({ names: {}, publications: [] }),
    ]);
    expect(screen.getByText(/Max steps 20 → 30/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "History" }));
    expect(await screen.findByText(/Nothing here yet/)).toBeInTheDocument();

    expect(screen.getByText(/Max steps 20 → 30/)).toBeInTheDocument();
  });

  it("goes back to a published version through the draft", async () => {
    const user = userEvent.setup();
    const theirs = { ...published, systemPrompt: "Theirs." };
    const old = {
      ...published,
      maxSteps: 10,
      mcpTools: [],
      skillIds: ["s2"],
    };
    const publication = {
      publishedBy: "Ana",
      publishedAt: "2026-12-03T10:00:00.000Z",
      leftOut: [],
    };
    const fetchMock = renderEditor({ published, draft: null }, [
      Response.json({ published: theirs, draft: null }),
      Response.json({
        names: { s2: "Refunds" },
        publications: [
          {
            ...publication,
            id: "p2",
            changes: ["systemPrompt"],
            build: theirs,
            isPublished: true,
          },
          {
            ...publication,
            id: "p1",
            changes: null,
            build: old,
            isPublished: false,
            leftOut: ["Close ticket"],
          },
        ],
      }),
      saved(1),
    ]);

    await user.click(screen.getByRole("button", { name: "History" }));
    const list = await screen.findByRole("dialog", {
      name: "Published versions",
    });
    expect(await within(list).findByText("Published now")).toBeInTheDocument();
    expect(within(list).getByText("In the editor")).toBeInTheDocument();
    await user.click(
      within(list).getByRole("button", { name: "Compare and load" }),
    );

    const compare = await screen.findByRole("dialog", { name: /^Load the/ });
    expect(within(compare).getByText("Refunds")).toBeInTheDocument();
    expect(
      within(compare).getByText(/Left out because .*: Close ticket\./),
    ).toBeInTheDocument();
    await user.click(
      within(compare).getByRole("button", { name: "Load into the draft" }),
    );

    expect(await screen.findByLabelText("System prompt")).toHaveValue("Old.");
    expect(screen.getByText("Draft · unsaved changes")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(callOf(fetchMock, 2).body).toMatchObject({
      config: { systemPrompt: "Old.", maxSteps: 10 },
      base: { systemPrompt: "Theirs.", maxSteps: 20 },
    });
  });

  it("puts a proposal in the draft and what the draft does not cover in Settings", async () => {
    const user = userEvent.setup();
    const fetchMock = renderEditor({ published, draft: null });

    await user.click(screen.getByRole("button", { name: "Load the proposal" }));

    expect(screen.getByLabelText("System prompt")).toHaveValue("Proposed.");
    expect(screen.getByText("Draft · unsaved changes")).toBeInTheDocument();
    expect(screen.getByLabelText("Description")).toHaveValue(
      "Proposed purpose.",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks which one to publish when the same field changed in both", async () => {
    const user = userEvent.setup();
    renderEditor({
      published: { ...published, systemPrompt: "Fixed meanwhile." },
      draft: draftOf({ systemPrompt: "Draft." }),
    });

    expect(
      screen.getByText("System prompt changed in both."),
    ).toBeInTheDocument();
    const review = async () => {
      await user.click(
        screen.getByRole("button", { name: "Review and publish" }),
      );
      return within(await screen.findByRole("dialog"));
    };
    const blocked = await review();
    expect(blocked.getByText(/Fixed meanwhile\./)).toBeInTheDocument();
    expect(blocked.getByRole("button", { name: "Publish" })).toBeDisabled();
    await user.click(blocked.getByRole("button", { name: "Cancel" }));

    await user.click(screen.getByRole("button", { name: "Use the draft's" }));
    expect(
      (await review()).getByRole("button", { name: "Publish" }),
    ).toBeEnabled();
    await user.keyboard("{Escape}");
    expect(screen.getByLabelText("System prompt")).toHaveValue("Draft.");
  });
});
