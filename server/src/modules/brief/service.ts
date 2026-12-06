import {
  BriefModelOutput,
  type BriefInputReason,
  type PrBriefResponse,
} from '@devdigest/shared';
import {
  ConfigError,
  ExternalServiceError,
  NotFoundError,
} from '../../platform/errors.js';
import { renderPrompt } from '../../platform/prompts.js';
import { TimeoutError, withTimeout } from '../../platform/resilience.js';
import {
  BRIEF_FEATURE,
  BUDGET_DOC_TOKENS,
  GENERATION_TIMEOUT_MS,
  MAX_FOCUS_ITEMS,
  MAX_OUTPUT_TOKENS,
  MAX_RISKS,
  MAX_SUMMARY_CHARS,
} from './constants.js';
import { groundBrief } from './grounding.js';
import { isBriefStale, toRecord } from './helpers.js';
import { buildBriefUserMessage, type BriefPromptInput } from './prompt-input.js';
import { newSideChangedRanges, type Range } from './ranges.js';
import { estimateTokens } from './text.js';
import type { BriefLogger, BriefPull, BriefServiceDeps } from './types.js';

const NOOP_LOGGER: BriefLogger = { info() {}, warn() {} };

type Outcome = 'ok' | 'invalid_output' | 'timeout' | 'error' | 'config_error';

/** What the single 'brief: generation' log line reports; filled in as the run progresses. */
interface Telemetry {
  model: string | null;
  tokensIn: number | null;
  tokensOut: number | null;
  costUsd: number | null;
  /** `null` when the call threw and the error does not expose an attempt count. */
  attempts: number | null;
}

/**
 * PR Brief (spec: server/specs/2026-12-06-pr-brief.md). One structured call per generation,
 * the only write is the final upsert. Concurrent generations of one PR share one promise.
 */
export class BriefService {
  private inflight = new Map<string, Promise<PrBriefResponse>>();

  constructor(private deps: BriefServiceDeps) {}

  /** Pure read: the stored brief (or null) and whether the PR head moved since. No LLM/GitHub/git. */
  async get(
    workspaceId: string,
    prId: string,
    log: BriefLogger = NOOP_LOGGER,
  ): Promise<PrBriefResponse> {
    const pull = await this.deps.store.pullHead(workspaceId, prId);
    if (!pull) throw new NotFoundError('Pull request not found');
    const stored = await this.deps.store.get(prId);
    if (stored.invalid) log.warn({ prId }, 'brief: stored record failed validation, ignoring it');
    const brief = stored.record;
    return { brief, stale: brief ? isBriefStale(brief.head_sha, pull.headSha) : false };
  }

  generate(
    workspaceId: string,
    prId: string,
    log: BriefLogger = NOOP_LOGGER,
  ): Promise<PrBriefResponse> {
    // Keyed by workspace too, so a caller can never join another workspace's generation.
    const key = `${workspaceId}:${prId}`;
    const running = this.inflight.get(key);
    if (running) {
      log.info({ prId }, 'brief: joined in-flight generation');
      return running;
    }
    // Cleared on success AND failure, so a failed generation never blocks a retry.
    const promise = this.run(workspaceId, prId, log).finally(() => {
      this.inflight.delete(key);
    });
    this.inflight.set(key, promise);
    return promise;
  }

  // ---- internals ------------------------------------------------------------

  private async run(workspaceId: string, prId: string, log: BriefLogger): Promise<PrBriefResponse> {
    // Unknown PR / foreign workspace: 404 before any model resolution (AC-46).
    const pull = await this.deps.store.pullForBrief(workspaceId, prId);
    if (!pull) throw new NotFoundError('Pull request not found');

    const startedAt = Date.now();
    const tel: Telemetry = { model: null, tokensIn: null, tokensOut: null, costUsd: null, attempts: 0 };
    try {
      const brief = await this.generateOnce(workspaceId, prId, pull, tel);
      this.logGeneration(log, prId, tel, startedAt, 'ok');
      return { brief, stale: false };
    } catch (err) {
      if (tel.attempts === 0 && tel.model !== null) tel.attempts = attemptsOf(err);
      this.logGeneration(log, prId, tel, startedAt, outcomeOf(err));
      throw err;
    }
  }

