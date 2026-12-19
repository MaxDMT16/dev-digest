/* Test-only helpers for the CI tab and the Export wizard: a fetch router, providers, fixtures. Not imported by app code. */
import React from "react";
import { vi } from "vitest";
import { render, type RenderResult } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Agent, CiPreview, Repo } from "@devdigest/shared";
import ci from "../../../../../../../../messages/en/ci.json";
import agents from "../../../../../../../../messages/en/agents.json";
import { ToastProvider } from "@/lib/toast";
import { initialState, reduce, type WizardState } from "./_components/ExportCiWizard/hooks/useWizardState";
import type { PreviewState } from "./_components/ExportCiWizard/hooks/useWizardPreview";
import type { StepProps } from "./_components/ExportCiWizard/types";

export const AGENT: Agent = {
  id: "agent-1",
  name: "Security Reviewer",
  description: "",
  provider: "openrouter",
  model: "x/y",
  system_prompt: "p",
  output_schema: null,
  strategy: "single-pass",
  ci_fail_on: "critical",
  repo_intel: true,
  enabled: true,
  version: 1,
};

export const REPOS = [
  { id: "repo-1", full_name: "acme/payments-api" },
  { id: "repo-2", full_name: "acme/billing-worker" },
] as Repo[];

export const WORKFLOW_PATH = ".github/workflows/devdigest-review-security-reviewer.yml";

export const ciPreview = (over: Partial<CiPreview> = {}): CiPreview => ({
  agent_slug: "security-reviewer",
  manifest_version: 3,
  workflow_template_version: 1,
  repo: { id: "repo-1", full_name: "acme/payments-api" },
  files: [
    { path: ".devdigest/agents/security-reviewer.yaml", kind: "manifest", contents: "name: Security Reviewer", editable: false, skill_name: null },
    { path: WORKFLOW_PATH, kind: "workflow", contents: "name: DevDigest review", editable: true, skill_name: null },
    { path: ".devdigest/memory.jsonl", kind: "memory", contents: "{}", editable: false, skill_name: null },
  ],
  memory: { entries: [{ kind: "convention", content: "Use zod", confidence: 0.9 }], total_count: 1, omitted_count: 0 },
  secret_findings: [],
  policy_violations: [],
  yaml_error: null,
  provider_supported: true,
  open_pr_blocked: null,
  existing_pr: null,
  existing_installation_id: null,
  other_agents_in_repo: [],
  skill_conflicts: [],
  ...over,
});

export const json = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, statusText: "x", json: async () => body, blob: async () => new Blob(["zip"]) }) as unknown as Response;

export const apiError = (status: number, code: string, details?: unknown) => json({ error: { code, message: "raw server text", details } }, status);

type Handler = (body: any, url: string) => Response | unknown;
/** Routes `"METHOD /path-prefix"` to handlers; unknown requests fail the test loudly. */
export function mockApi(routes: Record<string, Handler>) {
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input).replace("http://localhost:3001", "");
    const key = `${init?.method ?? "GET"} ${url.split("?")[0]}`;
    const route = Object.entries(routes).find(([k]) => k === key);
    if (!route) throw new Error(`unmocked request: ${key}`);
    const out = route[1](init?.body ? JSON.parse(String(init.body)) : undefined, url);
    return out instanceof Object && "ok" in out && "status" in out ? (out as Response) : json(out);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

export const bodiesOf = (f: ReturnType<typeof vi.fn>, key: string): any[] =>
  f.mock.calls
    .filter((c) => `${(c[1] as RequestInit | undefined)?.method ?? "GET"} ${String(c[0]).replace("http://localhost:3001", "")}` === key)
    .map((c) => ((c[1] as RequestInit).body ? JSON.parse(String((c[1] as RequestInit).body)) : undefined));

export function renderWithProviders(ui: React.ReactElement): RenderResult {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ ci, agents }} timeZone="UTC" now={new Date("2026-12-19T12:00:00Z")}>
        <ToastProvider>{ui}</ToastProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

export const readyPreview = (data: CiPreview, over: Partial<PreviewState> = {}): PreviewState => ({
  data,
  error: null,
  isPending: false,
  settling: false,
  input: null,
  refetch: vi.fn(),
  ...over,
});

/** Renders one wizard step with the real reducer and a fixed preview result. */
export function StepHost({
  Step,
  preview,
  initial = {},
  extra,
}: {
  Step: React.ComponentType<StepProps & any>;
  preview: PreviewState;
  initial?: Partial<WizardState>;
  extra?: Record<string, unknown>;
}) {
  const [state, dispatch] = React.useReducer(reduce, { ...initialState({}), ...initial });
  return <Step agent={AGENT} state={state} dispatch={dispatch} preview={preview} {...extra} />;
}
