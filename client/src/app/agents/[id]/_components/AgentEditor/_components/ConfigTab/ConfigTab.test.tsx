import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Agent } from "@devdigest/shared";
import messages from "../../../../../../../../messages/en/agents.json";
import { ToastProvider } from "@/lib/toast";
import { AGENT } from "../CiTab/testing";
import { ConfigTab } from "./ConfigTab";

vi.mock("../../../../../../../lib/hooks/agents", () => ({
  useUpdateAgent: () => ({ mutate: vi.fn(), isPending: false, isSuccess: false, data: undefined }),
  useProviderModels: () => ({ data: [{ id: "x/y", provider: "openrouter" }] }),
}));

afterEach(cleanup);

const ui = (agent: Agent) => (
  <QueryClientProvider client={new QueryClient()}>
    <NextIntlClientProvider locale="en" messages={{ agents: messages }}>
      <ToastProvider>
        <ConfigTab agent={agent} />
      </ToastProvider>
    </NextIntlClientProvider>
  </QueryClientProvider>
);

describe("ConfigTab", () => {
  it("follows a ci_fail_on change made elsewhere (the CI tab) without resetting other edits (AC-86)", () => {
    const { rerender } = render(ui(AGENT));
    const select = screen.getByDisplayValue("Block on critical (recommended)") as HTMLSelectElement;
    expect(select.value).toBe("critical");
    rerender(ui({ ...AGENT, ci_fail_on: "warning" }));
    expect(screen.getByDisplayValue("Block on warning or critical")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("Block on critical (recommended)")).toBeNull();
  });
});
