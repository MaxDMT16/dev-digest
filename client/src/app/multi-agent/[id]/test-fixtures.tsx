/* Shared fixtures and render helper for the results-page tests (not imported by production code). */
import React from "react";
import { render, type RenderResult } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import type { FindingRecord, MultiAgentAgentResult, MultiAgentRunDetail } from "@devdigest/shared";
import multiAgentResults from "../../../../messages/en/multiAgentResults.json";
import prReview from "../../../../messages/en/prReview.json";
import evalMessages from "../../../../messages/en/eval.json";
import runs from "../../../../messages/en/runs.json";

export function finding(over: Partial<FindingRecord> & { id: string }): FindingRecord {
  return {
    severity: "WARNING",
    category: "bug",
    title: "A finding",
    file: "src/a.ts",
    start_line: 1,
    end_line: 1,
    rationale: "Because.",
    suggestion: null,
    confidence: 0.9,
    kind: "finding",
    trifecta_components: null,
    evidence: null,
    review_id: "rev1",
    accepted_at: null,
    dismissed_at: null,
    ...over,
  };
}

export const F1 = finding({
  id: "f1",
  severity: "CRITICAL",
  category: "security",
  title: "Hardcoded Stripe secret key in commit",
  file: "src/config.ts",
  start_line: 12,
  end_line: 12,
  rationale: "Line 12 contains a literal string starting with sk_live_.",
  suggestion: "Move the key to an environment variable.",
  confidence: 0.98,
});
export const F2 = finding({
  id: "f2",
  title: "Retry-After header omitted on 429",
  file: "src/middleware/ratelimit.ts",
  start_line: 52,
  end_line: 52,
  rationale: "Clients cannot back off.",
  dismissed_at: "2026-12-19T10:00:00Z",
});
export const F3 = finding({
  id: "f3",
  severity: "SUGGESTION",
  title: "429 response shape",
  file: "src/middleware/ratelimit.ts",
  start_line: 52,
  end_line: 52,
  rationale: "Return a machine-readable code.",
});
export const F4 = finding({
  id: "f4",
  title: "Key also in a code comment",
  file: "src/config.ts",
  start_line: 12,
  end_line: 12,
  rationale: "The comment repeats the key.",
});

function agent(over: Partial<MultiAgentAgentResult> & { run_id: string }): MultiAgentAgentResult {
  return {
    agent_id: "ag-" + over.run_id,
    agent_name: "Agent",
    status: "done",
    agent_description: null,
    error: null,
    duration_ms: 8200,
    cost_usd: 0.06,
    score: 80,
    verdict: "approve",
    summary: "Summary text.",
    findings_count: 0,
    review_id: "rev-" + over.run_id,
    findings: [],
    ...over,
  };
}

export const SECURITY = agent({
  run_id: "run-sec",
  agent_name: "Security",
  score: 38,
  summary: "Two critical exposures: a committed live key.",
  findings: [F1, F4, F2],
  findings_count: 3,
});
export const PERFORMANCE = agent({
  run_id: "run-perf",
  agent_name: "Performance",
  score: 64,
  duration_ms: 7400,
  cost_usd: 0.05,
  summary: "Performance looks fine.",
  findings: [F3],
  findings_count: 1,
});
export const MENTOR = agent({
  run_id: "run-mentor",
  agent_name: "Junior Mentor",
  status: "failed",
  error: "Provider timeout after 60s",
  duration_ms: null,
  cost_usd: null,
  score: null,
  verdict: null,
  summary: null,
  findings_count: null,
});
export const DOCS = agent({
  run_id: "run-docs",
  agent_name: "Docs",
  status: "cancelled",
  duration_ms: null,
  cost_usd: null,
  score: null,
  verdict: null,
  summary: null,
  findings_count: null,
});

/** 4 agents: done with findings, done, failed, cancelled; a conflict group and an agreement group. */
export function detailFixture(): MultiAgentRunDetail {
  return {
    id: "ma1",
    pr: {
      id: "pr1",
      number: 482,
      title: "Add rate limiting to public API endpoints",
      repo_id: "r1",
      repo_full_name: "acme/payments-api",
      head_sha: "abc123",
    },
    ran_at: "2026-12-19T10:00:00Z",
    status: "finished",
    totals: { duration_ms: 7300, duration_in_progress: false, cost_usd: 0.18, cost_partial: false },
    agents: [SECURITY, PERFORMANCE, MENTOR, DOCS],
    groups: [
      {
        key: "src/config.ts:12",
        file: "src/config.ts",
        start_line: 12,
        end_line: 12,
        title: "Hardcoded Stripe secret key in commit",
        conflict: true,
        cells: [
          { run_id: "run-sec", agent_id: SECURITY.agent_id, state: "flagged", finding_ids: ["f1", "f4"] },
          { run_id: "run-perf", agent_id: PERFORMANCE.agent_id, state: "did_not_flag", finding_ids: [] },
          { run_id: "run-mentor", agent_id: MENTOR.agent_id, state: "failed", finding_ids: [] },
          { run_id: "run-docs", agent_id: DOCS.agent_id, state: "cancelled", finding_ids: [] },
        ],
      },
      {
        key: "src/middleware/ratelimit.ts:52",
        file: "src/middleware/ratelimit.ts",
        start_line: 52,
        end_line: 52,
        title: "429 response shape",
        conflict: false,
        cells: [
          { run_id: "run-sec", agent_id: SECURITY.agent_id, state: "flagged", finding_ids: ["f2"] },
          { run_id: "run-perf", agent_id: PERFORMANCE.agent_id, state: "flagged", finding_ids: ["f3"] },
          { run_id: "run-mentor", agent_id: MENTOR.agent_id, state: "failed", finding_ids: [] },
          { run_id: "run-docs", agent_id: DOCS.agent_id, state: "cancelled", finding_ids: [] },
        ],
      },
    ],
  };
}

/** Same run while still running: Docs has not finished yet and totals are elapsed time. */
export function runningFixture(): MultiAgentRunDetail {
  const d = detailFixture();
  const docs = { ...DOCS, status: "running" as const, error: null };
  d.status = "running";
  d.totals = { duration_ms: 3100, duration_in_progress: true, cost_usd: 0.11, cost_partial: true };
  d.agents = [SECURITY, PERFORMANCE, docs];
  d.groups = d.groups.map((g) => ({
    ...g,
    cells: g.cells
      .filter((c) => c.run_id !== "run-mentor")
      .map((c) => (c.run_id === "run-docs" ? { ...c, state: "running" as const } : c)),
  }));
  return d;
}

export function renderWithProviders(ui: React.ReactElement): RenderResult & { qc: QueryClient } {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const view = render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider
        locale="en"
        timeZone="UTC"
        messages={{ multiAgentResults, prReview, eval: evalMessages, runs }}
      >
        {ui}
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return { qc, ...view };
}

/** jsdom here exposes no usable localStorage: install an in-memory one. */
export function installMemoryStorage(): Storage {
  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
    key: (i: number) => [...data.keys()][i] ?? null,
    get length() {
      return data.size;
    },
  } as Storage;
  Object.defineProperty(window, "localStorage", { value: storage, configurable: true });
  return storage;
}
