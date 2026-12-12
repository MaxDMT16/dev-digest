import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import type { EvalCase, EvalCaseDraft, EvalCaseResult } from "@devdigest/shared";
import evalMessages from "../../../messages/en/eval.json";
import { EvalCaseEditorModal, type EvalCaseEditorMode } from "./EvalCaseEditorModal";

const DIFF = "--- a/src/config.ts\n+++ b/src/config.ts\n@@ -10,6 +10,7 @@\n+  stripeKey: 'x'\n";
const EXPECTED = [{ kind: "must_find", file: "src/config.ts", start_line: 12, severity: "CRITICAL", category: "security" }];

const RESULT = (over: Partial<EvalCaseResult> = {}): EvalCaseResult => ({
  status: "pass",
  error_reason: null,
  expected_count: 1,
  got_count: 1,
  counts: null,
  findings: [],
  duration_ms: 1800,
  cost_usd: 0.02,
  ran_at: "2026-12-12T10:00:00Z",
  run_id: null,
  ...over,
});

const CASE = (over: Partial<EvalCase> = {}): EvalCase => ({
  id: "c1",
  agent_id: "a1",
  name: "stripe-key-leak",
  draft: false,
  source_finding_id: null,
  inputs: { diff: DIFF, files: [], pr_title: "Add Stripe", pr_description: "" },
  expectations: EXPECTED as EvalCase["expectations"],
  last_result: null,
  created_at: "2026-12-12T10:00:00Z",
  updated_at: "2026-12-12T10:00:00Z",
  ...over,
});

interface Calls {
  method: string;
  path: string;
  body: unknown;
}
let calls: Calls[];
let handlers: Record<string, (body: unknown) => { status?: number; body?: unknown }>;
let activeRun: boolean;
let existingCases: EvalCase[];

function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

beforeEach(() => {
  calls = [];
  activeRun = false;
  existingCases = [CASE({ id: "c9", name: "other-case" })];
  handlers = {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url).replace(/^https?:\/\/[^/]+/, "");
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path, body });
      const key = `${method} ${path}`;
      let out: { status?: number; body?: unknown } | undefined = handlers[key]?.(body);
      if (!out) {
        if (key === "GET /agents/a1") out = { body: { id: "a1", name: "Security Reviewer" } };
        else if (key === "GET /agents/a1/eval-cases") out = { body: { dataset_version: 1, cases: existingCases } };
        else if (path.startsWith("/agents/a1/eval-summary"))
          out = { body: { active_run: activeRun ? { id: "r1" } : null, runs: [] } };
        else out = { status: 404, body: errorBody("not_found", "no route") };
      }
      const status = out.status ?? 200;
      return { ok: status < 400, status, statusText: "", json: async () => out!.body } as Response;
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderEditor(mode: EvalCaseEditorMode, onClose = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ eval: evalMessages }}>
        <EvalCaseEditorModal mode={mode} onClose={onClose} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return onClose;
}

const writes = () => calls.filter((c) => c.method !== "GET");
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const runOnSave = () => screen.getByRole("switch", { name: "Run on save" });

