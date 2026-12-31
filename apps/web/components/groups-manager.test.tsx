import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "@/lib/mutate";
import { GroupsManager } from "./groups-manager";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/lib/mutate", () => ({ apiRequest: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const users = [
  { id: "u1", name: "Ana Ruiz", email: "ana@example.test" },
  { id: "u2", name: "Ben Díaz", email: "ben@example.test" },
  { id: "u3", name: "", email: "nobody@partner.test" },
];

async function editGroup() {
  render(
    <GroupsManager
      groups={[
        { id: "g1", name: "Support", memberIds: ["u2"], monthlyLimitUsd: null },
      ]}
      users={users}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Edit" }));
}

const search = () => screen.getByLabelText("Search by name or email");
const rows = () =>
  within(screen.getByRole("table"))
    .getAllByRole("checkbox")
    .map((box) => box.getAttribute("aria-label"));

describe("the members of a group", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lists the current members first", async () => {
    await editGroup();
    expect(rows()).toEqual(["Ben Díaz", "Ana Ruiz", "nobody@partner.test"]);
    expect(screen.getByText("1 of 3")).toBeInTheDocument();
  });

  it("finds people by name or email, and keeps those already picked out of sight", async () => {
    await editGroup();
    await userEvent.type(search(), "partner{Enter}");
    expect(apiRequest).not.toHaveBeenCalled();
    expect(rows()).toEqual(["nobody@partner.test"]);
    await userEvent.click(screen.getByText("nobody@partner.test"));

    await userEvent.clear(search());
    await userEvent.type(search(), "ánA");
    await userEvent.click(screen.getByRole("checkbox", { name: "Ana Ruiz" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    const [url, init] = vi.mocked(apiRequest).mock.calls[0];
    expect(url).toBe("/api/groups/g1");
    expect(JSON.parse(init?.body as string)).toEqual({
      name: "Support",
      userIds: ["u2", "u3", "u1"],
      monthlyLimitUsd: null,
    });
  });

  it("says when nobody matches", async () => {
    await editGroup();
    await userEvent.type(search(), "zoe");
    expect(screen.getByText("No one matches “zoe”.")).toBeInTheDocument();
  });
});
