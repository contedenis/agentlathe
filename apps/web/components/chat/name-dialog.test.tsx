import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NameDialog } from "./name-dialog";

const button = (name: string) => screen.getByRole("button", { name });
const onSubmit = vi.fn<(name: string) => Promise<void>>();

function Uses({ saved = "" }: { saved?: string }) {
  const [open, setOpen] = useState(false);
  const [initial, setInitial] = useState(saved);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <NameDialog
        open={open}
        onOpenChange={setOpen}
        title="Name it"
        initial={initial}
        submitLabel="Save"
        onSubmit={async (name) => {
          await onSubmit(name);
          if (saved) setInitial(name);
        }}
      />
    </>
  );
}

describe("NameDialog", () => {
  let finishClosing = () => {};

  beforeEach(() => {
    onSubmit.mockReset().mockResolvedValue(undefined);
    const finished = new Promise<void>((resolve) => {
      finishClosing = resolve;
    });
    Element.prototype.getAnimations = () =>
      [{ finished, pending: false, playState: "running" }] as never;
  });

  afterEach(() => {
    Reflect.deleteProperty(Element.prototype, "getAnimations");
  });

  it.each([
    ["creates", ""],
    ["renames", "Old"],
  ])(
    "%s once while it closes, and works when opened again",
    async (_, saved) => {
      const user = userEvent.setup();
      render(<Uses saved={saved} />);
      await user.click(button("Open"));
      await user.clear(screen.getByLabelText("Name"));
      await user.type(screen.getByLabelText("Name"), "First");
      const save = button("Save");
      await user.click(save);
      await user.click(save);
      expect(onSubmit).toHaveBeenCalledExactlyOnceWith("First");

      finishClosing();
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await user.click(button("Open"));
      expect(screen.getByLabelText("Name")).toHaveValue(saved ? "First" : "");
      await user.type(screen.getByLabelText("Name"), "Second");
      await user.click(button("Save"));
      expect(onSubmit).toHaveBeenLastCalledWith(
        saved ? "FirstSecond" : "Second",
      );
    },
  );

  it("keeps the name and can try again when saving fails", async () => {
    const user = userEvent.setup();
    onSubmit.mockRejectedValueOnce(new Error("Server is down."));
    render(<Uses />);
    await user.click(button("Open"));
    await user.type(screen.getByLabelText("Name"), "Trips");
    await user.click(button("Save"));
    expect(await screen.findByText("Server is down.")).toBeVisible();
    await user.click(button("Save"));
    expect(onSubmit.mock.calls).toEqual([["Trips"], ["Trips"]]);
  });
});
