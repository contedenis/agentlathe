import { describe, expect, it } from "vitest";
import {
  attachedText,
  attachmentIdFrom,
  attachmentUrl,
  blobShaFrom,
  blobUrl,
  deliveryFor,
  MAX_ATTACHMENT_TEXT_CHARS,
  parseDataUrl,
  sniffAttachment,
} from "./attachment-policy";

const bytes = (...values: number[]) => new Uint8Array(values);
const text = (value: string) => new TextEncoder().encode(value);

describe("sniffAttachment", () => {
  it("recognizes images by their bytes, whatever the name says", () => {
    expect(sniffAttachment("x.txt", bytes(0x89, 0x50, 0x4e, 0x47, 0))).toEqual({
      mediaType: "image/png",
      kind: "image",
    });
    expect(sniffAttachment("x", bytes(0xff, 0xd8, 0xff, 0xe0))).toEqual({
      mediaType: "image/jpeg",
      kind: "image",
    });
  });

  it("recognizes a PDF by its signature", () => {
    expect(sniffAttachment("report", text("%PDF-1.7 ..."))).toEqual({
      mediaType: "application/pdf",
      kind: "pdf",
    });
  });

  it("takes .txt and .md only when they are UTF-8 text", () => {
    expect(sniffAttachment("notes.md", text("# Notes"))).toEqual({
      mediaType: "text/markdown",
      kind: "text",
    });
    expect(sniffAttachment("notes.txt", bytes(0x61, 0, 0x62))).toHaveProperty(
      "error",
    );
  });

  it("refuses everything else, an SVG or a script included", () => {
    expect(sniffAttachment("logo.svg", text("<svg></svg>"))).toHaveProperty(
      "error",
    );
    expect(sniffAttachment("run.sh", text("echo hi"))).toHaveProperty("error");
  });
});

describe("deliveryFor", () => {
  it("sends images when the model reads them or says nothing about it", () => {
    expect(deliveryFor("image", ["text", "image"])).toBe("image");
    expect(deliveryFor("image", null)).toBe("image");
    expect(deliveryFor("image", ["text"])).toBe("unsupported");
  });

  it("sends a PDF whole only to a model that says it reads files", () => {
    expect(deliveryFor("pdf", ["text", "image", "file"])).toBe("file");
    expect(deliveryFor("pdf", ["text", "image"])).toBe("text");
    expect(deliveryFor("pdf", null)).toBe("text");
  });

  it("always sends text files as text", () => {
    expect(deliveryFor("text", ["text", "file"])).toBe("text");
  });
});

describe("attachment URLs", () => {
  const chat = "6f1c2c1e-0a4b-4c55-9a0e-1f2e3d4c5b6a";
  const id = "0b8c9d7e-6f5a-4b3c-8d2e-1a0f9e8d7c6b";

  it("reads back the id of an attachment of the same chat only", () => {
    expect(attachmentIdFrom(chat, attachmentUrl(chat, id))).toBe(id);
    expect(
      attachmentIdFrom(
        "11111111-1111-4111-8111-111111111111",
        attachmentUrl(chat, id),
      ),
    ).toBeNull();
    expect(attachmentIdFrom(chat, "http://169.254.169.254/latest")).toBeNull();
    expect(attachmentIdFrom(chat, `${attachmentUrl(chat, id)}?x=1`)).toBeNull();
  });
});

describe("attachedText", () => {
  it("names the file and cuts an overlong text, saying so", () => {
    expect(attachedText("a.txt", "hello")).toBe(
      'Attached file "a.txt":\n\nhello',
    );
    const long = attachedText(
      "b.txt",
      "x".repeat(MAX_ATTACHMENT_TEXT_CHARS + 5),
    );
    expect(long).toContain("[The file was cut here");
    expect(long.length).toBeLessThan(MAX_ATTACHMENT_TEXT_CHARS + 200);
  });
});

describe("blob links", () => {
  const sha = "a".repeat(64);

  it("reads back the hash of a stored file and nothing else", () => {
    expect(blobShaFrom(blobUrl(sha))).toBe(sha);
    expect(blobShaFrom(`${blobUrl(sha)}?x=1`)).toBeNull();
    expect(blobShaFrom("https://x.test/api/attachments/abc")).toBeNull();
    expect(blobShaFrom(`/api/attachments/${"A".repeat(64)}`)).toBeNull();
  });
});

describe("parseDataUrl", () => {
  it("decodes a base64 data URL with its media type", () => {
    const parsed = parseDataUrl("data:Image/PNG;base64,iVBORw0K");
    expect(parsed?.mediaType).toBe("image/png");
    expect(Array.from(parsed?.bytes ?? []).slice(0, 4)).toEqual([
      0x89, 0x50, 0x4e, 0x47,
    ]);
  });

  it("refuses a URL that is not base64 data", () => {
    expect(parseDataUrl("data:text/plain,hello")).toBeNull();
    expect(parseDataUrl("data:image/png;base64,***")).toBeNull();
    expect(parseDataUrl("https://x.test/a.png")).toBeNull();
  });
});

describe("sniffAttachment with a declared type", () => {
  it("takes nameless text when it is declared as text", () => {
    expect(sniffAttachment("file", text("hi"), "text/plain")).toEqual({
      mediaType: "text/plain",
      kind: "text",
    });
    expect(sniffAttachment("file", text("hi"))).toHaveProperty("error");
  });
});