describe("EvalCaseEditorModal: new case", () => {
  it("validates name, diff and JSON next to the fields, inserts a skeleton, then saves with POST", async () => {
    const onClose = renderEditor({ kind: "new", agentId: "a1" });
    const name = await screen.findByLabelText(/^Name/);
    expect(await screen.findByText(/Security Reviewer · simulate a PR/)).toBeInTheDocument();
    // AC-11: tabs, expected output, switch and the three actions.
    for (const tab of ["Diff", "Files", "PR meta"]) expect(screen.getByRole("button", { name: tab })).toBeInTheDocument();
    expect(runOnSave()).toBeInTheDocument();
    for (const b of ["Cancel", "Run case", "Save", "+ Finding skeleton"]) {
      expect(screen.getByRole("button", { name: b })).toBeInTheDocument();
    }

    // Empty name + empty diff block Save (AC-15, AC-16).
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("A name is required.")).toBeInTheDocument();
    expect(screen.getByText("A diff is required.")).toBeInTheDocument();
    expect(writes()).toHaveLength(0);

    // A duplicate name is rejected client-side (AC-15).
    type(name, "other-case");
    expect(await screen.findByText("Another case of this agent already has this name.")).toBeInTheDocument();

    // Invalid JSON shows the reason and blocks Save (AC-13).
    type(name, "my-case");
    type(screen.getByLabelText("Diff"), DIFF);
    const expected = screen.getByLabelText("Expected output");
    type(expected, "[{");
    expect(screen.getByText(/^invalid:/)).toBeInTheDocument();
    type(expected, JSON.stringify([{ kind: "must_find", file: "a.ts", start_line: 5, end_line: 2 }]));
    expect(screen.getByText(/end_line must not be below start_line/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(writes()).toHaveLength(0);

    // Finding skeleton inserts a full expectation (AC-14) and the badge turns valid.
    type(expected, "");
    fireEvent.click(screen.getByRole("button", { name: "+ Finding skeleton" }));
    expect(screen.getByText("valid JSON")).toBeInTheDocument();
    expect((expected as HTMLTextAreaElement).value).toContain('"start_line": 1');

    // Run on save off: a valid Save is one POST and closes (AC-17).
    handlers["POST /agents/a1/eval-cases"] = () => ({ status: 201, body: CASE({ id: "new1", name: "my-case" }) });
    fireEvent.click(runOnSave());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const w = writes();
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ method: "POST", path: "/agents/a1/eval-cases" });
    expect(w[0]?.body).toMatchObject({ name: "my-case", inputs: { diff: DIFF } });
  });

  it("runs the case after Save when Run on save is on and shows 'unknown' for a null cost", async () => {
    handlers["POST /agents/a1/eval-cases"] = () => ({ status: 201, body: CASE({ id: "new1", name: "my-case" }) });
    handlers["POST /agents/a1/eval-cases/new1/run"] = () => ({ body: RESULT({ cost_usd: null, duration_ms: 2500 }) });
    const onClose = renderEditor({ kind: "new", agentId: "a1" });
    type(await screen.findByLabelText(/^Name/), "my-case");
    type(screen.getByLabelText("Diff"), DIFF);
    // Run on save is on by default (AC-20); skeleton gives valid JSON.
    expect(runOnSave()).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("button", { name: "+ Finding skeleton" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/expected 1 finding, got 1 · 2.5s · unknown/)).toBeInTheDocument();
    expect(screen.getByText("Last run passed")).toBeInTheDocument();
    expect(writes().map((c) => c.method + " " + c.path)).toEqual([
      "POST /agents/a1/eval-cases",
      "POST /agents/a1/eval-cases/new1/run",
    ]);
    // The case is stored now with no unsaved edits, so Run case is enabled (A4).
    expect(screen.getByRole("button", { name: "Run case" })).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows server 409 / 413 messages inline and keeps the form", async () => {
    renderEditor({ kind: "new", agentId: "a1" });
    type(await screen.findByLabelText(/^Name/), "my-case");
    type(screen.getByLabelText("Diff"), DIFF);
    fireEvent.click(screen.getByRole("button", { name: "+ Finding skeleton" }));
    fireEvent.click(runOnSave());

    handlers["POST /agents/a1/eval-cases"] = () => ({ status: 409, body: errorBody("eval_case_name_taken", "dup") });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Another case of this agent already has this name.")).toBeInTheDocument();

    handlers["POST /agents/a1/eval-cases"] = () => ({ status: 413, body: {} });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/exceeds the 1 MB request limit/)).toBeInTheDocument();
    expect((screen.getByLabelText("Diff") as HTMLTextAreaElement).value).toBe(DIFF);
  });
});

