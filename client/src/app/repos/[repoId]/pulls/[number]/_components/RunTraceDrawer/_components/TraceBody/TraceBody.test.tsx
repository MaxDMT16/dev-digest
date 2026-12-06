import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, within, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { RunTrace } from "@devdigest/shared";
import messages from "../../../../../../../../../../messages/en/runs.json";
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
