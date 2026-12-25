/* Test fixtures for CI runs (shared by the table, view and tab tests). Not imported by app code. */
import type { CiInstallation, CiRun, CiRunNotice, CiRunsResponse } from "@devdigest/shared";

export const ciRun = (over: Partial<CiRun> = {}): CiRun => ({
  id: "run-1",
  installation_id: "inst-1",
  agent: { id: "agent-1", name: "Security Reviewer" },
  repo_id: "repo-1",
  repo_full_name: "acme/payments-api",
  pr_number: 42,
  pr_github_url: "https://github.com/acme/payments-api/pull/42",
  studio_pr_id: "pr-uuid-1",
  outcome: "succeeded",
  verdict: "approve",
  findings_count: 2,
  counts: { CRITICAL: 0, WARNING: 1, SUGGESTION: 1 },
  runner_version: "1.0.0+0123456789ab",
  cost_usd: 0.0123,
  duration_ms: 65_000,
  job_url: "https://github.com/acme/payments-api/actions/runs/9/job/1",
  run_url: "https://github.com/acme/payments-api/actions/runs/9",
  run_attempt: 1,
  ran_at: "2026-12-19T10:00:00.000Z",
  findings: [
    { file: "src/auth.ts", start_line: 12, end_line: 14, severity: "WARNING", title: "<b>Token</b> compared with ==", category: "security" },
  ],
  ...over,
});

export const ciNotice = (over: Partial<CiRunNotice> = {}): CiRunNotice => ({
  id: "notice-1",
  repo_full_name: "acme/billing-worker",
  agent_id: "agent-1",
  agent_name: "Security Reviewer",
  pr_number: 7,
  run_url: "https://github.com/acme/billing-worker/actions/runs/5",
  run_attempt: 1,
  reason: "no_artifact",
  conclusion: "failure",
  ran_at: "2026-12-19T11:00:00.000Z",
  ...over,
});

export const ciInstallation = (over: Partial<CiInstallation> = {}): CiInstallation => ({
  id: "inst-1",
  agent_id: "agent-1",
  agent_name: "Security Reviewer",
  agent_slug: "security-reviewer",
  repo_id: "repo-1",
  repo_full_name: "acme/payments-api",
  github_repo_id: 1,
  target: "gha",
  triggers: ["opened", "synchronize"],
  post_as: "github_review",
  manifest_version: 3,
  workflow_template_version: 1,
  runner_version: "1.0.0+0123456789ab",
  install_mode: "pr",
  state: "active",
  pr_url: null,
  branch: null,
  workflow_path: ".github/workflows/devdigest-review-security-reviewer.yml",
  installed_at: "2026-12-18T10:00:00.000Z",
  outdated: false,
  latest_run: null,
  check: { state: "ok", last_success_at: null, next_check_at: null },
  ...over,
});

export const ciRunsResponse = (over: Partial<CiRunsResponse> = {}): CiRunsResponse => ({
  runs: [],
  notices: [],
  installations: [],
  ...over,
});
