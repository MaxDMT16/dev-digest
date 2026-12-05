import { z } from 'zod';
import { HTTP_TIMEOUT_MS, HTTP_TIMEOUT_PULLS_MS } from '../constants.js';
import { AbortedError, ToolError, errors } from '../domain/errors.js';
import {
  SeveritySchema,
  VerdictSchema,
  type AgentInfo,
  type BlastRadiusData,
  type ConventionRecord,
  type ConventionsData,
  type PullRef,
  type RepoRef,
  type ReviewRecord,
  type RunInfo,
  type RunTarget,
} from '../domain/types.js';
import type { DevDigestApi } from '../ports/devdigest-api.js';
import type { Logger } from '../ports/logger.js';

/**
 * HTTP adapter for the DevDigest API (infrastructure ring). The only module that calls
 * `fetch`. Responses are parsed at the edge with narrow, LOOSE Zod schemas (unknown keys
 * are ignored; each schema cites the server contract it mirrors, `server/src/...:line`).
 * Never sets an `Origin` header (the API rejects browsers' Origin, `server/src/app.ts:98`).
 */

// ---- Wire schemas (Zod 4; the server uses Zod 3, so no import of @devdigest/shared) ----

/** server/src/vendor/shared/contracts/platform.ts:143 (Repo) */
const WireRepo = z.looseObject({ id: z.string(), full_name: z.string() });

/** server/src/vendor/shared/contracts/platform.ts:196 (PrMeta; `id` is nullish there) */
const WirePull = z.looseObject({ id: z.string().nullish(), number: z.number().int(), title: z.string() });

/** server/src/vendor/shared/contracts/knowledge.ts:328 (Agent) */
const WireAgent = z.looseObject({
  id: z.string(),
  name: z.string(),
  description: z.string().nullish(),
  provider: z.string(),
  model: z.string(),
  enabled: z.boolean(),
});

/**
 * POST /pulls/:id/review response: server/src/vendor/shared/contracts/review-api.ts:45-57
 * (ReviewRunTarget / ReviewRunResponse).
 */
const WireStartReview = z.looseObject({
  runs: z.array(z.looseObject({ run_id: z.string(), agent_id: z.string(), agent_name: z.string() })),
});

/** GET /pulls/:id/runs/active: server/src/modules/reviews/repository/run.repo.ts:10-36 */
const WireActiveRun = z.looseObject({
  run_id: z.string(),
  agent_id: z.string().nullable(),
  agent_name: z.string().nullable(),
});

/** GET /pulls/:id/runs: server/src/vendor/shared/contracts/trace.ts:98 (RunSummary) */
const WireRun = z.looseObject({
  run_id: z.string(),
  agent_id: z.string().nullable(),
  agent_name: z.string().nullable(),
  status: z.string().nullable(),
  error: z.string().nullable(),
});

/** server/src/vendor/shared/contracts/review-api.ts:15 (FindingRecord) + findings.ts:47 (Finding) */
const WireFinding = z.looseObject({
  id: z.string(),
  severity: SeveritySchema,
  category: z.string(),
  title: z.string(),
  file: z.string(),
  start_line: z.number().int(),
  end_line: z.number().int(),
  rationale: z.string(),
  confidence: z.number(),
  dismissed_at: z.string().nullable().optional(),
});

/** GET /pulls/:id/reviews: server/src/vendor/shared/contracts/review-api.ts:23 (ReviewRecord) */
const WireReview = z.looseObject({
  id: z.string(),
  run_id: z.string().nullable(),
  agent_id: z.string().nullable(),
  agent_name: z.string().nullish(),
  kind: z.enum(['summary', 'review']),
  verdict: VerdictSchema.nullable(),
  summary: z.string().nullable(),
  score: z.number().nullable(),
  created_at: z.string(),
  findings: z.array(WireFinding),
});

