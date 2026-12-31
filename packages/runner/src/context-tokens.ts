import { asSchema, type ModelMessage, type StepResult, type ToolSet } from "ai";
import { getDocumentProxy } from "unpdf";
import { estimateTokens } from "./helpers";

const IMAGE_TOKENS = 3_000;
const PDF_PAGE_TOKENS = 4_000;

function fileBytes(data: unknown): Uint8Array {
  if (data instanceof Uint8Array) return new Uint8Array(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data.slice(0));
  if (data instanceof URL) return fileBytes(data.href);
  if (typeof data === "string")
    return new Uint8Array(
      Buffer.from(data.replace(/^data:[^,]*,/, ""), "base64"),
    );
  if (typeof data === "object" && data !== null) {
    if ("data" in data) return fileBytes(data.data);
    if ("url" in data) return fileBytes(data.url);
  }
  return new Uint8Array();
}

async function pdfPages(data: unknown): Promise<number> {
  try {
    const pdf = await getDocumentProxy(fileBytes(data));
    try {
      return pdf.numPages;
    } finally {
      await pdf.loadingTask.destroy();
    }
  } catch {
    return 1;
  }
}

async function estimateMessageTokens(
  messages: ModelMessage[],
): Promise<number> {
  const attached: Promise<number>[] = [];
  const written = messages.map((message) => {
    if (message.role !== "user" || typeof message.content === "string")
      return message;
    const content = message.content.filter((part) => {
      if (part.type === "text") return true;
      attached.push(
        part.type === "image" || part.mediaType.startsWith("image")
          ? Promise.resolve(IMAGE_TOKENS)
          : pdfPages(part.data).then((pages) => pages * PDF_PAGE_TOKENS),
      );
      return false;
    });
    return { ...message, content };
  });
  return (await Promise.all(attached)).reduce(
    (total, tokens) => total + tokens,
    estimateTokens(written),
  );
}

async function estimateToolTokens(tools: ToolSet): Promise<number> {
  const definitions = await Promise.all(
    Object.entries(tools).map(async ([name, { description, inputSchema }]) => ({
      name,
      description,
      parameters: await asSchema(inputSchema).jsonSchema,
    })),
  );
  return estimateTokens(definitions);
}

export async function contextTokens(
  request: { instructions: unknown; messages: ModelMessage[]; tools: ToolSet },
  previousStep?: StepResult<ToolSet>,
): Promise<number> {
  const reported = previousStep?.usage.inputTokens;
  if (previousStep && reported)
    return (
      reported + (await estimateMessageTokens(previousStep.response.messages))
    );
  const [messages, tools] = await Promise.all([
    estimateMessageTokens(request.messages),
    estimateToolTokens(request.tools),
  ]);
  return estimateTokens(request.instructions ?? "") + messages + tools;
}
