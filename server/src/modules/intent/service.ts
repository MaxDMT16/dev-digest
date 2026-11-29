import { z } from 'zod';
import type {
  GitHubClient,
  GitClient,
  IntentConfidence,
  IntentSource,
  LLMProvider,
  PrIntentRecord,
  RepoRef,
} from '@devdigest/shared';
import { AppError, ExternalServiceError, NotFoundError } from '../../platform/errors.js';
import { renderPrompt } from '../../platform/prompts.js';
import type { Logger } from '../reviews/run-executor.js';
import type { IntentPullContext, PrIntentUpsert } from './repository.js';
import {
  INTENT_FEATURE,
  MAX_BODY_CHARS,
  MAX_COMMITS,
  MAX_DOC_BYTES,
  MAX_DOC_CHARS,
  MAX_INTENT_CHARS,
  MAX_ISSUE_CHARS,
  MAX_PATHS,
  MAX_RISK_AREAS,
  MAX_SOURCE_REF_CHARS,
  MAX_RISK_AREA_CHARS,
  MAX_SCOPE_ITEMS,
  MAX_SCOPE_ITEM_CHARS,
} from './constants.js';
import {
  buildClassifierInput,
  confidenceCeiling,
  extractDocRefs,
  extractExternalHosts,
  extractIssueRefs,
  isSubstantiveBody,
  minConfidence,
  newFileFromPatch,
} from './sources.js';

/**
 * Raw, untrusted model output (spec: Derivation flow, step 7). No string
 * lengths here: over-long output is clamped, not rejected, so one verbose
 * answer does not cost a retry. Never returned by a route.
 */
export const IntentClassificationOutput = z.object({
  intent: z.string(),
  in_scope: z.array(z.string()),
  out_of_scope: z.array(z.string()),
  risk_areas: z.array(z.string()),
  confidence: z.enum(['high', 'medium', 'low']),
});
export type IntentClassificationOutput = z.infer<typeof IntentClassificationOutput>;

/** Resolves the `review_intent` feature's provider/model and returns a ready-to-use LLM. */
export type GetLlmForFeature = (
  workspaceId: string,
  feature: typeof INTENT_FEATURE,
) => Promise<{ llm: LLMProvider; model: string; provider: string }>;

/** Reads a doc contained in a clone; `null` when it cannot be read safely. */
export type ReadDoc = (root: string, rel: string, opts: { maxBytes: number }) => Promise<string | null>;

/** Narrow persistence port the service needs (implemented by `IntentRepository`). */
export interface IntentStore {
  get(prId: string): Promise<PrIntentRecord | null>;
  upsert(prId: string, record: PrIntentUpsert): Promise<PrIntentRecord>;
  pullInWorkspace(workspaceId: string, prId: string): Promise<boolean>;
  getPullContext(workspaceId: string, prId: string): Promise<IntentPullContext | null>;
}

export interface IntentServiceDeps {
  repository: IntentStore;
  getGitHub: () => Promise<GitHubClient>;
  getLlmForFeature: GetLlmForFeature;
  git: Pick<GitClient, 'clonePathFor'>;
  readDoc: ReadDoc;
}

const NOOP_LOGGER: Logger = { info() {}, warn() {}, error() {}, debug() {} };

const clampText = (s: string, max: number) => s.trim().slice(0, max);

function clampList(items: string[], maxItems: number, maxChars: number): string[] {
  return items
    .map((s) => clampText(s, maxChars))
    .filter((s) => s.length > 0)
    .slice(0, maxItems);
}

/**
 * Intent derivation (spec: server/specs/2026-11-29-intent-layer.md). Derives
 * "why this PR exists" with one structured call and persists it. Concurrent
 * derivations of one PR share a single in-flight promise (per process).
 */
export class IntentService {
  private inflight = new Map<string, Promise<PrIntentRecord>>();

  constructor(private deps: IntentServiceDeps) {}

  /** Stored intent for a PR in the workspace, or `null`; 404 when the PR is not in the workspace. */
  async get(workspaceId: string, prId: string): Promise<PrIntentRecord | null> {
    if (!(await this.deps.repository.pullInWorkspace(workspaceId, prId))) {
      throw new NotFoundError('Pull request not found');
    }
    return this.deps.repository.get(prId);
  }

