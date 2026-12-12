import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, within, fireEvent, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { EvalDashboard } from "@devdigest/shared";
import evalMessages from "../../../../../messages/en/eval.json";
import { EvalDashboardView } from "./EvalDashboardView";

vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const metrics = (recall: number | null, precision: number | null, cite: number | null) => ({
  recall,
  precision,
  citation_accuracy: cite,
  invalid_citations: 0,
  unexpected_findings: 0,
});
const run = (over: Record<string, unknown>) => ({
  id: "r1",
  agent_id: "a1",
  status: "completed",
  started_at: "2026-05-29T09:14:00",
  finished_at: null,
  duration_ms: 1,
  config_version: 7,
  dataset_version: 1,
  provider: "openai",
  model: "gpt-4.1",
  case_count: 20,
  finished_count: 20,
  passed_count: 17,
  failed_count: 3,
  error_count: 0,
  metrics: metrics(0.82, 0.91, 0.95),
  cost_usd: 0.23,
  cost_partial: false,
  failure_reason: null,
  ...over,
});
const point = (i: number, r: number) => ({ run_id: `p${i}`, started_at: `2026-05-2${i}T09:00:00`, recall: r, precision: 0.9, citation_accuracy: 0.9 });

const dashboard = {
  agents: [
    { agent_id: "a1", name: "Security Reviewer", provider: "openai", model: "gpt-4.1", cases_total: 20, latest: run({}), trend: [point(1, 0.7), point(2, 0.82)] },
    { agent_id: "a2", name: "Fresh Agent", provider: "openai", model: "gpt-4o", cases_total: 3, latest: null, trend: [] },
    { agent_id: "a3", name: "No Cases Agent", provider: "openai", model: "gpt-4o", cases_total: 0, latest: null, trend: [] },
  ],
  recent_runs: [
    { ...run({}), agent_name: "Security Reviewer" },
    { ...run({ id: "r2", status: "running", started_at: "2026-05-30T10:00:00" }), agent_name: "Fresh Agent", agent_id: "a2" },
  ],
} as unknown as EvalDashboard;

function renderView(data: EvalDashboard) {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => data }) as Response));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NextIntlClientProvider locale="en" messages={{ eval: evalMessages }}>
        <EvalDashboardView />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

describe("EvalDashboardView (AC-60..AC-65)", () => {
  it("shows agent cards with metrics and links, a recent runs table, and no Run all agents button", async () => {
    renderView(dashboard);
    const card = await screen.findByRole("link", { name: "Open eval details of Security Reviewer" });
    expect(card).toHaveAttribute("href", "/eval/a1");
    expect(within(card).getByText("gpt-4.1")).toBeInTheDocument();
    expect(within(card).getByText("Last run v7 · 2026-05-29 09:14 · 17/20 pass")).toBeInTheDocument();
    expect(within(card).getByText("82%")).toBeInTheDocument();
    expect(within(card).getByRole("img", { name: "Recall trend" })).toBeInTheDocument();

    const fresh = screen.getByRole("link", { name: "Open eval details of Fresh Agent" });
    expect(within(fresh).getByText("never run")).toBeInTheDocument();
    expect(within(fresh).queryByRole("img", { name: /trend/ })).not.toBeInTheDocument();
    // agents without cases are not listed
    expect(screen.queryByText("No Cases Agent")).not.toBeInTheDocument();

    const table = screen.getByRole("table", { name: "Recent eval runs · all agents" });
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText("17/20")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("v7")).toBeInTheDocument();
    // a running run shows its status, not metric bars
    expect(within(rows[1]!).getByText("running")).toBeInTheDocument();

    expect(screen.queryByRole("button", { name: /run all agents/i })).not.toBeInTheDocument();
  });

  it("shows an empty state when no agent has cases", async () => {
    renderView({ agents: [], recent_runs: [] });
    expect(await screen.findByText("No eval cases yet")).toBeInTheDocument();
  });
});

function renderWith(impl: () => Promise<Response>) {
  const fetchMock = vi.fn(impl);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NextIntlClientProvider locale="en" messages={{ eval: evalMessages }}>
        <EvalDashboardView />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return fetchMock;
}

describe("EvalDashboardView loading and errors", () => {
  it("AC-79: shows skeleton placeholders while the dashboard request is pending", () => {
    renderWith(() => new Promise<Response>(() => {}));
    const status = screen.getByRole("status", { name: "Loading eval metrics…" });
    expect(status.querySelectorAll(".skeleton").length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /Open eval details/ })).not.toBeInTheDocument();
  });

  it("AC-80: a failed request shows an error with Retry that refetches, and the page header stays", async () => {
    let fail = true;
    const fetchMock = renderWith(async () =>
      fail
        ? ({ ok: false, status: 500, statusText: "err", json: async () => ({}) } as Response)
        : ({ ok: true, status: 200, json: async () => dashboard } as Response),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load eval data.");
    expect(screen.getByRole("heading", { name: "Eval Dashboard" })).toBeInTheDocument();
    fail = false;
    const before = fetchMock.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("link", { name: "Open eval details of Security Reviewer" })).toBeInTheDocument();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(before);
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });
});
