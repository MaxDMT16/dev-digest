import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import type { CiInstallation } from "@devdigest/shared";
import { ciInstallation, ciNotice, ciRun, ciRunsResponse } from "@/components/ci-runs-table/fixtures";
import { AGENT, REPOS, WORKFLOW_PATH, apiError, bodiesOf, ciPreview, mockApi, renderWithProviders } from "./testing";
import { CiTab } from "./CiTab";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const key = (f: ReturnType<typeof vi.fn>) => f.mock.calls.map((c) => `${(c[1] as RequestInit | undefined)?.method ?? "GET"} ${String(c[0]).replace("http://localhost:3001", "")}`);

function setup(items: CiInstallation[], extra: Record<string, (b: any) => unknown> = {}, runs = ciRunsResponse()) {
  const fetchMock = mockApi({
    "GET /agents/agent-1/ci/installations": () => ({ agent_slug: "security-reviewer", items }),
    "GET /ci/runs": () => runs,
    "GET /repos": () => REPOS,
    "POST /agents/agent-1/ci/preview": () => ciPreview(),
    ...extra,
  });
  renderWithProviders(<CiTab agent={AGENT} />);
  return fetchMock;
}

describe("CiTab", () => {
  it("counts only active installations in the badge (AC-139)", async () => {
    setup([
      ciInstallation({ id: "a", state: "active" }),
      ciInstallation({ id: "b", repo_id: "repo-2", repo_full_name: "acme/b", state: "pending" }),
      ciInstallation({ id: "c", repo_id: "repo-3", repo_full_name: "acme/c", state: "pr_closed", pr_url: "https://github.com/acme/c/pull/1" }),
    ]);
    expect(screen.getByRole("status", { name: "Loading CI deployment" })).toBeInTheDocument();
    expect(await screen.findByText("Active in 1 repo")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "CI deployment" })).toBeInTheDocument();
  });

  it("shows each installation row: repo, chip, workflow file, versions, state, latest run, outdated, check reason, Remove (AC-114, AC-71, AC-78)", async () => {
    setup([
      ciInstallation({ latest_run: { outcome: "gate_failed", ran_at: "2026-12-19T11:00:00.000Z" }, outdated: true }),
      ciInstallation({ id: "i2", repo_id: "repo-2", repo_full_name: "acme/billing-worker", state: "pr_closed", pr_url: "https://github.com/acme/billing-worker/pull/3", check: { state: "no_token", last_success_at: null, next_check_at: null } }),
      ciInstallation({ id: "i3", repo_id: "repo-3", repo_full_name: "acme/c", state: "pending", pr_url: "javascript:alert(1)" }),
    ]);
    const rows = await screen.findAllByRole("listitem");
    const first = within(rows[0]!);
    expect(first.getByText("acme/payments-api")).toBeInTheDocument();
    expect(first.getByText("GitHub Actions")).toBeInTheDocument();
    expect(first.getByText("devdigest-review-security-reviewer.yml")).toBeInTheDocument();
    expect(first.getByText(/v3 · t1/)).toBeInTheDocument();
    expect(first.getByText("gate failed")).toBeInTheDocument();
    expect(first.getByText("1 hour ago")).toBeInTheDocument();
    expect(first.getByText("outdated")).toBeInTheDocument();
    expect(first.getByRole("button", { name: "Remove acme/payments-api" })).toBeInTheDocument();
    const second = within(rows[1]!);
    expect(second.getByText("PR closed")).toBeInTheDocument();
    expect(second.getByText("no runs yet")).toBeInTheDocument();
    expect(second.getByText("no GitHub token")).toBeInTheDocument();
    expect(second.getByRole("link", { name: "View pull request" })).toHaveAttribute("href", "https://github.com/acme/billing-worker/pull/3");
    expect(within(rows[2]!).getByText("pending")).toBeInTheDocument();
    expect(within(rows[2]!).queryByRole("link")).toBeNull();
    expect(screen.getByRole("button", { name: "+ Add repository" })).toBeInTheDocument();
  });

  it("shows the empty state with Add to CI, which opens the wizard at Target (AC-85, AC-1)", async () => {
    setup([]);
    expect(await screen.findByText("Not deployed to CI yet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add to CI" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Export to CI")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Export steps" })).getAllByRole("listitem")[0]).toHaveAttribute("aria-current", "step");
  });

  it("removes only after confirmation and calls DELETE only (AC-119)", async () => {
    const f = setup([ciInstallation()], { "DELETE /ci/installations/inst-1": () => undefined });
    fireEvent.click(await screen.findByRole("button", { name: "Remove acme/payments-api" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Remove acme/payments-api from CI?");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(key(f).filter((k) => k.startsWith("DELETE"))).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Remove acme/payments-api" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(key(f)).toContain("DELETE /ci/installations/inst-1"));
    expect(key(f).filter((k) => k.startsWith("DELETE") || (k.startsWith("POST") && !k.includes("/ci/sync")))).toEqual(["DELETE /ci/installations/inst-1"]);
  });

  it("disables Update with a hint when nothing is outdated (AC-88)", async () => {
    setup([ciInstallation()]);
    const update = await screen.findByRole("button", { name: "Update CI config" });
    expect(update).toBeDisabled();
    expect(screen.getByText("Every installation is up to date.")).toBeInTheDocument();
  });

  it("Update opens the wizard at Preview with the repo prefilled and the 'edits lost' warning; a picker chooses among several (AC-87, AC-120, AC-121)", async () => {
    const f = setup(
      [
        ciInstallation({ outdated: true }),
        ciInstallation({ id: "i2", repo_id: "repo-2", repo_full_name: "acme/billing-worker", outdated: true }),
      ],
      { "POST /agents/agent-1/ci/preview": () => ciPreview({ existing_installation_id: "i2" }) },
    );
    const picker = await screen.findByRole("combobox", { name: "Choose the repository to update" });
    fireEvent.change(picker, { target: { value: "i2" } });
    fireEvent.click(screen.getByRole("button", { name: "Update CI config" }));
    expect(await screen.findByLabelText("File contents")).toBeInTheDocument();
    expect(bodiesOf(f, "POST /agents/agent-1/ci/preview")[0]).toMatchObject({ repo_id: "repo-2", installation_id: "i2" });
    expect(screen.getByText(/Manual edits you made to the workflow in a previous install are lost/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: WORKFLOW_PATH })).toBeInTheDocument();
  });

  it("opens the wizard from a row with that repository (AC-121)", async () => {
    const f = setup([ciInstallation()]);
    fireEvent.click(await screen.findByRole("button", { name: "Edit export acme/payments-api" }));
    await screen.findByLabelText("File contents");
    expect(bodiesOf(f, "POST /agents/agent-1/ci/preview")[0]).toMatchObject({ repo_id: "repo-1" });
  });

  it("lists this agent's run history newest first with its notices and no agent column (AC-143)", async () => {
    setup([ciInstallation()], {}, ciRunsResponse({ runs: [ciRun()], notices: [ciNotice({ conclusion: "failure" })] }));
    const table = await screen.findByRole("table", { name: "CI runs" });
    expect(within(table).queryByRole("columnheader", { name: "Agent" })).toBeNull();
    expect(within(table).getByText("GitHub run conclusion: failure")).toBeInTheDocument();
    const rows = within(table).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("acme/billing-worker"); // notice at 11:00 is newer than the run at 10:00
  });

  it("changes Fail CI on through the agent update (AC-86) and Refresh forces a sync (AC-70)", async () => {
    const f = setup([ciInstallation()], {
      "PUT /agents/agent-1": (b) => ({ ...AGENT, ...b, version: 2 }),
      "POST /ci/sync": () => ({ checked: 1, ingested: 0, rejected: 0, host: { state: "ok", last_success_at: null, next_check_at: null } }),
    });
    const group = await screen.findByRole("radiogroup", { name: "Fail CI on" });
    expect(within(group).getByRole("radio", { name: "Critical" })).toBeChecked();
    fireEvent.click(within(group).getByRole("radio", { name: "Warning" }));
    await waitFor(() => expect(bodiesOf(f, "PUT /agents/agent-1")[0]).toMatchObject({ ci_fail_on: "warning" }));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(bodiesOf(f, "POST /ci/sync").at(-1)).toMatchObject({ force: true }));
  });

  it("shows the build command and a working Retry when the runner bundle is missing (AC-135)", async () => {
    let fail = true;
    setup([ciInstallation()], { "GET /agents/agent-1/ci/installations": () => (fail ? apiError(503, "ci_runner_bundle_missing") : { agent_slug: "s", items: [ciInstallation()] }) });
    expect(await screen.findByRole("alert")).toHaveTextContent("cd agent-runner && pnpm build");
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Active in 1 repo")).toBeInTheDocument();
  });
});
