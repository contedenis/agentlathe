import { type RunAttachmentRef, sha256Hex } from "@agentlathe/db";
import {
  blobUrl,
  deliveryFor,
  MAX_ATTACHMENT_BYTES,
  parseDataUrl,
  sniffAttachment,
} from "@/lib/attachment-policy";
import { cleanFilename, deliver, TOO_LARGE } from "@/lib/attachments";

type OpenAIMessage = { role: string; content?: unknown } & Record<
  string,
  unknown
>;
type Part = Record<string, unknown>;

export type PreparedV1Messages =
  | {
      ok: true;
      model: OpenAIMessage[];
      transcript: OpenAIMessage[];
      attachments: RunAttachmentRef[];
    }
  | { ok: false; error: string };

class AttachmentError extends Error {}

function hasMedia(message: OpenAIMessage): boolean {
  return (
    message.role === "user" &&
    Array.isArray(message.content) &&
    message.content.some(
      (part) =>
        typeof part === "object" &&
        part !== null &&
        ((part as Part).type === "image_url" || (part as Part).type === "file"),
    )
  );
}

function decode(data: string, filename: string, declared?: string) {
  const parsed = data.startsWith("data:")
    ? parseDataUrl(data)
    : /^[A-Za-z0-9+/\s]*={0,2}$/.test(data)
      ? {
          mediaType: declared ?? "",
          bytes: new Uint8Array(Buffer.from(data, "base64")),
        }
      : null;
  if (!parsed)
    throw new AttachmentError(`${filename}: send the file as base64.`);
  if (parsed.bytes.byteLength === 0)
    throw new AttachmentError(`${filename}: the file is empty.`);
  if (parsed.bytes.byteLength > MAX_ATTACHMENT_BYTES)
    throw new AttachmentError(`${filename}: ${TOO_LARGE}`);
  const detected = sniffAttachment(filename, parsed.bytes, parsed.mediaType);
  if ("error" in detected)
    throw new AttachmentError(`${filename}: ${detected.error}`);
  return { ...detected, bytes: parsed.bytes };
}

export async function prepareV1Attachments(
  messages: OpenAIMessage[],
  modalities: string[] | null,
): Promise<PreparedV1Messages> {
  if (!messages.some(hasMedia))
    return { ok: true, model: messages, transcript: messages, attachments: [] };

  const attachments = new Map<string, RunAttachmentRef>();
  const refuseImage = () => {
    if (deliveryFor("image", modalities) === "unsupported")
      throw new AttachmentError("This model does not accept images.");
  };

  async function preparePart(part: unknown): Promise<[unknown, unknown]> {
    if (typeof part !== "object" || part === null) return [part, part];
    const item = part as Part;

    if (item.type === "image_url") {
      const url = (item.image_url as Part | undefined)?.url;
      if (typeof url !== "string")
        throw new AttachmentError("image_url needs a url.");
      refuseImage();
      if (url.startsWith("https://")) return [item, item];
      if (!url.startsWith("data:"))
        throw new AttachmentError(
          "image_url must be an https URL or a base64 data URL.",
        );
      const file = decode(url, "image");
      if (file.kind !== "image")
        throw new AttachmentError("image_url must point at an image.");
      const sha256 = sha256Hex(file.bytes);
      attachments.set(sha256, {
        sha256,
        mediaType: file.mediaType,
        bytes: file.bytes,
      });
      return [
        item,
        {
          ...item,
          image_url: { ...(item.image_url as Part), url: blobUrl(sha256) },
        },
      ];
    }

    if (item.type === "file") {
      const spec = (item.file ?? {}) as Part;
      if (
        typeof spec.file_id === "string" &&
        typeof spec.file_data !== "string"
      )
        throw new AttachmentError(
          "file_id is not supported: send the file in file_data.",
        );
      if (typeof spec.file_data !== "string")
        throw new AttachmentError("file needs file_data.");
      const filename = cleanFilename(
        typeof spec.filename === "string" ? spec.filename : "file",
      );
      const file = decode(spec.file_data, filename);
      if (file.kind === "image") refuseImage();
      const sha256 = sha256Hex(file.bytes);
      attachments.set(sha256, {
        sha256,
        mediaType: file.mediaType,
        bytes: file.bytes,
      });
      const transcriptPart = {
        ...item,
        file: { filename, file_data: blobUrl(sha256) },
      };
      const delivered = await deliver(
        { filename, mediaType: file.mediaType, bytes: file.bytes },
        modalities,
      );
      if (delivered.type === "text")
        return [{ type: "text", text: delivered.text }, transcriptPart];
      const dataUrl = `data:${delivered.mediaType};base64,${Buffer.from(delivered.bytes).toString("base64")}`;
      return [
        delivered.mediaType.startsWith("image/")
          ? { type: "image_url", image_url: { url: dataUrl } }
          : { type: "file", file: { filename, file_data: dataUrl } },
        transcriptPart,
      ];
    }

    return [part, part];
  }

  try {
    const prepared = await Promise.all(
      messages.map(async (message) => {
        if (!hasMedia(message)) return [message, message] as const;
        const parts = await Promise.all(
          (message.content as unknown[]).map(preparePart),
        );
        return [
          { ...message, content: parts.map(([model]) => model) },
          { ...message, content: parts.map(([, transcript]) => transcript) },
        ] as const;
      }),
    );
    return {
      ok: true,
      model: prepared.map(([model]) => model),
      transcript: prepared.map(([, transcript]) => transcript),
      attachments: [...attachments.values()],
    };
  } catch (err) {
    if (err instanceof AttachmentError)
      return { ok: false, error: err.message };
    throw err;
  }
}
