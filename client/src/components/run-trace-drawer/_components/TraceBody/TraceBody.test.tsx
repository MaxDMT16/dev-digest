import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, within, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { RunTrace } from "@devdigest/shared";
import messages from "../../../../../messages/en/runs.json";
import { TraceBody } from "./TraceBody";

const BASE: RunTrace = {
  config: { agent: "Security", version: "1", provider: "openai", model: "gpt-4.1", pr: 482, source: "local" },
  stats: { duration_ms: 8200, tokens_in: 12000, tokens_out: 1500, findings: 0, grounding: "0/0 passed" },
  prompt_assembly: { system: "sys", skills: null, memory: null, specs: null, user: "diff" },
  tool_calls: [],
  raw_output: "",
  memory_pulled: [],
  specs_read: [],
  log: [],
};

function renderBody(trace: RunTrace) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ runs: messages }}>
      <TraceBody trace={trace} findings={[]} />
    </NextIntlClientProvider>,
  );
}

afterEach(cleanup);

describe("TraceBody Specs read", () => {
  it("shows included paths with tokens, truncation note and the skipped list", () => {
    renderBody({
      ...BASE,
      specs_read: ["specs/b.md", "specs/a.md"],
      prompt_assembly: { ...BASE.prompt_assembly, specs: "<doc/>" },
      project_context: {
        included: [
          { path: "specs/a.md", tokens: 1500, truncated: true },
          { path: "specs/b.md", tokens: 200, truncated: false },
        ],
        skipped: [
          { path: "specs/gone.md", reason: "missing" },
          { path: "../x.md", reason: "unsafe_path" },
          { path: "specs/big.md", reason: "total_limit" },
          { path: "specs/nc.md", reason: "no_clone" },
        ],
      },
    });
    const paths = screen.getAllByText(/^specs\/(a|b)\.md$/).map((e) => e.textContent);
    expect(paths).toEqual(["specs/b.md", "specs/a.md"]); // specs_read order
    const rowA = screen.getByText("specs/a.md").parentElement as HTMLElement;
    expect(within(rowA).getByText("≈ 1.5K tokens")).toBeInTheDocument();
    expect(within(rowA).getByText("per-document limit applied")).toBeInTheDocument();
    const rowB = screen.getByText("specs/b.md").parentElement as HTMLElement;
    expect(within(rowB).getByText("≈ 200 tokens")).toBeInTheDocument();
    expect(within(rowB).queryByText("per-document limit applied")).not.toBeInTheDocument();
    expect(screen.getByText("Skipped")).toBeInTheDocument();
    const skippedCases: [string, string][] = [
      ["specs/gone.md", "file not found"],
      ["../x.md", "unsafe path"],
      ["specs/big.md", "total size limit reached"],
      ["specs/nc.md", "repository not cloned"],
    ];
    for (const [p, r] of skippedCases) {
      expect(within(screen.getByText(p).parentElement as HTMLElement).getByText(r)).toBeInTheDocument();
    }
  });

  it("renders 'none' for an old trace without project_context", () => {
    renderBody(BASE);
    expect(screen.getByText("none")).toBeInTheDocument();
    expect(screen.queryByText("Skipped")).not.toBeInTheDocument();
  });

  it("shows only the skipped list when nothing was included", () => {
    renderBody({ ...BASE, project_context: { included: [], skipped: [{ path: "specs/x.md", reason: "no_clone" }] } });
    expect(screen.queryByText("none")).not.toBeInTheDocument();
    expect(screen.getByText("repository not cloned")).toBeInTheDocument();
  });

  it("labels the specs prompt slot only when specs are present", () => {
    const { unmount } = renderBody(BASE);
    expect(screen.queryByText("Project context — attached specs (untrusted)")).not.toBeInTheDocument();
    unmount();
    renderBody({ ...BASE, prompt_assembly: { ...BASE.prompt_assembly, specs: "<doc/>" } });
    fireEvent.click(screen.getByText("Prompt assembly"));
    expect(screen.getByText("Project context — attached specs (untrusted)")).toBeInTheDocument();
  });
});

