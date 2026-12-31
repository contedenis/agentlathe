import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { ModelCombobox } from "./model-combobox";

const models = ["test/a", "test/b"].map((id) => ({
  id,
  name: id,
  contextLength: 1000,
  promptPrice: null,
  cachedPromptPrice: null,
  completionPrice: null,
}));

function Field({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <ModelCombobox value={value} onChange={setValue} models={models} />
      <button type="button" onClick={() => setValue(initial)}>
        Reset
      </button>
    </>
  );
}

describe("ModelCombobox", () => {
  it("keeps the model when it is opened and left alone", async () => {
    const user = userEvent.setup();
    render(<Field initial="test/a" />);

    await user.click(screen.getByRole("combobox"));
    await user.click(document.body);

    expect(screen.getByRole("combobox")).toHaveValue("test/a");
  });

  it("offers every model when it is opened, and the matches while typing", async () => {
    const user = userEvent.setup();
    render(<Field initial="test/a" />);

    await user.click(screen.getByRole("combobox"));
    expect(await screen.findAllByRole("option")).toHaveLength(2);

    await user.clear(screen.getByRole("combobox"));
    await user.type(screen.getByRole("combobox"), "/b");
    expect(screen.getAllByRole("option")).toHaveLength(1);
  });

  it("keeps a typed slug that is not in the catalog", async () => {
    const user = userEvent.setup();
    render(<Field initial="" />);

    await user.type(screen.getByRole("combobox"), "my/model");
    await user.tab();

    expect(screen.getByRole("combobox")).toHaveValue("my/model");
  });

  it("does not bring back an earlier pick after the value was reset from outside", async () => {
    const user = userEvent.setup();
    render(<Field initial="test/a" />);

    await user.click(screen.getByRole("combobox"));
    await user.clear(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: /test\/b/ }));
    expect(screen.getByRole("combobox")).toHaveValue("test/b");

    await user.click(screen.getByRole("button", { name: "Reset" }));
    await user.click(screen.getByRole("combobox"));
    await user.click(document.body);

    expect(screen.getByRole("combobox")).toHaveValue("test/a");
  });
});
