import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, within, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import ci from "../../../messages/en/ci.json";
import { CiRunsTable } from "./CiRunsTable";
import { ciNotice, ciRun } from "./fixtures";
import type { CiRun, CiRunNotice } from "@devdigest/shared";

afterEach(cleanup);

const NOW = new Date("2026-12-19T12:00:00.000Z");

function renderTable(runs: CiRun[], notices: CiRunNotice[] = [], showAgent = true) {
  render(
    <NextIntlClientProvider locale="en" messages={{ ci }} now={NOW} timeZone="UTC">
      <CiRunsTable runs={runs} notices={notices} showAgent={showAgent} />
    </NextIntlClientProvider>,
  );
}

describe("CiRunsTable", () => {
  it("shows columns, status text, attempt label, link targets and unknown cost (AC-81..83, 93, 113, 137)", () => {
    renderTable([
      ciRun({ id: "a", repo_full_name: "acme/payments-api", ran_at: "2026-12-19T10:00:00Z" }),
      ciRun({
        id: "b",
        outcome: "gate_failed",
        studio_pr_id: null,
        pr_number: 9,
        pr_github_url: "https://github.com/acme/other/pull/9",
        cost_usd: null,
        duration_ms: null,
        job_url: null,
        run_attempt: 2,
        ran_at: "2026-12-19T11:30:00Z",
        findings: [],
        findings_count: 0,
        verdict: null,
      }),
    ]);
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers).toEqual(["Repository", "Pull request", "Agent", "Status", "Verdict", "Findings", "Cost", "Duration", "Job", "When"]);

    const rows = screen.getAllByRole("row").slice(1);
    // newest first
    const newest = rows[0]!;
    expect(within(newest).getByText("gate failed")).toBeInTheDocument();
    expect(within(newest).getByText("attempt 2")).toBeInTheDocument();
    expect(within(newest).getByText("unknown", { selector: "td" })).toBeInTheDocument();
    expect(newest.textContent).not.toContain("$0");
    expect(newest.textContent).not.toContain("—");
    const github = within(newest).getByRole("link", { name: "PR #9" });
    expect(github).toHaveAttribute("href", "https://github.com/acme/other/pull/9");
    expect(github).toHaveAttribute("target", "_blank");
    expect(github).toHaveAttribute("rel", "noopener noreferrer");
    // no job url: falls back to the workflow run link
    expect(within(newest).getByRole("link", { name: "Run" })).toHaveAttribute("href", "https://github.com/acme/payments-api/actions/runs/9");

    const older = rows[1]!;
    expect(within(older).getByText("succeeded")).toBeInTheDocument();
    expect(within(older).getByText("attempt 1")).toBeInTheDocument();
    expect(within(older).getByText("acme/payments-api")).toBeInTheDocument();
    expect(within(older).getByText("$0.012")).toBeInTheDocument();
    expect(within(older).getByText("1m 5s")).toBeInTheDocument();
    const studio = within(older).getByRole("link", { name: "PR #42" });
    expect(studio).toHaveAttribute("href", "/repos/repo-1/pulls/42");
    expect(studio).not.toHaveAttribute("target");
    expect(within(older).getByRole("link", { name: "Job" })).toHaveAttribute("target", "_blank");
  });

  it("interleaves notices by time with repo, PR, reason, GitHub conclusion and run link (AC-111, 144)", () => {
    renderTable(
      [ciRun({ id: "r1", ran_at: "2026-12-19T10:00:00Z" })],
      [
        ciNotice({ id: "n1", ran_at: "2026-12-19T11:00:00Z" }),
        ciNotice({ id: "n2", reason: "credential", conclusion: null, pr_number: null, ran_at: "2026-12-19T09:00:00Z" }),
      ],
    );
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    const first = rows[0]!; // notice at 11:00
    expect(within(first).getByText("acme/billing-worker")).toBeInTheDocument();
    expect(within(first).getByText("PR #7")).toBeInTheDocument();
    expect(within(first).getByText("The workflow run uploaded no result.")).toBeInTheDocument();
    expect(within(first).getByText("GitHub run conclusion: failure")).toBeInTheDocument();
    expect(within(first).getByRole("link", { name: "View run" })).toHaveAttribute(
      "href",
      "https://github.com/acme/billing-worker/actions/runs/5",
    );
    expect(within(rows[1]!).getByText("succeeded")).toBeInTheDocument(); // run at 10:00
    const last = rows[2]!; // credential notice at 09:00
    expect(within(last).getByText(/contained a credential/)).toBeInTheDocument();
    expect(within(last).getByText("no pull request")).toBeInTheDocument();
    expect(within(last).getByText("GitHub run conclusion: unknown")).toBeInTheDocument();
  });

  it("hides the Agent column when showAgent is false and shows findings as plain text on expand", () => {
    renderTable([ciRun()], [], false);
    expect(screen.queryByRole("columnheader", { name: "Agent" })).not.toBeInTheDocument();
    expect(screen.queryByText("Security Reviewer")).not.toBeInTheDocument();

    const toggle = screen.getByRole("button", { name: "Show findings (2)" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Hide findings (2)" })).toHaveAttribute("aria-expanded", "true");
    // markup in a finding title is text, not HTML
    expect(screen.getByText("<b>Token</b> compared with ==")).toBeInTheDocument();
    expect(screen.getByText(/src\/auth\.ts:12 · warning/)).toBeInTheDocument();
  });

  it("renders unsafe URLs as plain text instead of links", () => {
    renderTable(
      [ciRun({ id: "x", studio_pr_id: null, pr_github_url: "javascript:alert(1)", job_url: "data:text/html,x", run_url: "not a url" })],
      [ciNotice({ run_url: "javascript:alert(2)" })],
    );
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("PR #42")).toBeInTheDocument();
    expect(screen.getByText("Run", { selector: "span" })).toBeInTheDocument();
  });
});