describe("EvalCaseEditorModal: edit mode", () => {
  it("saves with PUT, and Run case follows A4 and the active run (AC-19, AC-58)", async () => {
    handlers["GET /agents/a1/eval-cases/c1"] = () => ({ body: CASE({ last_result: RESULT() }) });
    handlers["PUT /agents/a1/eval-cases/c1"] = () => ({ body: CASE({ name: "renamed" }) });
    handlers["POST /agents/a1/eval-cases/c1/run"] = () => ({ body: RESULT({ status: "fail", got_count: 0 }) });
    renderEditor({ kind: "edit", agentId: "a1", caseId: "c1" });

    expect(await screen.findByText("Eval case · stripe-key-leak")).toBeInTheDocument();
    expect(screen.getByText("Last run passed")).toBeInTheDocument();
    expect(screen.getByText(/expected 1 finding, got 1 · 1.8s · \$0\.02/)).toBeInTheDocument();
    const runCase = screen.getByRole("button", { name: "Run case" });
    await waitFor(() => expect(runCase).toBeEnabled());

    // Unsaved edit disables Run case with the hint.
    type(screen.getByLabelText(/^Name/), "renamed");
    expect(runCase).toBeDisabled();
    expect(runCase).toHaveAccessibleDescription(/Save your changes first/);

    // Save (Run on save off) uses PUT.
    fireEvent.click(runOnSave());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes()[0]).toMatchObject({ method: "PUT", path: "/agents/a1/eval-cases/c1" }));
  });

  it("runs a clean case and shows a failed result; an error result shows its reason", async () => {
    handlers["GET /agents/a1/eval-cases/c1"] = () => ({ body: CASE() });
    const results = [RESULT({ status: "fail", got_count: 0 }), RESULT({ status: "error", got_count: null, error_reason: "provider timed out" })];
    handlers["POST /agents/a1/eval-cases/c1/run"] = () => ({ body: results.shift() });
    renderEditor({ kind: "edit", agentId: "a1", caseId: "c1" });
    const runCase = await screen.findByRole("button", { name: "Run case" });
    await waitFor(() => expect(runCase).toBeEnabled());
    fireEvent.click(runCase);
    expect(await screen.findByText("Last run failed")).toBeInTheDocument();
    await waitFor(() => expect(runCase).toBeEnabled());
    fireEvent.click(runCase);
    expect(await screen.findByText("Last run error")).toBeInTheDocument();
    expect(screen.getByText(/error: provider timed out/)).toBeInTheDocument();
  });

  it("disables Run case and Run on save while the agent has an active run (AC-58)", async () => {
    activeRun = true;
    handlers["GET /agents/a1/eval-cases/c1"] = () => ({ body: CASE() });
    renderEditor({ kind: "edit", agentId: "a1", caseId: "c1" });
    await screen.findByText("Eval case · stripe-key-leak");
    await waitFor(() => expect(screen.getByText("A run of this agent is in progress")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Run case" })).toBeDisabled();
    expect(runOnSave()).toHaveAttribute("aria-checked", "false");
    fireEvent.click(runOnSave());
    expect(runOnSave()).toHaveAttribute("aria-checked", "false");
  });

  it("labels a draft case and confirms it (AC-22, AC-88)", async () => {
    handlers["GET /agents/a1/eval-cases/c1"] = () => ({ body: CASE({ draft: true }) });
    handlers["POST /agents/a1/eval-cases/c1/confirm"] = () => ({ body: CASE({ draft: false }) });
    renderEditor({ kind: "edit", agentId: "a1", caseId: "c1" });
    expect(await screen.findByText("draft")).toBeInTheDocument();
    // A draft can still be run (AC-88).
    await waitFor(() => expect(screen.getByRole("button", { name: "Run case" })).toBeEnabled());
    handlers["GET /agents/a1/eval-cases/c1"] = () => ({ body: CASE({ draft: false }) });
    fireEvent.click(screen.getByRole("button", { name: "Confirm case" }));
    await waitFor(() => expect(writes()[0]).toMatchObject({ method: "POST", path: "/agents/a1/eval-cases/c1/confirm" }));
    await waitFor(() => expect(screen.queryByText("draft")).not.toBeInTheDocument());
  });
});

