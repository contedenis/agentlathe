import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { apiRequest } from "@/lib/mutate";
import { ApiKeysManager } from "./api-keys-manager";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/lib/mutate", () => ({
  apiRequest: vi.fn(async () => ({ token: "alk_x" })),
}));

it("asks for a monthly limit only for a service key, and sends it", async () => {
  render(
    <ApiKeysManager
      keys={[]}
      agents={[{ id: "a1", name: "Writer" }]}
      isAdmin
      currentUserId="u1"
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "New key" }));
  await userEvent.type(screen.getByLabelText("Name"), "widget");
  expect(screen.queryByLabelText("Monthly limit (USD)")).toBeNull();

  await userEvent.click(screen.getByRole("radio", { name: /^Service/ }));
  await userEvent.click(screen.getByRole("checkbox", { name: "Writer" }));
  await userEvent.type(screen.getByLabelText("Monthly limit (USD)"), "25");
  await userEvent.click(screen.getByRole("button", { name: "Create key" }));

  const [, init] = vi.mocked(apiRequest).mock.calls[0];
  expect(JSON.parse(init?.body as string)).toEqual({
    name: "widget",
    kind: "service",
    agentIds: ["a1"],
    monthlyLimitUsd: 25,
  });
});
