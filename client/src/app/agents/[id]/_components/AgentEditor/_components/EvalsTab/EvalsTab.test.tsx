import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Agent } from "@devdigest/shared";
import evalMessages from "../../../../../../../../messages/en/eval.json";
import agentsMessages from "../../../../../../../../messages/en/agents.json";
import { ToastProvider } from "../../../../../../../lib/toast";
import { EvalsTab } from "./EvalsTab";

const AGENT = { id: "a1", name: "Security Reviewer", provider: "openai", model: "gpt-4.1" } as Agent;

const result = (over: Record<string, unknown>) => ({
  status: "pass",
  error_reason: null,
  expected_count: 1,
  got_count: 1,
  counts: null,
  findings: [],
  duration_ms: 10,
  cost_usd: 0.01,
  ran_at: "2026-12-01T00:00:00Z",
  run_id: null,
  ...over,
});
const mkCase = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  agent_id: "a1",
  name,
  draft: false,
  source_finding_id: null,
  inputs: { diff: "d", files: {}, pr_meta: { title: "", body: "" } },
  expectations: [{ kind: "must_find", file: "a.ts", start_line: 1, severity: "CRITICAL", category: "security" }],
  last_result: null,
  created_at: "x",
  updated_at: "x",
  ...over,
});

const SUMMARY = {
  agent: { id: "a1", name: "Security Reviewer", provider: "openai", model: "gpt-4.1", version: 1 },
  dataset_version: 1,
  cases_total: 4,
  confirmed_cases: 4,
  latest: {
    passed_count: 1,
    case_count: 4,
    metrics: { recall: 0.82, precision: 0.91, citation_accuracy: 0.95, invalid_citations: 0, unexpected_findings: 0 },
  },
  previous: null,
  deltas: { recall: 0.04, precision: -0.02, citation_accuracy: null },
  regressions: [],
  active_run: null as unknown,
  estimated_cost_usd: 0.5,
  runs: [],
};

const CASES = [
  mkCase("c1", "stripe-key-leak", { last_result: result({}) }),
  mkCase("c2", "missing-retry-after", { last_result: result({ status: "fail", got_count: 0 }) }),
  mkCase("c3", "clean-refactor", { expectations: [], last_result: result({ status: "error", error_reason: "timeout", got_count: null }) }),
  mkCase("c4", "service-role-in-client"),
];

interface Opts {
  summary?: Record<string, unknown>;
  cases?: unknown[];
  failSummary?: boolean;
}
let calls: { url: string; method: string }[] = [];

function stub({ summary = SUMMARY, cases = CASES, failSummary }: Opts = {}) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method });
      const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;
      if (method !== "GET") return ok({});
      if (url.includes("/eval-summary")) {
        return failSummary ? ({ ok: false, status: 500, statusText: "x", json: async () => ({}) } as Response) : ok(summary);
      }
      if (url.includes("/eval-cases")) return ok({ dataset_version: 1, cases });
      if (url.includes("/agents/a1")) return ok(AGENT);
      return ok({});
    }),
  );
}

function renderTab() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <NextIntlClientProvider locale="en" messages={{ eval: evalMessages, agents: agentsMessages }}>
        <ToastProvider>
          <EvalsTab agent={AGENT} />
        </ToastProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("EvalsTab", () => {
  it("shows metrics, the passing count, row details and accessible row actions (AC-18, AC-22, AC-53..AC-55, AC-84)", async () => {
    stub();
    renderTab();
    expect(await screen.findByText("Eval metrics")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View full dashboard →" })).toHaveAttribute("href", "/eval/a1");
    expect(await screen.findByText("82%")).toBeInTheDocument();
    expect(await screen.findByText("1 / 4 passing")).toBeInTheDocument();
    const rows = await screen.findAllByRole("listitem");
    expect(rows).toHaveLength(4);
    const first = within(rows[0]!);
    expect(first.getByText("stripe-key-leak")).toBeInTheDocument();
    expect(first.getByText("pass")).toBeInTheDocument();
    expect(first.getByText("expected 1 finding, got 1")).toBeInTheDocument();
    expect(first.getByText("CRITICAL · security")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("fail")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("error: timeout")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("empty []")).toBeInTheDocument();
    expect(within(rows[3]!).getAllByText("never run")).toHaveLength(2);
    for (const verb of ["Run", "Edit", "Delete"]) {
      expect(first.getByRole("button", { name: `${verb} stripe-key-leak` })).toBeInTheDocument();
    }
  });

  it("runs one case, and deletes only after confirmation (AC-25, AC-59)", async () => {
    stub();
    renderTab();
    fireEvent.click(await screen.findByRole("button", { name: "Run stripe-key-leak" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/eval-cases/c1/run"))).toBe(true));

    fireEvent.click(screen.getByRole("button", { name: "Delete stripe-key-leak" }));
    expect(await screen.findByText(/Delete "stripe-key-leak"\?/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.url.endsWith("/eval-cases/c1"))).toBe(true));
  });

  it("opens the editor in new mode and returns focus to New eval case on close (AC-79, AC-80)", async () => {
    stub();
    renderTab();
    const btn = await screen.findByRole("button", { name: "New eval case" });
    btn.focus();
    fireEvent.click(btn);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("button", { name: "New eval case" })).toHaveFocus());
  });

  it("disables run buttons and shows progress while a run is active (AC-58)", async () => {
    stub({ summary: { ...SUMMARY, active_run: { finished_count: 1, case_count: 4 } } });
    renderTab();
    expect(await screen.findByRole("button", { name: "Running 1/4" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Run stripe-key-leak" })).toBeDisabled();
  });

  it("shows the empty state when there are no cases", async () => {
    stub({ cases: [], summary: { ...SUMMARY, latest: null, deltas: null, confirmed_cases: 0 } });
    renderTab();
    expect(await screen.findByText(/No eval cases yet/)).toBeInTheDocument();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
  });

  it("shows a skeleton while loading and an error with retry", async () => {
    stub({ failSummary: true });
    renderTab();
    expect(screen.getByLabelText("Loading cases…")).toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load eval data.");
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
  });
});