  derive(
    workspaceId: string,
    prId: string,
    opts: { force?: boolean } = {},
    log: Logger = NOOP_LOGGER,
  ): Promise<PrIntentRecord> {
    // Keyed by workspace too, so a caller can never join another workspace's derivation.
    const key = `${workspaceId}:${prId}`;
    const running = this.inflight.get(key);
    if (running) {
      log.info({ prId }, 'intent: joined in-flight derivation');
      return running;
    }
    const promise = this.run(workspaceId, prId, opts.force === true, log).finally(() => {
      this.inflight.delete(key);
    });
    this.inflight.set(key, promise);
    return promise;
  }

  // ---- internals ------------------------------------------------------------

  private async run(
    workspaceId: string,
    prId: string,
    force: boolean,
    log: Logger,
  ): Promise<PrIntentRecord> {
    const { repository } = this.deps;
    if (!(await repository.pullInWorkspace(workspaceId, prId))) {
      throw new NotFoundError('Pull request not found');
    }

    if (!force) {
      const stored = await repository.get(prId);
      if (stored) {
        log.info({ prId }, 'intent: reused stored');
        return stored;
      }
    }

    // Only a real derivation needs the heavy context (patches, commits).
    const ctx = await repository.getPullContext(workspaceId, prId);
    if (!ctx) throw new NotFoundError('Pull request not found');

    const startedAt = Date.now();
    try {
      return await this.derive_(workspaceId, prId, force, ctx, startedAt, log);
    } catch (err) {
      log.error(
        { prId, errorName: (err as Error)?.name, code: err instanceof AppError ? err.code : undefined },
        'intent: derivation failed',
      );
      throw err;
    }
  }

