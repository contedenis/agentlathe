import { MAX_DOCUMENT_BYTES } from "@agentlathe/db/constants";

export const MAX_ATTACHMENT_BYTES = MAX_DOCUMENT_BYTES;
export const MAX_V1_REQUEST_BYTES = 50 * 1024 * 1024;
export const MAX_ATTACHMENT_TEXT_CHARS = 200_000;
export const MAX_ATTACHMENTS_PER_MESSAGE = 10;

export type AttachmentKind = "image" | "pdf" | "text";

const IMAGE_SIGNATURES: {
  mediaType: string;
  test: (b: Uint8Array) => boolean;
}[] = [
  {
    mediaType: "image/png",
    test: (b) =>
      b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  },
  {
    mediaType: "image/jpeg",
    test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  {
    mediaType: "image/gif",
    test: (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46,
  },
  {
    mediaType: "image/webp",
    test: (b) =>
      b[0] === 0x52 &&
      b[1] === 0x49 &&
      b[2] === 0x46 &&
      b[3] === 0x46 &&
      b[8] === 0x57 &&
      b[9] === 0x45 &&
      b[10] === 0x42 &&
      b[11] === 0x50,
  },
];

function isUtf8Text(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

export function sniffAttachment(
  filename: string,
  bytes: Uint8Array,
  declaredType?: string,
): { mediaType: string; kind: AttachmentKind } | { error: string } {
  const image = IMAGE_SIGNATURES.find((signature) => signature.test(bytes));
  if (image) return { mediaType: image.mediaType, kind: "image" };
  if (new TextDecoder("latin1").decode(bytes.subarray(0, 5)) === "%PDF-")
    return { mediaType: "application/pdf", kind: "pdf" };
  const extension = filename.toLowerCase().split(".").pop();
  const markdown = extension === "md" || declaredType === "text/markdown";
  const plain = extension === "txt" || declaredType === "text/plain";
  if ((markdown || plain) && isUtf8Text(bytes))
    return {
      mediaType: markdown ? "text/markdown" : "text/plain",
      kind: "text",
    };
  return {
    error:
      "Attach an image (PNG, JPEG, GIF, WebP), a PDF, or a text file (.txt, .md).",
  };
}

export function kindOf(mediaType: string): AttachmentKind {
  if (mediaType.startsWith("image/")) return "image";
  if (mediaType === "application/pdf") return "pdf";
  return "text";
}

export type Delivery = "image" | "file" | "text" | "unsupported";

export function deliveryFor(
  kind: AttachmentKind,
  modalities: string[] | null,
): Delivery {
  if (kind === "image")
    return modalities === null || modalities.includes("image")
      ? "image"
      : "unsupported";
  if (kind === "pdf") return modalities?.includes("file") ? "file" : "text";
  return "text";
}

export function attachmentUrl(chatId: string, attachmentId: string): string {
  return `/api/chats/${chatId}/attachments/${attachmentId}`;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export function attachmentIdFrom(chatId: string, url: string): string | null {
  const match = new RegExp(
    `^/api/chats/${chatId}/attachments/(${UUID})$`,
    "i",
  ).exec(url);
  return match ? match[1].toLowerCase() : null;
}

export function blobUrl(sha256: string): string {
  return `/api/attachments/${sha256}`;
}

export function blobShaFrom(url: string): string | null {
  const match = /^\/api\/attachments\/([0-9a-f]{64})$/.exec(url);
  return match ? match[1] : null;
}

export function parseDataUrl(
  url: string,
): { mediaType: string; bytes: Uint8Array } | null {
  const match = /^data:([^;,]*)(?:;[^;,]*)*;base64,([\s\S]*)$/.exec(url);
  if (!match) return null;
  const base64 = match[2].replace(/\s/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) return null;
  return {
    mediaType: match[1].toLowerCase(),
    bytes: new Uint8Array(Buffer.from(base64, "base64")),
  };
}

export function attachedText(filename: string, text: string): string {
  const cut = text.length > MAX_ATTACHMENT_TEXT_CHARS;
  return `Attached file "${filename}":\n\n${cut ? text.slice(0, MAX_ATTACHMENT_TEXT_CHARS) : text}${cut ? "\n\n[The file was cut here: it is longer than the agent can be sent.]" : ""}`;
}
