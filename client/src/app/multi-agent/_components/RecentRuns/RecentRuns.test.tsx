import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, within, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import multiAgent from "../../../../../messages/en/multiAgent.json";
import { RecentRuns } from "./RecentRuns";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const json = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, statusText: "x", json: async () => body }) as Response;

const run = (over: Record<string, unknown>) => ({
  id: "m1",
  pr: { id: "p1", number: 482, title: "Add rate limiting", repo_id: "r1", repo_full_name: null, head_sha: null },
  ran_at: "2026-12-19T10:00:00Z",
  status: "finished",
  agents: [
    { run_id: "x1", agent_id: "a1", agent_name: "Security", status: "done" },
    { run_id: "x2", agent_id: "a2", agent_name: "Performance", status: "done" },
  ],
  totals: { duration_ms: 8200, duration_in_progress: false, cost_usd: 0.11, cost_partial: false },
  ...over,
});

function renderList(fetchImpl: () => Promise<Response>) {
  vi.stubGlobal("fetch", vi.fn(fetchImpl));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NextIntlClientProvider locale="en" messages={{ multiAgent }}>
        <RecentRuns />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

describe("RecentRuns", () => {
  it("lists runs as links with PR, agent names, status, time and cost; unknown values are dashes (AC-64, 80)", async () => {
    renderList(async () =>
      json({
        items: [
          run({}),
          run({
            id: "m2",
            status: "running",
            pr: { id: "p2", number: 9, title: "Second", repo_id: "r1", repo_full_name: null, head_sha: null },
            totals: { duration_ms: null, duration_in_progress: true, cost_usd: null, cost_partial: true },
          }),
        ],
      }),
    );
    expect(screen.getByRole("status", { name: "Loading recent runs" })).toBeInTheDocument();
    const first = await screen.findByRole("link", { name: /#482 Add rate limiting/ });
    expect(first).toHaveAttribute("href", "/multi-agent/m1");
    expect(within(first).getByText(/Security, Performance/)).toBeInTheDocument();
    expect(within(first).getByText("Finished")).toBeInTheDocument();
    expect(within(first).getByText("8.2s · $0.110")).toBeInTheDocument();
    const second = screen.getByRole("link", { name: /#9 Second/ });
    expect(second).toHaveAttribute("href", "/multi-agent/m2");
    expect(within(second).getByText("Running")).toBeInTheDocument();
    expect(within(second).getByText("— · —")).toBeInTheDocument();
  });

  it("shows the empty state (AC-63)", async () => {
    renderList(async () => json({ items: [] }));
    expect(await screen.findByText("No multi-agent runs yet")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("shows an error with its own retry that refetches", async () => {
    let fail = true;
    renderList(async () => (fail ? json({ error: { message: "x" } }, 500) : json({ items: [run({})] })));
    expect(await screen.findByText(/Could not load recent runs/)).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: /#482/ })).toBeInTheDocument();
  });
});