describe("EvalCaseEditorModal: from a finding", () => {
  const draft = (over: Partial<EvalCaseDraft> = {}): EvalCaseDraft => ({
    agent: { id: "a1", name: "Security Reviewer" },
    existing_case: null,
    draft: {
      name: "hardcoded-stripe-key",
      draft: true,
      source_finding_id: "f1",
      inputs: { diff: DIFF, files: [], pr_title: "Add Stripe", pr_description: "wire up" },
      expectations: [{ kind: "must_not_flag", file: "src/config.ts", start_line: 11, end_line: 11 }],
    },
    missing_patch: false,
    ...over,
  });

  it("prefills the editor, stores nothing on Cancel and saves a draft with its source finding", async () => {
    handlers["GET /findings/f1/eval-case-draft"] = () => ({ body: draft() });
    const onClose = renderEditor({ kind: "finding", findingId: "f1" });
    const name = await screen.findByLabelText(/^Name/);
    expect(name).toHaveValue("hardcoded-stripe-key");
    expect(screen.getByLabelText("Diff")).toHaveValue(DIFF);
    expect(screen.getByLabelText("Expected output")).toHaveDisplayValue(/must_not_flag/);
    expect(screen.getByText("draft")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "PR meta" }));
    expect(screen.getByLabelText("PR title")).toHaveValue("Add Stripe");

    // Everything is editable (AC-6); Cancel stores nothing (AC-7).
    type(name, "edited");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(writes()).toHaveLength(0);

    fireEvent.click(runOnSave());
    handlers["POST /agents/a1/eval-cases"] = () => ({ status: 201, body: CASE({ id: "n1", draft: true }) });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]?.body).toMatchObject({ name: "edited", draft: true, source_finding_id: "f1" });
  });

  it("opens an existing case in edit mode (AC-8)", async () => {
    handlers["GET /findings/f1/eval-case-draft"] = () => ({
      body: draft({ existing_case: CASE({ id: "c1" }), draft: null }),
    });
    handlers["GET /agents/a1/eval-cases/c1"] = () => ({ body: CASE() });
    renderEditor({ kind: "finding", findingId: "f1" });
    expect(await screen.findByText("Eval case · stripe-key-leak")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Name/)).toHaveValue("stripe-key-leak");
  });

  it("shows a message and an empty Diff when the file has no stored patch (AC-10)", async () => {
    handlers["GET /findings/f1/eval-case-draft"] = () => ({
      body: draft({ missing_patch: true, draft: { ...draft().draft!, inputs: { diff: "", files: [], pr_title: "", pr_description: "" } } }),
    });
    renderEditor({ kind: "finding", findingId: "f1" });
    expect(await screen.findByText(/no stored patch/)).toBeInTheDocument();
    expect(screen.getByLabelText("Diff")).toHaveValue("");
  });

  it("shows the server message and no editor body for 422 eval_finding_not_judged / eval_agent_unknown", async () => {
    handlers["GET /findings/f1/eval-case-draft"] = () => ({
      status: 422,
      body: errorBody("eval_finding_not_judged", "x"),
    });
    renderEditor({ kind: "finding", findingId: "f1" });
    expect(await screen.findByRole("alert")).toHaveTextContent("Accept or dismiss first");
    expect(screen.queryByLabelText(/^Name/)).not.toBeInTheDocument();
    cleanup();

    handlers["GET /findings/f2/eval-case-draft"] = () => ({ status: 422, body: errorBody("eval_agent_unknown", "x") });
    renderEditor({ kind: "finding", findingId: "f2" });
    expect(await screen.findByRole("alert")).toHaveTextContent("no longer known");
    expect(screen.queryByLabelText(/^Name/)).not.toBeInTheDocument();
  });
});