/** server/src/vendor/shared/contracts/knowledge.ts:262 (ConventionCandidate) */
const WireConvention = z.looseObject({
  id: z.string(),
  rule: z.string(),
  category: z.string(),
  evidence_path: z.string(),
  evidence_start_line: z.number().int(),
  evidence_end_line: z.number().int(),
  confidence: z.number(),
  status: z.enum(['pending', 'accepted', 'rejected']),
});

/** server/src/vendor/shared/contracts/knowledge.ts:275-288 (ConventionScan / ConventionsList) */
const WireConventions = z.looseObject({
  scan: z
    .looseObject({
      sample_file_count: z.number().int(),
      source_sha: z.string().nullable(),
      model: z.string(),
      created_at: z.string(),
    })
    .nullable(),
  candidates: z.array(WireConvention),
});

/**
 * GET /pulls/:id/blast-radius: server/src/vendor/shared/contracts/brief.ts:44-86 (ChangedSymbol .. BlastRadius)
 * (ChangedSymbol / BlastCaller / DownstreamImpact / BlastRadius). Optional fields
 * (`file`, `kind`, `callers_total`, `degraded`, `reason`, `ref_sha`) are tolerated absent.
 */
const WireBlast = z.looseObject({
  changed_symbols: z.array(z.looseObject({ name: z.string(), file: z.string(), kind: z.string() })),
  downstream: z.array(
    z.looseObject({
      symbol: z.string(),
      file: z.string().nullish(),
      kind: z.string().nullish(),
      callers_total: z.number().int().nullish(),
      callers: z.array(z.looseObject({ name: z.string(), file: z.string(), line: z.number().int() })),
      endpoints_affected: z.array(z.string()),
      crons_affected: z.array(z.string()),
    }),
  ),
  summary: z.string(),
  degraded: z.boolean().nullish(),
  reason: z.string().nullish(),
  ref_sha: z.string().nullish(),
});

/** Error envelope: server/src/app.ts:164-180 and contracts/platform.ts:309 (ApiErrorBody). */
const WireErrorEnvelope = z.looseObject({
  error: z.looseObject({ code: z.string(), message: z.string() }),
});

// ---- Adapter ----

export interface HttpApiOptions {
  baseUrl: string;
  log: Logger;
  /** Injected for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch;
  /** Overrides for tests. */
  timeoutMs?: number;
  pullsTimeoutMs?: number;
}

interface RequestSpec<S extends z.ZodType> {
  method: 'GET' | 'POST';
  path: string;
  schema: S;
  signal: AbortSignal;
  body?: Record<string, unknown>;
  timeoutMs: number;
  /** Which rate limit a 429 on this call refers to (default: generic). */
  rateLimitScope?: 'review_starts' | 'generic';
  /** HTTP 404 on this call means the PR is unknown. */
  notFoundIsPr?: boolean;
}

export class HttpDevDigestApi implements DevDigestApi {
  private readonly baseUrl: string;
  private readonly log: Logger;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly pullsTimeoutMs: number;

  constructor(opts: HttpApiOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.log = opts.log;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? HTTP_TIMEOUT_MS;
    this.pullsTimeoutMs = opts.pullsTimeoutMs ?? HTTP_TIMEOUT_PULLS_MS;
  }

  async listRepos(signal: AbortSignal): Promise<RepoRef[]> {
    const rows = await this.request({
      method: 'GET',
      path: '/repos',
      schema: z.array(WireRepo),
      signal,
      timeoutMs: this.timeoutMs,
    });
    return rows.map((r) => ({ id: r.id, fullName: r.full_name }));
  }

  async listPulls(repoId: string, signal: AbortSignal): Promise<PullRef[]> {
    const rows = await this.request({
      method: 'GET',
      path: `/repos/${encodeURIComponent(repoId)}/pulls`,
      schema: z.array(WirePull),
      signal,
      timeoutMs: this.pullsTimeoutMs,
    });
    const pulls: PullRef[] = [];
    for (const r of rows) if (r.id) pulls.push({ id: r.id, number: r.number, title: r.title });
    return pulls;
  }