const NEW_FIELDS: Partial<RunTrace> = {
  prompt_assembly: { ...BASE.prompt_assembly, pr_description: "desc", intent: "intent text" },
  prompt_block_tokens: {
    system: 10,
    skills: null,
    memory: null,
    specs: null,
    callers: null,
    repo_map: null,
    pr_description: 1500,
    intent: 200,
    diff_and_task: 3000,
    user_total: 4700,
    method: "utf8_bytes_div_4",
  },
  model_calls: [
    { label: "security", model: "gpt-4.1", tokens_in: 12000, tokens_out: 1500, cost_usd: 0.5, ms: 8200 },
    { label: "retry", model: null, tokens_in: null, tokens_out: null, cost_usd: null, ms: null },
  ],
  grounding_rejected: [
    { title: "<b>Bad</b> finding", file: "src/a.ts", start_line: 3, end_line: 9, reason: "line not in diff" },
    { title: "No loc", file: "src/b.ts", start_line: null, end_line: null, reason: "hallucinated" },
  ],
};

describe("TraceBody multi-agent additions", () => {
  it("shows block estimates, model calls and rejected findings for a new trace", () => {
    renderBody({ ...BASE, ...NEW_FIELDS });
    fireEvent.click(screen.getByText("Prompt assembly"));
    expect(screen.getByText("PR description (untrusted)")).toBeInTheDocument();
    expect(screen.getByText("PR intent (derived)")).toBeInTheDocument();
    expect(screen.getByText("≈ 1.5K tok (est.)")).toBeInTheDocument();
    expect(screen.getByText("≈ 200 tok (est.)")).toBeInTheDocument();
    expect(screen.getByText("≈ 4.7K tok (est.)")).toBeInTheDocument();
    const diffRow = screen.getByText("Diff + task (rest of user message)").parentElement as HTMLElement;
    expect(within(diffRow).getByText("≈ 3.0K tok (est.)")).toBeInTheDocument();

    expect(screen.getByText("Model calls")).toBeInTheDocument();
    const call = screen.getByText("security").parentElement as HTMLElement;
    expect(within(call).getByText("model: gpt-4.1")).toBeInTheDocument();
    expect(within(call).getByText("in: 12.0K")).toBeInTheDocument();
    expect(within(call).getByText("out: 1.5K")).toBeInTheDocument();
    expect(within(call).getByText("cost: $0.500")).toBeInTheDocument();
    expect(within(call).getByText("time: 8.2s")).toBeInTheDocument();
    const unknown = screen.getByText("retry").parentElement as HTMLElement;
    expect(within(unknown).getByText("model: —")).toBeInTheDocument();
    expect(within(unknown).getByText("cost: —")).toBeInTheDocument();
    expect(within(unknown).getByText("time: —")).toBeInTheDocument();

    expect(screen.getByText("Rejected by grounding")).toBeInTheDocument();
    // model text stays plain text, not markup
    expect(screen.getByText("<b>Bad</b> finding")).toBeInTheDocument();
    expect(screen.getByText("src/a.ts:3–9")).toBeInTheDocument();
    expect(screen.getByText("line not in diff")).toBeInTheDocument();
    expect(screen.getByText("src/b.ts")).toBeInTheDocument();
  });

  it("shows em dashes, never 0 or $0.00, for an old trace", () => {
    renderBody({ ...BASE, prompt_assembly: { ...BASE.prompt_assembly, intent: "i" } });
    fireEvent.click(screen.getByText("Prompt assembly"));
    expect(screen.getAllByText("— tok (est.)").length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText("No model calls recorded.")).toBeInTheDocument();
    expect(screen.getByText("Nothing was rejected.")).toBeInTheDocument();
    expect(screen.queryByText(/\$0\.00/)).not.toBeInTheDocument();
  });

  it("lists the single call of a failed run", () => {
    renderBody({
      ...BASE,
      model_calls: [{ label: "security", model: "gpt-4.1", tokens_in: 100, tokens_out: null, cost_usd: null, ms: 40 }],
    });
    expect(screen.getByText("security")).toBeInTheDocument();
    expect(screen.getByText("out: —")).toBeInTheDocument();
    expect(screen.getByText("cost: —")).toBeInTheDocument();
  });
});