describe("EvalCaseEditorModal: containment and keyboard", () => {
  it("keeps long input in height-bounded scroll areas and swallows shortcut keys (AC-82, AC-83)", async () => {
    const shortcut = vi.fn();
    document.addEventListener("keydown", shortcut);
    renderEditor({ kind: "new", agentId: "a1" });
    const diff = (await screen.findByLabelText("Diff")) as HTMLTextAreaElement;
    type(diff, "x".repeat(5000));
    expect(diff.style.overflow).toBe("auto");
    expect(diff.style.height).not.toBe("");
    expect(screen.getByLabelText("Expected output").style.overflow).toBe("auto");
    expect(within(screen.getByRole("dialog")).getByLabelText(/^Name/)).toBeInTheDocument();

    // Focus lands in the dialog on open and "a" does not reach the page-level shortcut.
    await waitFor(() => expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(diff, { key: "a" });
    expect(shortcut).not.toHaveBeenCalled();
    document.removeEventListener("keydown", shortcut);
  });
});

describe("EvalCaseEditorModal: loading, errors and matching help", () => {
  it("AC-79: shows skeletons while the finding draft or the edited case is loading", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    renderEditor({ kind: "finding", findingId: "f1" });
    const first = screen.getByRole("status", { name: "Loading case…" });
    expect(first.querySelectorAll(".skeleton").length).toBeGreaterThan(0);
    expect(screen.queryByLabelText(/^Name/)).not.toBeInTheDocument();
    cleanup();

    renderEditor({ kind: "edit", agentId: "a1", caseId: "c1" });
    const second = screen.getByRole("status", { name: "Loading case…" });
    expect(second.querySelectorAll(".skeleton").length).toBeGreaterThan(0);
  });

  it("AC-80: a failed draft load shows an alert with Retry that refetches, and Close still works", async () => {
    let fail = true;
    handlers["GET /findings/f1/eval-case-draft"] = () =>
      fail
        ? { status: 500, body: errorBody("internal", "boom") }
        : {
            body: {
              agent: { id: "a1", name: "Security Reviewer" },
              existing_case: null,
              draft: { name: "retried-draft", draft: true, source_finding_id: "f1", inputs: { diff: DIFF, files: [], pr_title: "", pr_description: "" }, expectations: [] },
              missing_patch: false,
            },
          };
    renderEditor({ kind: "finding", findingId: "f1" });
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong");
    expect(screen.getAllByRole("button", { name: "Close" }).length).toBeGreaterThan(0);
    fail = false;
    const before = calls.filter((c) => c.path.includes("eval-case-draft")).length;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByDisplayValue("retried-draft")).toBeInTheDocument();
    expect(calls.filter((c) => c.path.includes("eval-case-draft")).length).toBeGreaterThan(before);
  });

  it("AC-80: a failed case load in edit mode offers Retry, but 422 eval_finding_not_judged does not", async () => {
    handlers["GET /agents/a1/eval-cases/c1"] = () => ({ status: 503, body: errorBody("unavailable", "down") });
    renderEditor({ kind: "edit", agentId: "a1", caseId: "c1" });
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    cleanup();

    handlers["GET /findings/f1/eval-case-draft"] = () => ({ status: 422, body: errorBody("eval_finding_not_judged", "x") });
    renderEditor({ kind: "finding", findingId: "f1" });
    expect(await screen.findByRole("alert")).toHaveTextContent("Accept or dismiss first");
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it("shows the matching limitations in a disclosure next to the expected output", async () => {
    renderEditor({ kind: "new", agentId: "a1" });
    const summary = await screen.findByText("How matching works");
    expect(summary.tagName).toBe("SUMMARY");
    for (const line of [
      "A different problem on the same lines counts as a match.",
      "Line numbers drift when a diff changes; edit the expectation to follow.",
      "An issue spanning several files needs one expectation per file.",
      "Severity, category and title are not compared.",
      "One overlapping finding can satisfy several expectations.",
    ]) {
      expect(screen.getByText(line)).toBeInTheDocument();
    }
  });
});
