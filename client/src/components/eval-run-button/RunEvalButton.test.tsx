import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { EvalAgentSummary } from "@devdigest/shared";
import evalMessages from "../../../messages/en/eval.json";
import { ToastProvider } from "../../lib/toast";
import { RunEvalButton } from "./RunEvalButton";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const summary = (over: Partial<EvalAgentSummary> = {}) =>
  ({ confirmed_cases: 5, estimated_cost_usd: 0.123, active_run: null, ...over }) as EvalAgentSummary;

function renderButton(sum: EvalAgentSummary | undefined, label = "Run all evals") {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
      <NextIntlClientProvider locale="en" messages={{ eval: evalMessages }}>
        <ToastProvider>
          <RunEvalButton agentId="a1" summary={sum} label={label} />
        </ToastProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

describe("RunEvalButton (AC-56..AC-59)", () => {
  it("POSTs only after the confirmation, which shows the count and estimated cost", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, status: 200, json: async () => ({}) }) as Response);
    vi.stubGlobal("fetch", fetchMock);
    renderButton(summary(), "Run eval");

    fireEvent.click(screen.getByRole("button", { name: "Run eval" }));
    expect(await screen.findByText(/Run 5 cases against the current configuration\. Estimated cost: \$0\.123\./)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    // Cancel posts nothing.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Run eval" }));
    fireEvent.click(await screen.findByRole("button", { name: "Run" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]?.[0]).toContain("/agents/a1/eval-runs");
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("POST");
  });

  it("says the cost is unknown instead of $0", async () => {
    vi.stubGlobal("fetch", vi.fn());
    renderButton(summary({ estimated_cost_usd: null }));
    fireEvent.click(screen.getByRole("button", { name: "Run all evals" }));
    expect(await screen.findByText(/Estimated cost: unknown\./)).toBeInTheDocument();
  });

  it("shows progress x/N and is disabled while a run is active", () => {
    renderButton(summary({ active_run: { finished_count: 2, case_count: 5 } as EvalAgentSummary["active_run"] }));
    expect(screen.getByRole("button", { name: "Running 2/5" })).toBeDisabled();
  });

  it("is disabled when the agent has no confirmed cases", () => {
    renderButton(summary({ confirmed_cases: 0 }));
    expect(screen.getByRole("button", { name: "Run all evals" })).toBeDisabled();
  });
});
