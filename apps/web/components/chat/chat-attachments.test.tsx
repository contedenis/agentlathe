import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AttachmentView, PendingAttachments } from "./chat-attachments";

describe("PendingAttachments", () => {
  it("tells, from an icon by the name, what the agent will not get of a file", async () => {
    const user = userEvent.setup();
    const file = { url: "/f", mediaType: "text/plain" };
    render(
      <PendingAttachments
        attachments={[
          { ...file, id: "1", filename: "short.txt" },
          { ...file, id: "2", filename: "long.txt", notice: "Too long." },
        ]}
        onRemove={() => {}}
      />,
    );
    const [short, long] = screen.getAllByRole("listitem");
    expect(within(short).queryByRole("button", { name: /About/ })).toBeNull();
    expect(screen.queryByText("Too long.")).toBeNull();

    await user.click(
      within(long).getByRole("button", { name: "About long.txt" }),
    );
    expect(await screen.findByText("Too long.")).toBeVisible();
  });
});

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
