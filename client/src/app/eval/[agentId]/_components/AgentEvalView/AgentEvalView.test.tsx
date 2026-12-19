import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import evalMessages from "../../../../../../messages/en/eval.json";
import { ToastProvider } from "@/lib/toast";
import { AgentEvalView } from "./AgentEvalView";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
// recharts needs layout; the chart itself is not under test here.
vi.mock("@devdigest/ui", async (orig) => ({
  ...(await orig<typeof import("@devdigest/ui")>()),
  LineChart: ({ series }: { series: { name: string }[] }) => <div data-testid="chart">{series.map((s) => s.name).join(",")}</div>,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  push.mockClear();
});

const metrics = (r: number, p: number, c: number) => ({ recall: r, precision: p, citation_accuracy: c, invalid_citations: 2, unexpected_findings: 0 });
const run = (id: string, v: number, at: string, m = metrics(0.8, 0.9, 0.95), over: Record<string, unknown> = {}) => ({
  id,
  agent_id: "a1",
  status: "completed",
  started_at: at,
  finished_at: null,
  duration_ms: 1,
  config_version: v,
  dataset_version: 3,
  provider: "openai",
  model: "gpt-4.1",
  case_count: 20,
  finished_count: 20,
  passed_count: 16,
  failed_count: 4,
  error_count: 0,
  metrics: m,
  cost_usd: 0.21,
  cost_partial: false,
  failure_reason: null,
  ...over,
});

const runs = [
  run("r7", 7, "2026-05-29T09:14:00", metrics(0.82, 0.91, 0.95)),
  run("r6", 6, "2026-05-27T16:40:00", metrics(0.78, 0.93, 0.94)),
  run("r5", 5, "2026-05-25T11:02:00"),
];
const summary = {
  agent: { id: "a1", name: "Security Reviewer", provider: "openai", model: "gpt-4.1", version: 7 },
  dataset_version: 3,
  cases_total: 20,
  confirmed_cases: 20,
  latest: runs[0],
  previous: runs[1],
  deltas: { recall: 0.04, precision: -0.02, citation_accuracy: 0.01 },
  regressions: [{ metric: "precision", drop_pp: 2 }],
  active_run: null,
  estimated_cost_usd: 0.23,
  runs,
};
const detail = {
  ...runs[1],
  config: { config_version: 6, provider: "openai", model: "gpt-4.1", system_prompt: "p", skills: [] },
  results: [
    { position: 0, case_id: "c1", case_name: "stripe-key-leak", status: "pass", result: { status: "pass", error_reason: null, expected_count: 1, got_count: 1, cost_usd: 0.01 } },
    { position: 1, case_id: "c2", case_name: "broken-case", status: "error", result: { status: "error", error_reason: "model timeout", expected_count: 1, got_count: null, cost_usd: null } },
  ],
};

function setup(over: Record<string, unknown> = {}) {
  const fetchMock = vi.fn(async (url: string) => {
    const body = url.includes("/eval-summary")
      ? { ...summary, ...over }
      : url.includes("/eval-runs/compare")
        ? new Promise(() => {})
        : url.includes("/eval-runs/")
          ? detail
          : [
              { id: "a1", name: "Security Reviewer" },
              { id: "a2", name: "Performance Reviewer" },
            ];
    return { ok: true, status: 200, json: async () => body } as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NextIntlClientProvider locale="en" messages={{ eval: evalMessages }}>
        <ToastProvider>
          <AgentEvalView agentId="a1" days={30} />
        </ToastProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return fetchMock;
}

describe("AgentEvalView (AC-66..AC-70, AC-79..AC-84)", () => {
  it("shows header, regression banner, metric cards, chart and runs; the period and agent selectors navigate", async () => {
    const fetchMock = setup();
    expect(await screen.findByRole("heading", { name: "Security Reviewer" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /All agents/ })).toHaveAttribute("href", "/eval");
    expect(screen.getByText("gpt-4.1")).toBeInTheDocument();
    expect(screen.getByText("3 runs on the 20-case gold set")).toBeInTheDocument();
    expect(screen.getByText("Precision dipped 2pts on v7")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Recall" })).getByText("82%")).toBeInTheDocument();
    expect(screen.getByTestId("chart")).toHaveTextContent("Recall,Precision,Citation");
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("/eval-summary?days=30"))).toBe(true);

    const table = screen.getByRole("table", { name: "Recent runs" });
    expect(within(table).getAllByRole("row")).toHaveLength(4);
    expect(within(table).getAllByText("v3").length).toBeGreaterThan(0);
    expect(within(table).getAllByText("2").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Run eval" })).toBeEnabled();

    fireEvent.change(screen.getByRole("combobox", { name: "Period" }), { target: { value: "7" } });
    expect(push).toHaveBeenCalledWith("/eval/a1?days=7");
    fireEvent.change(screen.getByRole("combobox", { name: "Agent" }), { target: { value: "a2" } });
    expect(push).toHaveBeenCalledWith("/eval/a2?days=30");
  });

  it("allows at most two selected runs and enables Compare only at two", async () => {
    setup();
    await screen.findByRole("heading", { name: "Security Reviewer" });
    const compare = screen.getByRole("button", { name: "Compare" });
    expect(compare).toBeDisabled();
    const boxes = screen.getAllByRole("checkbox");
    fireEvent.click(boxes[0]!);
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    expect(compare).toBeDisabled();
    fireEvent.click(boxes[1]!);
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    expect(compare).toBeEnabled();
    expect(boxes[2]).toBeDisabled();
    fireEvent.click(compare);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("clicking a run shows its per-case results with error reasons", async () => {
    setup();
    fireEvent.click(await screen.findByRole("button", { name: /Show results of run 2026-05-27 16:40/ }));
    const section = await screen.findByRole("region", { name: "Results · v6" });
    expect(within(section).getByText("stripe-key-leak")).toBeInTheDocument();
    expect(within(section).getByText("error: model timeout")).toBeInTheDocument();
  });

  it("shows no banner without regressions and explains a chart with too few runs", async () => {
    setup({ regressions: [], runs: [runs[0]] });
    await screen.findByRole("heading", { name: "Security Reviewer" });
    expect(screen.queryByText(/dipped/)).not.toBeInTheDocument();
    expect(screen.queryByTestId("chart")).not.toBeInTheDocument();
    expect(screen.getByText(/At least two completed runs/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Compare" })).toBeDisabled());
  });
});

function setupCustom(impl: (url: string, init?: RequestInit) => Promise<Response>) {
  const fetchMock = vi.fn(impl);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NextIntlClientProvider locale="en" messages={{ eval: evalMessages }}>
        <ToastProvider>
          <AgentEvalView agentId="a1" days={30} />
        </ToastProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return fetchMock;
}
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, statusText: "", json: async () => body }) as Response;

describe("AgentEvalView loading, errors and the run confirmation", () => {
  it("AC-79: shows a skeleton while the summary is pending", () => {
    setupCustom(() => new Promise<Response>(() => {}));
    const status = screen.getByRole("status", { name: "Loading eval metrics…" });
    expect(status.querySelectorAll(".skeleton").length).toBeGreaterThan(0);
  });

  it("AC-80: a failed summary shows an error and Retry refetches; the back link stays usable", async () => {
    let fail = true;
    const fetchMock = setupCustom(async (url) => {
      if (url.includes("/eval-summary")) return fail ? json({}, 500) : json(summary);
      return json([{ id: "a1", name: "Security Reviewer" }]);
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load eval data.");
    expect(screen.getByRole("link", { name: /All agents/ })).toHaveAttribute("href", "/eval");
    fail = false;
    const before = fetchMock.mock.calls.filter((c) => String(c[0]).includes("/eval-summary")).length;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("heading", { name: "Security Reviewer" })).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter((c) => String(c[0]).includes("/eval-summary")).length).toBeGreaterThan(before);
  });

  it("AC-79/AC-80: a pending run detail shows a skeleton, a failed one shows Retry while the table stays", async () => {
    let failDetail = false;
    setupCustom(async (url) => {
      if (url.includes("/eval-summary")) return json(summary);
      if (url.includes("/eval-runs/")) return failDetail ? json({}, 500) : new Promise<Response>(() => {});
      return json([{ id: "a1", name: "Security Reviewer" }]);
    });
    fireEvent.click(await screen.findByRole("button", { name: /Show results of run 2026-05-27 16:40/ }));
    await waitFor(() => expect(document.querySelectorAll(".skeleton").length).toBeGreaterThan(0));
    expect(screen.getByRole("table", { name: "Recent runs" })).toBeInTheDocument();
    failDetail = true;
    fireEvent.click(screen.getByRole("button", { name: /Show results of run 2026-05-25 11:02/ }));
    expect(await screen.findByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Recent runs" })).toBeInTheDocument();
  });

  it("AC-57: Run eval confirms with the case count and estimated cost, and POSTs only after Run", async () => {
    const fetchMock = setupCustom(async (url, init) => {
      if (init?.method === "POST") return json({ id: "rr" });
      if (url.includes("/eval-summary")) return json(summary);
      return json([{ id: "a1", name: "Security Reviewer" }]);
    });
    const posts = () => fetchMock.mock.calls.filter((c) => c[1]?.method === "POST");
    fireEvent.click(await screen.findByRole("button", { name: "Run eval" }));
    expect(await screen.findByText(/Run 20 cases against the current configuration\. Estimated cost: \$0\.230\./)).toBeInTheDocument();
    expect(posts()).toHaveLength(0);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Run" }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(String(posts()[0]?.[0])).toContain("/agents/a1/eval-runs");
  });

  it("AC-57: an unknown estimate is shown as unknown, never $0", async () => {
    setupCustom(async (url) => (url.includes("/eval-summary") ? json({ ...summary, estimated_cost_usd: null }) : json([{ id: "a1", name: "x" }])));
    fireEvent.click(await screen.findByRole("button", { name: "Run eval" }));
    expect(await screen.findByText(/Estimated cost: unknown\./)).toBeInTheDocument();
  });

  it("AC-82: the run results list is bounded and scrolls, so long results do not grow the page", async () => {
    setup();
    fireEvent.click(await screen.findByRole("button", { name: /Show results of run 2026-05-27 16:40/ }));
    const section = await screen.findByRole("region", { name: "Results · v6" });
    const list = within(section).getByRole("list");
    expect(list.style.overflow).toBe("auto");
    expect(list.style.maxHeight).not.toBe("");
  });
});