  async listAgents(signal: AbortSignal): Promise<AgentInfo[]> {
    const rows = await this.request({
      method: 'GET',
      path: '/agents',
      schema: z.array(WireAgent),
      signal,
      timeoutMs: this.timeoutMs,
    });
    return rows.map((a) => ({
      id: a.id,
      name: a.name,
      description: a.description ?? '',
      enabled: a.enabled,
      provider: a.provider,
      model: a.model,
    }));
  }

  async startReview(prId: string, agentId: string, signal: AbortSignal): Promise<RunTarget[]> {
    const res = await this.request({
      method: 'POST',
      path: `/pulls/${encodeURIComponent(prId)}/review`,
      schema: WireStartReview,
      signal,
      body: { agentId },
      timeoutMs: this.timeoutMs,
      rateLimitScope: 'review_starts',
    });
    return res.runs.map((r) => ({ runId: r.run_id, agentId: r.agent_id, agentName: r.agent_name }));
  }

  async listRuns(prId: string, signal: AbortSignal): Promise<RunInfo[]> {
    const rows = await this.request({
      method: 'GET',
      path: `/pulls/${encodeURIComponent(prId)}/runs`,
      schema: z.array(WireRun),
      signal,
      timeoutMs: this.timeoutMs,
    });
    return rows.map((r) => ({
      runId: r.run_id,
      agentId: r.agent_id,
      agentName: r.agent_name,
      status: r.status ?? 'unknown',
      error: r.error,
    }));
  }

  async listActiveRuns(prId: string, signal: AbortSignal): Promise<RunTarget[]> {
    const rows = await this.request({
      method: 'GET',
      path: `/pulls/${encodeURIComponent(prId)}/runs/active`,
      schema: z.array(WireActiveRun),
      signal,
      timeoutMs: this.timeoutMs,
    });
    return rows.map((r) => ({ runId: r.run_id, agentId: r.agent_id, agentName: r.agent_name }));
  }

  async listReviews(prId: string, signal: AbortSignal): Promise<ReviewRecord[]> {
    const rows = await this.request({
      method: 'GET',
      path: `/pulls/${encodeURIComponent(prId)}/reviews`,
      schema: z.array(WireReview),
      signal,
      timeoutMs: this.timeoutMs,
    });
    return rows
      .filter((r) => r.kind === 'review')
      .map((r) => ({
        id: r.id,
        runId: r.run_id,
        agentId: r.agent_id,
        agentName: r.agent_name ?? null,
        verdict: r.verdict,
        summary: r.summary,
        score: r.score,
        createdAt: r.created_at,
        findings: r.findings.map((f) => ({
          id: f.id,
          severity: f.severity,
          category: f.category,
          title: f.title,
          file: f.file,
          startLine: f.start_line,
          endLine: f.end_line,
          rationale: f.rationale,
          confidence: f.confidence,
          dismissed: Boolean(f.dismissed_at),
        })),
      }));
  }

  async getConventions(repoId: string, signal: AbortSignal): Promise<ConventionsData> {
    const res = await this.request({
      method: 'GET',
      path: `/repos/${encodeURIComponent(repoId)}/conventions`,
      schema: WireConventions,
      signal,
      timeoutMs: this.timeoutMs,
    });
    const candidates: ConventionRecord[] = res.candidates.map((c) => ({
      id: c.id,
      rule: c.rule,
      category: c.category,
      status: c.status,
      confidence: c.confidence,
      evidencePath: c.evidence_path,
      evidenceStartLine: c.evidence_start_line,
      evidenceEndLine: c.evidence_end_line,
    }));
    return {
      scan: res.scan
        ? {
            createdAt: res.scan.created_at,
            model: res.scan.model,
            sourceSha: res.scan.source_sha,
            sampleFileCount: res.scan.sample_file_count,
          }
        : null,
      candidates,
    };
  }

