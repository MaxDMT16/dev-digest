import { describe, it, expect, afterEach } from "vitest";
import { screen, cleanup, fireEvent, within } from "@testing-library/react";
import { ApiError } from "@/lib/api";
import { StepHost, WORKFLOW_PATH, ciPreview, readyPreview, renderWithProviders } from "../../../../testing";
import { PreviewStep } from "./PreviewStep";

afterEach(cleanup);

const render = (preview = readyPreview(ciPreview()), initial = {}) => renderWithProviders(<StepHost Step={PreviewStep} preview={preview} initial={initial} />);

describe("PreviewStep", () => {
  it("lists files left and shows the per-agent workflow with an 'editable' badge only on it (AC-10, AC-99, AC-100)", () => {
    render();
    const list = screen.getByRole("list", { name: "Generated files" });
    expect(within(list).getAllByRole("button").map((b) => b.textContent)).toEqual([
      ".devdigest/agents/security-reviewer.yaml",
      WORKFLOW_PATH,
      ".devdigest/memory.jsonl",
    ]);
    expect(screen.getAllByText("editable")).toHaveLength(1);
    expect(screen.getByLabelText("File contents")).toHaveValue("name: DevDigest review");
    fireEvent.click(screen.getByRole("button", { name: ".devdigest/agents/security-reviewer.yaml" }));
    expect(screen.queryByText("editable")).toBeNull();
    expect(screen.getByLabelText("File contents").tagName).toBe("PRE");
  });

  it("edits the workflow and can reset it to the generated one (AC-19)", () => {
    render();
    fireEvent.change(screen.getByLabelText("File contents"), { target: { value: "edited: yes" } });
    expect(screen.getByLabelText("File contents")).toHaveValue("edited: yes");
    fireEvent.click(screen.getByRole("button", { name: "Reset to generated workflow" }));
    expect(screen.getByLabelText("File contents")).toHaveValue("name: DevDigest review");
  });

  it("edits and removes memory entries, with public warning and omitted count (AC-15, AC-16, AC-122)", () => {
    render(readyPreview(ciPreview({ memory: { entries: [{ kind: "convention", content: "Use zod", confidence: 0.9 }, { kind: "fact", content: "Second", confidence: 0.5 }], total_count: 5, omitted_count: 3 } })));
    expect(screen.getByText(/Memory is committed as plain text/)).toBeInTheDocument();
    expect(screen.getByText("3 entries were left out (lowest confidence first).")).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Edit" })[0]!);
    fireEvent.change(screen.getByLabelText("Memory entry"), { target: { value: "Use zod everywhere" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Use zod everywhere")).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Remove" })[1]!);
    expect(screen.queryByText("Second")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByText("No memory entries to export.")).toBeInTheDocument();
    expect(screen.queryByText(/Memory is committed as plain text/)).toBeNull();
  });

  it("warns that memory is shared with the other agents in the repository (AC-101)", () => {
    render(readyPreview(ciPreview({ other_agents_in_repo: [{ agent_id: "a2", agent_name: "Perf Reviewer", agent_slug: "perf" }] })));
    expect(screen.getByText("Memory is shared by every DevDigest agent in this repository: Perf Reviewer.")).toBeInTheDocument();
  });

  it("shows the manual-edits-lost warning on the update path (AC-120)", () => {
    render(readyPreview(ciPreview()), { installationId: "inst-1" });
    expect(screen.getByText(/Manual edits you made to the workflow in a previous install are lost/)).toBeInTheDocument();
  });

  it("shows a YAML error with its line, policy violations and secret findings with where to fix (AC-21, AC-24, AC-25, AC-124)", () => {
    render(
      readyPreview(
        ciPreview({
          yaml_error: { message: "bad indent", line: 7 },
          policy_violations: [{ rule: "pull_request_target", line: 3 }, { rule: "fork_guard", line: null }],
          secret_findings: [
            { file: WORKFLOW_PATH, line: 9, kind: "github_token" },
            { file: ".devdigest/agents/security-reviewer.yaml", line: 2, kind: "api_key_prefix" },
          ],
        }),
      ),
    );
    expect(screen.getByText("Workflow YAML error at line 7: bad indent")).toBeInTheDocument();
    expect(screen.getByText(/must not use the pull_request_target trigger\. \(line 3\)/)).toBeInTheDocument();
    expect(screen.getByText("The job must keep the guard that skips pull requests from forks.")).toBeInTheDocument();
    expect(screen.getByText(`${WORKFLOW_PATH}, line 9: GitHub token`)).toBeInTheDocument();
    expect(screen.getByText("Edit the workflow file above.")).toBeInTheDocument();
    expect(screen.getByText("Edit the agent's system prompt, then preview again.")).toBeInTheDocument();
  });

  it("lists skill conflicts naming the agent and skill (AC-142)", () => {
    render(readyPreview(ciPreview({ skill_conflicts: [{ agent_id: "a2", agent_name: "Perf Reviewer", skill_slug: "sql", installed_version: 2, exported_version: 3 }] })));
    expect(screen.getByText("Perf Reviewer exports sql as version 2, but this agent exports version 3. Align the versions to continue.")).toBeInTheDocument();
  });

  it("shows a loading status, then an error with Retry that refetches (AC-91, AC-92, AC-135)", () => {
    const loading = render(readyPreview(undefined as never, { data: undefined, isPending: true }));
    expect(screen.getByRole("status", { name: "Generating preview" })).toBeInTheDocument();
    loading.unmount();
    const preview = readyPreview(undefined as never, { data: undefined, error: new ApiError("x", 503, "ci_runner_bundle_missing") });
    render(preview);
    expect(screen.getByRole("alert")).toHaveTextContent("Run `cd agent-runner && pnpm build` and retry.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(preview.refetch).toHaveBeenCalledTimes(1);
  });
});
