import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "@/lib/mutate";
import { WrittenCasesDialog } from "./written-cases-dialog";

const refresh = vi.fn();

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/mutate", () => ({ apiRequest: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(() => {
  vi.resetAllMocks();
});

const draft = [
  {
    message: "Can I return it?",
    question: "Did it say 30 days?",
    passDescription: "It says 30 days.",
  },
  { message: "Where is it?", question: "Did it ask for the order?" },
];

function renderDialog(
  props: Partial<React.ComponentProps<typeof WrittenCasesDialog>> = {},
) {
  const onOpenChange = vi.fn();
  render(
    <WrittenCasesDialog
      agentId="a1"
      open
      onOpenChange={onOpenChange}
      {...props}
    />,
  );
  return onOpenChange;
}

const caseNumber = (number: number) =>
  within(screen.getByRole("group", { name: `Case ${number}` }));
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const sent = () =>
  JSON.parse(String(vi.mocked(apiRequest).mock.calls.at(-1)?.[1]?.body));

describe("WrittenCasesDialog", () => {
  it("writes a case by hand", async () => {
    vi.mocked(apiRequest).mockResolvedValue({ created: 1 });
    const onOpenChange = renderDialog();
    expect(screen.getByText(/never use a real person's data/)).toBeVisible();
    await userEvent.type(screen.getByLabelText("Message"), " Where is it? ");
    await userEvent.type(screen.getByLabelText("Question"), "Did it ask?");
    await userEvent.type(screen.getByLabelText(/^Fails when/), "It guesses.");
    await userEvent.click(button("Save 1 case"));
    expect(apiRequest).toHaveBeenCalledWith("/api/agents/a1/test-cases", {
      method: "POST",
      body: expect.any(String),
    });
    expect(sent()).toEqual({
      kind: "written",
      cases: [
        {
          message: "Where is it?",
          question: "Did it ask?",
          passDescription: null,
          failDescription: "It guesses.",
        },
      ],
    });
    expect(toast.success).toHaveBeenCalledWith("Added 1 case.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(refresh).toHaveBeenCalled();
  });

  it("edits, removes and adds cases of a proposal before saving them", async () => {
    vi.mocked(apiRequest).mockResolvedValue({ created: 2 });
    renderDialog({ draft });
    const question = caseNumber(2).getByLabelText("Question");
    await userEvent.clear(question);
    await userEvent.type(question, "Did it ask first?");
    await userEvent.click(button("Remove case 1"));
    expect(screen.getByLabelText("Message")).toHaveValue("Where is it?");
    await userEvent.click(button("Add another case"));
    await userEvent.type(caseNumber(2).getByLabelText("Message"), "Cancel it");
    await userEvent.type(caseNumber(2).getByLabelText("Question"), "Did it?");
    await userEvent.click(button("Save 2 cases"));
    expect(
      sent().cases.map((item: { message: string; question: string }) => [
        item.message,
        item.question,
      ]),
    ).toEqual([
      ["Where is it?", "Did it ask first?"],
      ["Cancel it", "Did it?"],
    ]);
    expect(sent().cases[1]).toMatchObject({
      passDescription: null,
      failDescription: null,
    });
  });

  it("points at what is missing instead of sending it", async () => {
    renderDialog({ draft: [draft[0], { message: "Hi", question: " " }] });
    await userEvent.click(button("Save 2 cases"));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Case 2: Write the question the judge will answer.",
    );
    const question = caseNumber(2).getByLabelText("Question");
    expect(question).toHaveFocus();
    expect(question).toBeInvalid();
    expect(apiRequest).not.toHaveBeenCalled();
    await userEvent.type(question, "Polite?");
    expect(question).toBeValid();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps what was written when saving fails", async () => {
    vi.mocked(apiRequest)
      .mockRejectedValueOnce(new Error("Agent not found."))
      .mockResolvedValueOnce({ created: 2 });
    const onOpenChange = renderDialog({ draft });
    await userEvent.type(caseNumber(1).getByLabelText("Message"), " Please");
    await userEvent.click(button("Save 2 cases"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Agent not found.",
    );
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(caseNumber(1).getByLabelText("Message")).toHaveValue(
      "Can I return it? Please",
    );
    await userEvent.click(button("Save 2 cases"));
    expect(sent().cases[0].message).toBe("Can I return it? Please");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("saves once, however fast the button is pressed while it closes", async () => {
    vi.mocked(apiRequest).mockResolvedValue({ created: 2 });
    const onSaved = vi.fn();
    const onOpenChange = renderDialog({ draft, onSaved });
    await userEvent.click(button("Save 2 cases"));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    await userEvent.click(button(/^Sav/));
    expect(apiRequest).toHaveBeenCalledOnce();
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it("stays open while it saves, and shows a failure with what was written", async () => {
    let fail: (error: Error) => void = () => {};
    vi.mocked(apiRequest).mockReturnValueOnce(
      new Promise((_, reject) => {
        fail = reject;
      }),
    );
    const onSaved = vi.fn();
    const onOpenChange = renderDialog({ draft, onSaved });
    await userEvent.type(caseNumber(1).getByLabelText("Message"), " Please");
    await userEvent.click(button("Save 2 cases"));
    await userEvent.keyboard("{Escape}");
    await userEvent.click(button("Close"));
    await userEvent.click(
      document.querySelector("[data-slot=dialog-overlay]") as HTMLElement,
    );
    expect(onOpenChange).not.toHaveBeenCalled();
    await act(async () => fail(new Error("Internal server error.")));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Internal server error.",
    );
    expect(caseNumber(1).getByLabelText("Message")).toHaveValue(
      "Can I return it? Please",
    );
    expect(onSaved).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("brings the error into view, next to its field or over the buttons", async () => {
    const shown: Element[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (
      this: Element,
    ) {
      shown.push(this);
    });
    vi.mocked(apiRequest).mockRejectedValue(new Error("boom"));
    renderDialog({ draft: [{ ...draft[0], question: "" }, draft[1]] });
    await userEvent.click(button("Save 2 cases"));
    const ofField = caseNumber(1).getByRole("alert");
    expect(shown).toContain(ofField);
    const question = caseNumber(1).getByLabelText("Question");
    expect(question).toHaveFocus();
    await userEvent.type(question, "Polite?");
    await userEvent.click(button("Save 2 cases"));
    const general = await screen.findByRole("alert");
    expect(general).toHaveTextContent("boom");
    expect(general.closest("[data-slot=dialog-footer]")).toBeNull();
    expect(shown).toContain(general);
  });

  it("starts on the first message, not on the button that removes it", async () => {
    renderDialog({ draft });
    await vi.waitFor(() =>
      expect(caseNumber(1).getByLabelText("Message")).toHaveFocus(),
    );
  });

  it("holds from one to ten cases", async () => {
    renderDialog();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
    for (let added = 1; added < 10; added++)
      await userEvent.click(button("Add another case"));
    expect(button("Save 10 cases")).toBeEnabled();
    expect(button("Add another case")).toBeDisabled();
  });
});