  private async derive_(
    workspaceId: string,
    prId: string,
    force: boolean,
    ctx: IntentPullContext,
    startedAt: number,
    log: Logger,
  ): Promise<PrIntentRecord> {
    const { pull, repo, files, commits } = ctx;
    const repoRef: RepoRef = { owner: repo.owner, name: repo.name };
    const body = pull.body ?? '';

    // Resolve the model first: a missing key fails before any GitHub or disk work.
    const { llm, model, provider } = await this.deps.getLlmForFeature(workspaceId, INTENT_FEATURE);

    // ---- sources -------------------------------------------------------------
    const sources: IntentSource[] = [
      { kind: 'title', ref: 'title', status: 'used' },
      {
        kind: 'body',
        ref: 'body',
        status: !body.trim() ? 'missing' : body.length > MAX_BODY_CHARS ? 'truncated' : 'used',
      },
      { kind: 'branch', ref: 'branch', status: 'used' },
      { kind: 'commits', ref: 'commits', status: commits.length === 0 ? 'missing' : commits.length > MAX_COMMITS ? 'truncated' : 'used' },
      { kind: 'files', ref: 'files', status: files.length === 0 ? 'missing' : files.length > MAX_PATHS ? 'truncated' : 'used' },
    ];

    const issues: Array<{ number: number; text: string }> = [];
    const [issueRef] = extractIssueRefs(body, repo.fullName, pull.number);
    if (issueRef !== undefined) {
      try {
        const gh = await this.deps.getGitHub();
        const issue = await gh.getIssue(repoRef, issueRef);
        const text = `${issue.title}\n\n${issue.body ?? ''}`.trim();
        issues.push({ number: issueRef, text });
        sources.push({
          kind: 'issue',
          ref: `#${issueRef}`,
          status: text.length > MAX_ISSUE_CHARS ? 'truncated' : 'used',
        });
      } catch (err) {
        // Best effort: offline, no token, missing issue... never fails the derivation.
        log.warn(
          { prId, issue: issueRef, errorName: (err as Error)?.name },
          'intent: linked issue not fetched',
        );
        sources.push({ kind: 'issue', ref: `#${issueRef}`, status: 'unfetched' });
      }
    }

    const docs: Array<{ path: string; text: string }> = [];
    const missingDocs: string[] = [];
    const docRefs = extractDocRefs(body, repo.fullName);
    if (docRefs.length > 0) {
      const clonePath = this.safeClonePath(repoRef);
      for (const rel of docRefs) {
        let text: string | null = null;
        if (clonePath) {
          try {
            text = await this.deps.readDoc(clonePath, rel, { maxBytes: MAX_DOC_BYTES });
          } catch {
            text = null;
          }
        }
        if (text !== null && !text.trim()) text = null;
        if (text === null) {
          const file = files.find((f) => f.path === rel);
          text = newFileFromPatch(file?.patch);
        }
        // An empty/whitespace-only doc carries no intent: treat as missing so it cannot raise the ceiling.
        if (text !== null && !text.trim()) text = null;
        if (text === null) {
          missingDocs.push(rel);
          sources.push({ kind: 'doc', ref: rel, status: 'missing' });
        } else {
          docs.push({ path: rel, text });
          sources.push({
            kind: 'doc',
            ref: rel,
            status: text.length > MAX_DOC_CHARS ? 'truncated' : 'used',
          });
        }
      }
    }
    if (missingDocs.length > 0) {
      log.warn({ prId, skippedDocs: missingDocs }, 'intent: doc references not readable');
    }

    // External links are never fetched: record the host only.
    const externalHosts = extractExternalHosts(body, repo.fullName);
    for (const host of externalHosts) {
      sources.push({ kind: 'external', ref: host, status: 'unfetched' });
    }

    const ceiling = confidenceCeiling({
      substantiveBody: isSubstantiveBody(body),
      issueUsed: issues.length > 0,
      docUsed: docs.length > 0,
      externalUnfetched: externalHosts.length > 0,
    });

    // ---- classify ------------------------------------------------------------
    const system = await renderPrompt('intent.system.md', {
      max_scope_items: String(MAX_SCOPE_ITEMS),
      max_risk_areas: String(MAX_RISK_AREAS),
    });
    const userMessage = buildClassifierInput({
      title: pull.title,
      branch: pull.branch,
      base: pull.base,
      body,
      issues,
      docs,
      commitMessages: commits.map((c) => c.message),
      paths: files.map((f) => f.path),
      externalHosts,
    });

    const result = await llm.completeStructured({
      model,
      schema: IntentClassificationOutput,
      schemaName: 'IntentClassification',
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: userMessage },
      ],
      sessionId: `${repo.owner}/${repo.name}#${pull.number}:intent`,
    });

    // ---- clamp + confidence --------------------------------------------------
    const out = result.data;
    const intent = clampText(out.intent, MAX_INTENT_CHARS);
    const inScope = clampList(out.in_scope, MAX_SCOPE_ITEMS, MAX_SCOPE_ITEM_CHARS);
    const outOfScope = clampList(out.out_of_scope, MAX_SCOPE_ITEMS, MAX_SCOPE_ITEM_CHARS);
    const riskAreas = clampList(out.risk_areas, MAX_RISK_AREAS, MAX_RISK_AREA_CHARS);
    if (!intent) throw new ExternalServiceError('Model returned an empty intent');
    const clamped =
      intent !== out.intent.trim() ||
      inScope.length !== out.in_scope.length ||
      outOfScope.length !== out.out_of_scope.length ||
      riskAreas.length !== out.risk_areas.length ||
      [...inScope, ...outOfScope, ...riskAreas].join('\n') !==
        [...out.in_scope, ...out.out_of_scope, ...out.risk_areas].map((s) => s.trim()).join('\n');
    if (clamped) log.warn({ prId }, 'intent: model output clamped');

    const modelConfidence: IntentConfidence = out.confidence;
    const confidence = minConfidence(ceiling, modelConfidence);

    // Defensive: the contract caps `ref`; never store a source that would break serialization.
    const storedSources = sources.filter((s) => s.ref.length <= MAX_SOURCE_REF_CHARS);

    const record = await this.deps.repository.upsert(prId, {
      intent,
      in_scope: inScope,
      out_of_scope: outOfScope,
      risk_areas: riskAreas,
      confidence,
      sources: storedSources,
      model: result.model,
      tokens_in: result.tokensIn,
      tokens_out: result.tokensOut,
      cost_usd: result.costUsd ?? null,
      head_sha: pull.headSha,
    });

    log.info(
      {
        prId,
        provider,
        model: result.model,
        tokensIn: result.tokensIn,
        tokensOut: result.tokensOut,
        costUsd: result.costUsd,
        confidence,
        ceiling,
        modelConfidence,
        sources: sources.map((s) => ({ kind: s.kind, status: s.status, ref: s.ref })),
        durationMs: Date.now() - startedAt,
        force,
      },
      'intent: derived',
    );
    return record;
  }

  private safeClonePath(repo: RepoRef): string | null {
    try {
      return this.deps.git.clonePathFor(repo);
    } catch {
      return null;
    }
  }
}
