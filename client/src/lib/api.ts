/* api.ts — typed fetch client for the F1 Fastify engine (localhost:3001).
   All hooks build on `apiFetch`. Errors are normalized to ApiError so the
   error-UX taxonomy (toast/inline/full-screen) can branch on status. */

import type {
  BlastRadius,
  CiInstallInput,
  CiInstallResult,
  CiInstallationList,
  CiPreview,
  CiPreviewInput,
  CiRunsQuery,
  CiRunsResponse,
  CiSyncInput,
  CiSyncResult,
  EvalAgentSummary,
  EvalCase,
  EvalCaseCreateBody,
  EvalCaseDraft,
  EvalCaseList,
  EvalCaseResult,
  EvalCaseUpdateBody,
  EvalDashboard,
  EvalPromoteResult,
  EvalRunComparison,
  EvalRunDetail,
  EvalRunSummary,
  PrBriefResponse,
  PrHistory,
  SmartDiff,
} from "@devdigest/shared";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:3001";

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;
  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Sends the request; network failures become `ApiError(status 0)`. Non-2xx responses become `ApiError`. */
async function request(path: string, init: RequestInit | undefined, headers: Record<string, string>): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: { ...headers, ...(init?.headers ?? {}) },
    });
  } catch (e) {
    // network failure / API down → full-screen error candidate
    throw new ApiError(
      `Cannot reach the DevDigest engine at ${API_BASE}. Is the API running?`,
      0,
      "network_error",
      e
    );
  }

  if (!res.ok) {
    let code: string | undefined;
    let message = `${res.status} ${res.statusText}`;
    let details: unknown;
    try {
      const body = await res.json();
      if (body?.error) {
        code = body.error.code;
        message = body.error.message ?? message;
        details = body.error.details;
      }
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(message, res.status, code, details);
  }
  return res;
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await request(path, init, {
    // Only declare a JSON body when one is actually sent — otherwise a
    // body-less POST/PUT (e.g. tour generate, refresh, reindex) trips
    // Fastify's "Body cannot be empty when content-type is application/json".
    ...(init?.body != null ? { "content-type": "application/json" } : {}),
  });
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** Same request and error parsing as `apiFetch`, but the success body is returned as a Blob (e.g. a zip). */
export async function apiFetchBlob(path: string, init?: RequestInit): Promise<Blob> {
  const res = await request(path, init, {
    ...(init?.body != null ? { "content-type": "application/json" } : {}),
  });
  return res.blob();
}

export const api = {
  get: <T>(path: string) => apiFetch<T>(path),
  post: <T>(path: string, body?: unknown) =>
    apiFetch<T>(path, { method: "POST", body: body ? JSON.stringify(body) : undefined }),
  put: <T>(path: string, body?: unknown) =>
    apiFetch<T>(path, { method: "PUT", body: body ? JSON.stringify(body) : undefined }),
  patch: <T>(path: string, body?: unknown) =>
    apiFetch<T>(path, { method: "PATCH", body: body ? JSON.stringify(body) : undefined }),
  del: <T>(path: string) => apiFetch<T>(path, { method: "DELETE" }),
  /** GET /pulls/:id/smart-diff — files grouped by role with review findings attached. */
  getSmartDiff: (prId: string) => apiFetch<SmartDiff>(`/pulls/${prId}/smart-diff`),
  /** GET /pulls/:id/blast-radius — changed symbols + downstream callers/endpoints/crons. */
  getBlastRadius: (prId: string) => apiFetch<BlastRadius>(`/pulls/${prId}/blast-radius`),
  /** GET /pulls/:id/history — merged PRs that touched the same files (degrades instead of failing). */
  getPrHistory: (prId: string) => apiFetch<PrHistory>(`/pulls/${prId}/history`),
  /** GET /pulls/:id/brief — the stored PR Brief (or null) and whether it is stale. Never calls a model. */
  getPrBrief: (prId: string) => apiFetch<PrBriefResponse>(`/pulls/${prId}/brief`),
  /** POST /pulls/:id/brief — generates (and stores) a new brief; the only call that costs tokens. */
  generatePrBrief: (prId: string) => apiFetch<PrBriefResponse>(`/pulls/${prId}/brief`, { method: "POST" }),
  /* ---- Export to CI (SPEC-04) ---- */
  /** GET /agents/:id/ci/installations */
  getCiInstallations: (agentId: string) => apiFetch<CiInstallationList>(`/agents/${agentId}/ci/installations`),
  /** POST /agents/:id/ci/preview — read-only; never calls GitHub or a model. */
  previewCi: (agentId: string, body: CiPreviewInput) =>
    apiFetch<CiPreview>(`/agents/${agentId}/ci/preview`, { method: "POST", body: JSON.stringify(body) }),
  /** POST /agents/:id/ci/install (201) — opens the PR. */
  installCi: (agentId: string, body: CiInstallInput) =>
    apiFetch<CiInstallResult>(`/agents/${agentId}/ci/install`, { method: "POST", body: JSON.stringify(body) }),
  /** POST /agents/:id/ci/zip — the generated files as application/zip. */
  downloadCiZip: (agentId: string, body: CiInstallInput) =>
    apiFetchBlob(`/agents/${agentId}/ci/zip`, { method: "POST", body: JSON.stringify(body) }),
  /** DELETE /ci/installations/:id (204) — removes the studio record only. */
  deleteCiInstallation: (id: string) => apiFetch<void>(`/ci/installations/${id}`, { method: "DELETE" }),
  /** GET /ci/runs?agent_id&limit */
  getCiRuns: (query: CiRunsQuery = {}) => {
    const qs = new URLSearchParams();
    if (query.agent_id) qs.set("agent_id", query.agent_id);
    if (query.limit) qs.set("limit", String(query.limit));
    const suffix = qs.toString();
    return apiFetch<CiRunsResponse>(`/ci/runs${suffix ? `?${suffix}` : ""}`);
  },
  /** POST /ci/sync — checks GitHub for new CI runs; `force` skips the 60 s interval. */
  syncCi: (body: CiSyncInput = {}) =>
    apiFetch<CiSyncResult>("/ci/sync", { method: "POST", body: JSON.stringify(body) }),
  /* ---- Eval pipeline (SPEC-03) ---- */
  /** GET /agents/:id/eval-cases */
  listEvalCases: (agentId: string) => apiFetch<EvalCaseList>(`/agents/${agentId}/eval-cases`),
  /** POST /agents/:id/eval-cases */
  createEvalCase: (agentId: string, body: EvalCaseCreateBody) =>
    apiFetch<EvalCase>(`/agents/${agentId}/eval-cases`, { method: "POST", body: JSON.stringify(body) }),
  /** GET /agents/:id/eval-cases/:caseId */
  getEvalCase: (agentId: string, caseId: string) =>
    apiFetch<EvalCase>(`/agents/${agentId}/eval-cases/${caseId}`),
  /** PUT /agents/:id/eval-cases/:caseId */
  updateEvalCase: (agentId: string, caseId: string, body: EvalCaseUpdateBody) =>
    apiFetch<EvalCase>(`/agents/${agentId}/eval-cases/${caseId}`, { method: "PUT", body: JSON.stringify(body) }),
  /** DELETE /agents/:id/eval-cases/:caseId (204) */
  deleteEvalCase: (agentId: string, caseId: string) =>
    apiFetch<void>(`/agents/${agentId}/eval-cases/${caseId}`, { method: "DELETE" }),
  /** POST /agents/:id/eval-cases/:caseId/confirm — draft → confirmed. */
  confirmEvalCase: (agentId: string, caseId: string) =>
    apiFetch<EvalCase>(`/agents/${agentId}/eval-cases/${caseId}/confirm`, { method: "POST" }),
  /** POST /agents/:id/eval-cases/:caseId/run — one model call. */
  runEvalCase: (agentId: string, caseId: string) =>
    apiFetch<EvalCaseResult>(`/agents/${agentId}/eval-cases/${caseId}/run`, { method: "POST" }),
  /** GET /findings/:id/eval-case-draft — read-only. */
  getEvalCaseDraft: (findingId: string) => apiFetch<EvalCaseDraft>(`/findings/${findingId}/eval-case-draft`),
  /** POST /agents/:id/eval-runs — starts a run (202). */
  startEvalRun: (agentId: string) =>
    apiFetch<EvalRunSummary>(`/agents/${agentId}/eval-runs`, { method: "POST" }),
  /** GET /agents/:id/eval-runs/:runId */
  getEvalRun: (agentId: string, runId: string) =>
    apiFetch<EvalRunDetail>(`/agents/${agentId}/eval-runs/${runId}`),
  /** GET /agents/:id/eval-runs/compare?a&b */
  compareEvalRuns: (agentId: string, a: string, b: string) =>
    apiFetch<EvalRunComparison>(
      `/agents/${agentId}/eval-runs/compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`,
    ),
  /** POST /agents/:id/eval-runs/:runId/promote */
  promoteEvalRun: (agentId: string, runId: string) =>
    apiFetch<EvalPromoteResult>(`/agents/${agentId}/eval-runs/${runId}/promote`, { method: "POST" }),
  /** GET /agents/:id/eval-summary?days= */
  getEvalSummary: (agentId: string, days: 7 | 30 | 90) =>
    apiFetch<EvalAgentSummary>(`/agents/${agentId}/eval-summary?days=${days}`),
  /** GET /eval/dashboard */
  getEvalDashboard: () => apiFetch<EvalDashboard>("/eval/dashboard"),
};
