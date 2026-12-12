import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { EvalRunComparison } from "@devdigest/shared";
import evalMessages from "../../../../../../messages/en/eval.json";
import { ToastProvider } from "@/lib/toast";
import { CompareRunsModal } from "./CompareRunsModal";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const runSummary = (v: number, recall: number, precision: number, cite: number, cost: number) => ({
  id: `run-v${v}`,
  agent_id: "a1",
  status: "completed",
  started_at: "2026-05-29T09:14:00",
  finished_at: null,
  duration_ms: 1,
  config_version: v,
  dataset_version: 1,
  provider: "openai",
  model: "gpt-4.1",
  case_count: 20,
  finished_count: 20,
  passed_count: 17,
  failed_count: 3,
  error_count: 0,
  metrics: { recall, precision, citation_accuracy: cite, invalid_citations: 0, unexpected_findings: 0 },
  cost_usd: cost,
  cost_partial: false,
  failure_reason: null,
});
const config = (v: number, prompt: string, skills: unknown = []) => ({
  config_version: v,
  provider: "openai",
  model: "gpt-4.1",
  system_prompt: prompt,
  skills,
});

function comparison(over: Partial<Omit<EvalRunComparison, "promote">> & { promote?: Partial<EvalRunComparison["promote"]> } = {}): EvalRunComparison {
  const { promote, ...rest } = over;
  return {
    old: { run: runSummary(6, 0.78, 0.93, 0.94, 0.21), config: config(6, "Line one\nReturn at most 5 findings.\nCite file and lines.") },
    new: { run: runSummary(7, 0.82, 0.91, 0.95, 0.23), config: config(7, "Line one\nReturn at most 5 findings.\nFlag unused imports as suggestions.\nCite file and lines.") },
    deltas: { recall: 0.04, precision: -0.02, citation_accuracy: 0.01, cost_usd: 0.02 },
    provider_changed: false,
    model_changed: false,
    skill_changes: [],
    dataset_mismatch: false,
    promote: { run_id: "run-v7", config_version: 7, is_current_config: false, skills_recorded: true, skill_drift: [], ...promote },
    ...rest,
  } as EvalRunComparison;
}

function setup(cmp: EvalRunComparison, onClose = vi.fn()) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      return { ok: true, status: 200, json: async () => ({ agent_id: "a1", version: 8, skills_kept_current: false, skipped_skills: [] }) } as Response;
    }
    expect(url).toContain("/agents/a1/eval-runs/compare?a=run-v6&b=run-v7");
    return { ok: true, status: 200, json: async () => cmp } as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <NextIntlClientProvider locale="en" messages={{ eval: evalMessages }}>
        <ToastProvider>
          <CompareRunsModal agentId="a1" oldRunId="run-v6" newRunId="run-v7" onClose={onClose} />
        </ToastProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return { fetchMock, onClose };
}

const posts = (f: ReturnType<typeof vi.fn>) => f.mock.calls.filter((c) => c[1]?.method === "POST");

