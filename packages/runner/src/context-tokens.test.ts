import { type ModelMessage, type StepResult, type ToolSet, tool } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { contextTokens } from "./context-tokens";
import { estimateTokens } from "./helpers";

function pdf(pages: number): Buffer {
  const kids = Array.from({ length: pages }, (_, i) => `${i + 3} 0 R`);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages} >>`,
    ...kids.map(
      () => "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>",
    ),
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const offset = body.length;
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

const count = (messages: ModelMessage[], tools: ToolSet = {}) =>
  contextTokens({ instructions: "", messages, tools });

const attach = (part: object) =>
  count([{ role: "user", content: [part] }] as ModelMessage[]);

describe("contextTokens on the first step", () => {
  const bigImage = "A".repeat(4_000_000);

  it.each([
    [
      "a data URL",
      { type: "image", image: `data:image/png;base64,${bigImage}` },
    ],
    ["a link", { type: "image", image: "https://example.com/a.png" }],
    [
      "the shape the chat sends",
      {
        type: "file",
        mediaType: "image/png",
        data: {
          type: "url",
          url: new URL(`data:image/png;base64,${bigImage}`),
        },
      },
    ],
  ])("counts an image the same whatever its size: %s", async (_name, part) => {
    const tokens = await attach(part);
    expect(tokens).toBeGreaterThanOrEqual(3_000);
    expect(tokens).toBeLessThan(3_050);
  });

  const url = `data:application/pdf;base64,${pdf(12).toString("base64")}`;
  it.each([
    ["a data URL", url],
    ["bytes", new Uint8Array(pdf(12))],
    ["the shape the chat sends", { type: "url", url: new URL(url) }],
  ])("counts a PDF by its pages: %s", async (_name, data) => {
    const tokens = await attach({
      type: "file",
      mediaType: "application/pdf",
      data,
    });
    expect(tokens).toBeGreaterThanOrEqual(48_000);
    expect(tokens).toBeLessThan(48_050);
  });

  it("counts a PDF it cannot open as one page", async () => {
    const tokens = await attach({
      type: "file",
      mediaType: "application/pdf",
      data: Buffer.from("not a pdf").toString("base64"),
    });
    expect(tokens).toBeGreaterThanOrEqual(4_000);
    expect(tokens).toBeLessThan(4_050);
  });

  it("counts the definitions of the tools", async () => {
    const messages: ModelMessage[] = [{ role: "user", content: "hi" }];
    const lookup = tool({
      description: "x".repeat(400),
      inputSchema: z.object({ city: z.string().describe("y".repeat(400)) }),
    });

    expect(await count(messages, { lookup })).toBeGreaterThan(
      (await count(messages)) + 200,
    );
  });
});

describe("contextTokens after a step", () => {
  const added: ModelMessage[] = [
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "c",
          toolName: "t",
          output: { type: "text", value: "x".repeat(4_000) },
        },
      ],
    },
  ];
  const request = {
    instructions: "",
    messages: [{ role: "user", content: "x".repeat(40_000) }] as ModelMessage[],
    tools: {},
  };
  const step = (inputTokens: number | undefined) =>
    ({
      usage: { inputTokens },
      response: { messages: added },
    }) as unknown as StepResult<ToolSet>;

  it("takes what the provider reported and estimates only what was added since", async () => {
    expect(await contextTokens(request, step(500))).toBe(
      500 + estimateTokens(added),
    );
  });

  it("estimates everything when the provider reports nothing", async () => {
    expect(await contextTokens(request, step(undefined))).toBeGreaterThan(
      10_000,
    );
  });
});
