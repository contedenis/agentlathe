import { UNFINISHED_TOOL } from "@agentlathe/runner/chat-ui";
import { describe, expect, it } from "vitest";
import { recordedKeys, recordedTurn } from "./run-replay";

const user = (text: string) => ({
  id: text,
  role: "user",
  parts: [{ type: "text", text }],
});

describe("recordedTurn", () => {
  it("splits a dashboard run at its last user message and turns earlier calls into history", () => {
    const earlier = {
      type: "tool-gone",
      toolCallId: "c0",
      state: "output-available",
      input: {},
      output: "old",
    };
    const turn = recordedTurn(
      [
        user("first"),
        {
          id: "a1",
          role: "assistant",
          parts: [
            earlier,
            {
              type: "tool-gone",
              toolCallId: "c1",
              state: "approval-requested",
            },
          ],
        },
        {
          id: "a2",
          role: "assistant",
          parts: [
            { type: "tool-gone", toolCallId: "c2", state: "input-available" },
          ],
        },
        user("last"),
      ],
      [
        {
          id: "a3",
          role: "assistant",
          parts: [
            {
              type: "tool-order",
              toolCallId: "c3",
              state: "output-error",
              input: { id: 1 },
              errorText: "HTTP 500",
            },
            {
              type: "tool-close",
              toolCallId: "c4",
              state: "approval-requested",
              input: {},
              approval: { id: "p1" },
            },
            { type: "text", text: "Sorry." },
          ],
        },
      ],
    );

    expect(turn?.conversation).toEqual([
      user("first"),
      {
        id: "a1",
        role: "assistant",
        parts: [{ ...earlier, type: "dynamic-tool", toolName: "gone" }],
      },
      user("last"),
    ]);
    expect(turn?.answer.map((message) => message.id)).toEqual(["a3"]);
    expect(turn?.recorded).toEqual([
      {
        toolName: "order",
        input: { id: 1 },
        result: { type: "error", message: "HTTP 500" },
      },
    ]);
  });

  it("reads the results of a /v1 run, unwrapped", () => {
    const call = (toolCallId: string, toolName: string) => ({
      type: "tool-call",
      toolCallId,
      toolName,
      input: { q: toolCallId },
    });
    const result = (toolCallId: string, output: unknown) => ({
      type: "tool-result",
      toolCallId,
      output,
    });
    const turn = recordedTurn(
      [
        { role: "system", content: "Be kind." },
        { role: "user", content: "hi" },
      ],
      [
        {
          role: "assistant",
          content: [call("c1", "order"), call("c2", "close")],
        },
        {
          role: "tool",
          content: [
            result("c1", { type: "json", value: { state: "sent" } }),
            result("c2", { type: "execution-denied", reason: "no" }),
          ],
        },
        { role: "assistant", content: [{ type: "text", text: "Sent." }] },
      ],
    );

    expect(turn?.conversation.map((message) => message.role)).toEqual([
      "system",
      "user",
    ]);
    expect(turn?.recorded.map((item) => item.result)).toEqual([
      { type: "output", output: { state: "sent" } },
      { type: "denied", reason: "no" },
    ]);
  });

  it("does not repeat an error of a call that never ran or was cut with its run", () => {
    const failed = (toolCallId: string, value: string) => [
      {
        role: "assistant",
        content: [
          {
            type: "tool-call",
            toolCallId,
            toolName: "order",
            input: { id: 1 },
          },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId,
            output: { type: "error-text", value },
          },
        ],
      },
    ];
    const turn = recordedTurn(
      [{ role: "user", content: "hi" }],
      [
        ...failed(
          "c1",
          "AI_NoSuchToolError: Model tried to call unavailable tool 'order'. No tools are available.",
        ),
        ...failed("c2", "Invalid input for tool order: id is required"),
        ...failed("c3", "Error: HTTP 500"),
        ...failed("c4", `Error: ${UNFINISHED_TOOL}`),
      ],
    );

    expect(turn?.recorded.map((item) => item.result)).toEqual([
      { type: "error", message: "Error: HTTP 500" },
    ]);
  });

  it("has nothing to repeat without a user message", () => {
    expect(recordedTurn([{ role: "system", content: "x" }], [])).toBeNull();
    expect(recordedTurn(null, null)).toBeNull();
  });
});

describe("recordedKeys", () => {
  it("leaves out what always runs live", () => {
    const result = { type: "output", output: 1 } as const;
    const keys = recordedKeys(
      ["load_skill", "search_knowledge", "skill_total", "order"].map(
        (toolName) => ({ toolName, input: { b: 1, a: 2 }, result }),
      ),
    );
    expect(keys).toEqual(['order {"a":2,"b":1}']);
  });
});