  async getBlastRadius(prId: string, signal: AbortSignal): Promise<BlastRadiusData> {
    const res = await this.request({
      method: 'GET',
      path: `/pulls/${encodeURIComponent(prId)}/blast-radius`,
      schema: WireBlast,
      signal,
      timeoutMs: this.timeoutMs,
      notFoundIsPr: true,
    });
    return {
      changedSymbols: res.changed_symbols.map((c) => ({ name: c.name, file: c.file, kind: c.kind })),
      downstream: res.downstream.map((d) => ({
        symbol: d.symbol,
        file: d.file ?? null,
        kind: d.kind ?? null,
        callersTotal: d.callers_total ?? d.callers.length,
        callers: d.callers.map((c) => ({ name: c.name, file: c.file, line: c.line })),
        endpointsAffected: d.endpoints_affected,
        cronsAffected: d.crons_affected,
      })),
      summary: res.summary,
      degraded: res.degraded ?? false,
      reason: res.reason ?? null,
      refSha: res.ref_sha ?? null,
    };
  }

  // ---- internals ----

  private async request<S extends z.ZodType>(spec: RequestSpec<S>): Promise<z.output<S>> {
    const { method, path, signal } = spec;
    if (signal.aborted) throw new AbortedError();
    const timeoutSignal = AbortSignal.timeout(spec.timeoutMs);
    const headers: Record<string, string> = { accept: 'application/json' };
    const init: RequestInit = {
      method,
      headers,
      signal: AbortSignal.any([signal, timeoutSignal]),
    };
    if (spec.body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(spec.body);
    }

    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, init);
    } catch (err) {
      throw this.mapTransportError(err, spec, timeoutSignal);
    }

    let text: string;
    try {
      text = await res.text();
    } catch (err) {
      throw this.mapTransportError(err, spec, timeoutSignal);
    }

    if (!res.ok) throw this.mapHttpError(res, text, spec);

    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      this.log.warn('response is not JSON', { method, path, status: res.status });
      throw errors.contractMismatch(path);
    }
    const parsed = spec.schema.safeParse(json);
    if (!parsed.success) {
      this.log.warn('response failed schema parse', { method, path, issues: parsed.error.issues.slice(0, 5) });
      throw errors.contractMismatch(path);
    }
    return parsed.data;
  }

  private mapTransportError(err: unknown, spec: RequestSpec<z.ZodType>, timeoutSignal: AbortSignal): ToolError | AbortedError {
    if (spec.signal.aborted) return new AbortedError();
    if (timeoutSignal.aborted) {
      return errors.apiTimeout(this.baseUrl, spec.method, spec.path, Math.round(spec.timeoutMs / 1000));
    }
    this.log.warn('request failed', { method: spec.method, path: spec.path, error: err instanceof Error ? err.message : String(err) });
    return errors.apiUnreachable(this.baseUrl);
  }

  private mapHttpError(res: Response, text: string, spec: RequestSpec<z.ZodType>): ToolError {
    let code = 'http_error';
    let message = text.slice(0, 300) || res.statusText;
    try {
      const env = WireErrorEnvelope.safeParse(JSON.parse(text));
      if (env.success) {
        code = env.data.error.code;
        message = env.data.error.message;
      }
    } catch {
      // not JSON: keep the raw text snippet
    }

    if (res.status === 429) {
      const raw = Number(res.headers.get('retry-after'));
      return errors.rateLimited(Number.isFinite(raw) && raw > 0 ? Math.ceil(raw) : null, spec.rateLimitScope ?? 'generic');
    }
    if (res.status === 404 && spec.notFoundIsPr) {
      return errors.prGone();
    }
    if (res.status === 403 && code === 'forbidden_host') return errors.forbiddenHost(new URL(this.baseUrl).host);
    if (res.status >= 500) return errors.apiServerError(res.status, code, message);
    return errors.apiValidation(code, message);
  }
}
