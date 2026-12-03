import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AttachmentView } from "./chat-attachments";

describe("AttachmentView", () => {
  it("loads an image only from this server", () => {
    render(
      <AttachmentView
        url="/api/chats/c1/attachments/a1"
        filename="dot.png"
        mediaType="image/png"
      />,
    );
    expect(screen.getByRole("img", { name: "dot.png" })).toHaveAttribute(
      "src",
      "/api/chats/c1/attachments/a1",
    );
  });

  it.each(["//evil.example/pixel.png", "/\\evil.example/pixel.png"])(
    "shows %s as a link instead of loading it",
    (url) => {
      render(
        <AttachmentView url={url} filename="pixel.png" mediaType="image/png" />,
      );
      expect(screen.queryByRole("img")).toBeNull();
      expect(screen.getByRole("link")).toHaveAttribute("href", url);
    },
  );
});