describe("CompareRunsModal (AC-71..AC-76, AC-89..AC-91, D15)", () => {
  it("shows the four deltas, the prompt diff, and Close", async () => {
    const { onClose } = setup(comparison({ model_changed: true, skill_changes: [{ id: "s1", name: "sql-injection", change: "version_changed", old_version: 1, new_version: 2 }] }));
    expect(await screen.findByText("Compare runs · v6 → v7")).toBeInTheDocument();
    const recall = screen.getByRole("group", { name: "Recall" });
    expect(within(recall).getByText("78%")).toBeInTheDocument();
    expect(within(recall).getByText("82%")).toBeInTheDocument();
    expect(within(recall).getByRole("img", { name: "up 4pp" })).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Precision" })).getByRole("img", { name: "down 2pp" })).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Cost" })).getByText("$0.230")).toBeInTheDocument();

    const diff = screen.getByRole("region", { name: "System prompt diff" });
    expect(diff.querySelectorAll("ins")).toHaveLength(1);
    expect(within(diff).getByText(/Flag unused imports as suggestions\./)).toBeInTheDocument();
    expect(screen.getByText("v6 (old)", { exact: false })).toBeInTheDocument();
    expect(screen.getByText("sql-injection: v1 → v2")).toBeInTheDocument();
    expect(screen.getByText("openai/gpt-4.1 → openai/gpt-4.1")).toBeInTheDocument();
    expect(screen.queryByText("metrics are not directly comparable")).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "Close" }).at(-1)!);
    expect(onClose).toHaveBeenCalled();
  });

  it("warns when the dataset differs", async () => {
    setup(comparison({ dataset_mismatch: true }));
    expect(await screen.findByText("metrics are not directly comparable")).toBeInTheDocument();
  });

  it("Promote needs the confirmation, lists skill drift and a deleted skill, and posts only on confirm", async () => {
    const { fetchMock, onClose } = setup(
      comparison({
        promote: {
          skills_recorded: false,
          skill_drift: [
            { id: "s1", name: "sql-injection", run_version: 1, current_version: 3 },
            { id: "s2", name: "old-skill", run_version: 2, current_version: null },
          ],
        },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Promote v7" }));
    const dialog = (await screen.findByText("Some skills changed since this run")).closest("[role=dialog]") as HTMLElement;
    expect(within(dialog).getByText("sql-injection: run used v1, now v3")).toBeInTheDocument();
    expect(within(dialog).getByText("old-skill: no longer exists")).toBeInTheDocument();
    expect(within(dialog).getByText(/did not record its skills/)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(posts(fetchMock)).toHaveLength(0);
    expect(screen.queryByText("Some skills changed since this run")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Promote v7" }));
    fireEvent.click(await screen.findByRole("button", { name: "Promote" }));
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1));
    expect(posts(fetchMock)[0]?.[0]).toContain("/agents/a1/eval-runs/run-v7/promote");
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("shows no drift section when nothing drifted", async () => {
    setup(comparison());
    fireEvent.click(await screen.findByRole("button", { name: "Promote v7" }));
    expect(await screen.findByText(/Create a new agent version/)).toBeInTheDocument();
    expect(screen.queryByText("Some skills changed since this run")).not.toBeInTheDocument();
  });

  it("disables Promote with the reason when it is already the current configuration", async () => {
    const { fetchMock } = setup(comparison({ promote: { is_current_config: true } }));
    const btn = await screen.findByRole("button", { name: "Promote v7" });
    expect(btn).toBeDisabled();
    expect(screen.getByText("already the current configuration")).toBeInTheDocument();
    fireEvent.click(btn);
    expect(posts(fetchMock)).toHaveLength(0);
  });
});

function setupWith(impl: (url: string, init?: RequestInit) => Promise<Response>, ui?: React.ReactElement) {
  const fetchMock = vi.fn(impl);
  vi.stubGlobal("fetch", fetchMock);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <NextIntlClientProvider locale="en" messages={{ eval: evalMessages }}>
        <ToastProvider>{ui ?? <CompareRunsModal agentId="a1" oldRunId="run-v6" newRunId="run-v7" onClose={vi.fn()} />}</ToastProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return fetchMock;
}
const ok = (body: unknown) => ({ ok: true, status: 200, statusText: "", json: async () => body }) as Response;
const failed = (status: number, code?: string) =>
  ({ ok: false, status, statusText: "err", json: async () => (code ? { error: { code, message: "m" } } : {}) }) as Response;

describe("CompareRunsModal loading, errors, overflow and focus", () => {
  it("AC-79: shows skeletons while the comparison is pending", () => {
    setupWith(() => new Promise<Response>(() => {}));
    const status = screen.getByRole("status", { name: "Loading comparison…" });
    expect(status.querySelectorAll(".skeleton").length).toBeGreaterThan(0);
  });

  it("AC-80: a network or 5xx failure shows an error with Retry that refetches; Close keeps working", async () => {
    let fail = true;
    const onClose = vi.fn();
    const fetchMock = setupWith(
      async () => (fail ? failed(500) : ok(comparison())),
      <CompareRunsModal agentId="a1" oldRunId="run-v6" newRunId="run-v7" onClose={onClose} />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not compare these runs.");
    fail = false;
    const before = fetchMock.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Compare runs · v6 → v7")).toBeInTheDocument();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(before);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Close" }).at(-1)!);
    expect(onClose).toHaveBeenCalled();
  });

  it("AC-80: a non-retryable failure (4xx) shows the message without a Retry action", async () => {
    setupWith(async () => failed(404, "agent_not_found"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not compare these runs.");
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it("AC-82: the prompt diff scrolls inside a bounded box and long lines do not change the modal width", async () => {
    const long = "x".repeat(5000);
    setupWith(async () =>
      ok(
        comparison({
          new: { run: runSummary(7, 0.82, 0.91, 0.95, 0.23), config: config(7, `Line one\n${long}`) } as EvalRunComparison["new"],
        }),
      ),
    );
    const diff = await screen.findByRole("region", { name: "System prompt diff" });
    expect(diff.style.overflow).toBe("auto");
    expect(diff.style.maxHeight).not.toBe("");
    expect(screen.getByRole("dialog").style.width).toBe("920px");
  });

  it("AC-83: Tab wraps inside the modal and closing returns focus to the Compare trigger", async () => {
    function Host() {
      const [open, setOpen] = React.useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Compare</button>
          {open && <CompareRunsModal agentId="a1" oldRunId="run-v6" newRunId="run-v7" onClose={() => setOpen(false)} />}
        </>
      );
    }
    setupWith(async () => ok(comparison()), <Host />);
    const trigger = screen.getByRole("button", { name: "Compare" });
    trigger.focus();
    fireEvent.click(trigger);
    await screen.findByText("Compare runs · v6 → v7");
    const dialog = screen.getByRole("dialog");
    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>("button:not([disabled]), [tabindex='0']"));
    const first = focusable[0]!;
    const last = focusable.at(-1)!;
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(last).toHaveFocus();

    fireEvent.keyDown(last, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});
