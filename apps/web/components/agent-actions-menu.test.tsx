import type { UserRole } from "@agentlathe/db/constants";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CurrentRoleProvider } from "@/components/current-role";
import { AgentActionsMenu } from "./agent-actions-menu";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

async function open(userRole: UserRole, wasUsed: boolean) {
  render(
    <CurrentRoleProvider userRole={userRole}>
      <AgentActionsMenu agentId="agent-1" isActive wasUsed={wasUsed} />
    </CurrentRoleProvider>,
  );
  await userEvent.click(screen.getByRole("button", { name: "More actions" }));
  await screen.findByRole("button", { name: "Deactivate" });
}

describe("AgentActionsMenu", () => {
  it("lets an editor delete an agent nobody used", async () => {
    await open("editor", false);
    expect(screen.getByRole("button", { name: "Delete" })).toBeVisible();
  });

  it("tells an editor that a used agent needs an admin", async () => {
    await open("editor", true);
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(screen.getByText(/only an admin can delete it/)).toBeVisible();
  });

  it("lets an admin delete a used agent", async () => {
    await open("admin", true);
    expect(screen.getByRole("button", { name: "Delete" })).toBeVisible();
  });
});