  private async generateOnce(
    workspaceId: string,
    prId: string,
    pull: BriefPull,
    tel: Telemetry,
  ): Promise<NonNullable<PrBriefResponse['brief']>> {
    const d = this.deps;

    // Model first: a missing key fails before any other work (AC-28/34). No call, no write.
    let resolved: Awaited<ReturnType<typeof d.getLlmForFeature>>;
    try {
      resolved = await d.getLlmForFeature(workspaceId, BRIEF_FEATURE);
    } catch (err) {
      if (err instanceof ConfigError) {
        throw new ConfigError(`Risk Brief model is not available: ${err.message}`);
      }
      throw err;
    }
    const { llm, model } = resolved;
    tel.model = model;

    // ---- inputs, each failure-tolerant ---------------------------------------
    const intent = await d.intent.get(prId).catch(() => null);
    const blast = await this.readBlast(workspaceId, prId);
    const documents = await this.readDocs(workspaceId, pull.repoId);

    const changed = new Map<string, Range[] | null>();
    const files: BriefPromptInput['files'] = pull.files.map((f) => {
      const ranges = newSideChangedRanges(f.patch);
      changed.set(f.path, ranges);
      return {
        path: f.path,
        additions: f.additions,
        deletions: f.deletions,
        role: d.classifyRole(f.path),
        ranges,
      };
    });
    // Patches are not read past this point: the prompt input type has no patch field.

    const system = await renderPrompt('brief.system.md', {
      max_summary_chars: String(MAX_SUMMARY_CHARS),
      max_risks: String(MAX_RISKS),
      max_focus: String(MAX_FOCUS_ITEMS),
    });
    const message = buildBriefUserMessage(
      {
        title: pull.title,
        description: pull.body,
        intent: intent && {
          intent: intent.intent,
          in_scope: intent.in_scope,
          out_of_scope: intent.out_of_scope,
        },
        blast,
        documents,
        files,
      },
      { systemTokens: estimateTokens(system) },
    );

    // `withTimeout` only races the promise: it does NOT abort the underlying request, which may
    // keep running (and be billed) after we give up. `timeoutMs` bounds each adapter attempt.
    const result = await withTimeout(
      llm.completeStructured({
        model,
        schema: BriefModelOutput,
        schemaName: 'PrBrief',
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: message.text },
        ],
        maxTokens: MAX_OUTPUT_TOKENS,
        timeoutMs: GENERATION_TIMEOUT_MS,
        sessionId: `${pull.repoFullName}#${pull.number}:brief`,
      }),
      GENERATION_TIMEOUT_MS,
    );
    tel.tokensIn = result.tokensIn;
    tel.tokensOut = result.tokensOut;
    tel.costUsd = result.costUsd; // null stays null: unknown is never 0
    tel.attempts = result.attempts;

    const grounded = groundBrief(result.data, { changed, callerLines: message.callerLines });
    const record = toRecord(grounded, {
      inputs: message.inputs,
      headSha: pull.headSha,
      model,
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      costUsd: result.costUsd,
      generatedAt: d.now().toISOString(),
    });
    await d.store.upsert(prId, record); // the only write
    return record;
  }

  private async readBlast(workspaceId: string, prId: string): Promise<BriefPromptInput['blast']> {
    try {
      const radius = await this.deps.blast.get(workspaceId, prId, NOOP_LOGGER);
      if (!radius.degraded) return { state: 'ok', data: radius };
      const reason = (radius.reason ?? 'no_data') as BriefInputReason;
      if (reason === 'index_partial') return { state: 'partial', reason, data: radius };
      return { state: 'missing', reason, data: null };
    } catch {
      return { state: 'missing', reason: 'unavailable', data: null };
    }
  }

  private async readDocs(workspaceId: string, repoId: string): Promise<BriefPromptInput['documents']> {
    try {
      const r = await this.deps.docs.resolveForWorkspace({
        workspaceId,
        repoId,
        maxTotalTokens: BUDGET_DOC_TOKENS,
      });
      if (r.attachedCount === 0) return { docs: [], missing: 'none_attached', truncated: false };
      if (r.docs.length === 0 && r.skipped.length > 0 && r.skipped.every((s) => s.reason === 'no_clone')) {
        return { docs: [], missing: 'no_clone', truncated: false };
      }
      return {
        docs: r.docs.map((x) => ({ path: x.path, content: x.content })),
        missing: null,
        truncated: r.docs.some((x) => x.truncated) || r.skipped.some((s) => s.reason === 'total_limit'),
      };
    } catch {
      return { docs: [], missing: 'none_attached', truncated: false };
    }
  }

  /** Exactly one line per generation. No prompt text, no key. */
  private logGeneration(
    log: BriefLogger,
    prId: string,
    tel: Telemetry,
    startedAt: number,
    outcome: Outcome,
  ): void {
    const payload = {
      prId,
      model: tel.model,
      tokensIn: tel.tokensIn,
      tokensOut: tel.tokensOut,
      costUsd: tel.costUsd ?? 'unknown',
      durationMs: Date.now() - startedAt,
      attempts: tel.attempts,
      outcome,
    };
    if (outcome === 'ok') log.info(payload, 'brief: generation');
    else log.warn(payload, 'brief: generation');
  }
}

function outcomeOf(err: unknown): Outcome {
  if (err instanceof TimeoutError) return 'timeout';
  if (err instanceof ConfigError) return 'config_error';
  if (err instanceof ExternalServiceError) return 'invalid_output';
  return 'error';
}

/** The adapter does not attach an attempt count to its errors; `null` = unknown. */
function attemptsOf(err: unknown): number | null {
  const n = (err as { attempts?: unknown } | null)?.attempts;
  return typeof n === 'number' ? n : null;
}
