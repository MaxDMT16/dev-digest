import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { LLMProvider, GitHubReviewPayload, CiResultArtifact, CiPostAs } from '@devdigest/shared';
import {
  reviewPullRequest,
  parseUnifiedDiff,
  gateTriggered,
  countBlockers,
} from '@devdigest/reviewer-core';
import { loadManifest } from './manifest.js';
import { loadSkillBodies } from './skills.js';
import { loadMemory } from './memory.js';
import { resolvePrContext, type CiEnv } from './context.js';
import { stripIgnoredFiles } from './diff.js';
import { fetchPrDiff, type FetchLike } from './github.js';
import { buildResultArtifact, assertArtifactHasNoCredentials, CredentialError } from './artifact.js';
import { buildPayload, assertPayloadHasNoCredentials, publish } from './post.js';
import { withCiRule } from './ci-rules.js';
import { runnerVersion } from './version.js';
import { RunnerError } from './errors.js';

/**
 * `runCi` is the runner's single orchestration entry point. It mirrors the
 * pipeline a local studio review runs (assemblePrompt/wrapUntrusted ->
 * completeStructured -> groundFindings, all INSIDE `reviewPullRequest`): this
 * file never re-implements any of that. It resolves CI-specific inputs
 * (manifest, skills, memory, diff, PR context), hands them to the same
 * engine, then turns the grounded result into an artifact and GitHub writes.
 *
 * Deterministic gate: the review event, blocker count and exit code come from
 * `countBlockers`/`gateTriggered` + the manifest's `ci_fail_on` over the
 * GROUNDED findings, never from the model's self-reported verdict.
 *
 * Outcomes (SPEC-04 E1-E3):
 *  - success: artifact written, posted per `post_as`, exit 1 iff the gate
 *    triggered (`ci_fail_on: never` -> 0);
 *  - any hard failure (invalid manifest, missing skill, bad memory line, bad
 *    context, empty API key, diff fetch, model/provider error, credential in the
 *    artifact or post body): exit 1, nothing posted, no artifact;
 *  - post failure AFTER the artifact was written: artifact stays on disk, exit 1.
 * One top-level try/catch implements that; do not add per-stage catches that
 * post partial state.
 */

export type PostAs = CiPostAs;

export interface RunCiDeps {
  /** Directory containing `agents/` and `skills/` (checked-in `.devdigest/`). */
  devdigestDir: string;
  env: CiEnv;
  /**
   * Provider factory, called only after every pre-flight check (including the
   * empty-key check) has passed. `OpenRouterProvider` in production, a stub in tests.
   */
  createLlm: (apiKey: string) => LLMProvider;
  /** How to post the result — `'github_review' | 'pr_comment' | 'none'` (AC-24). */
  postAs: PostAs;
  /** Absolute path to write the `CiResultArtifact` JSON to. */
  resultPath: string;
  fetchImpl?: FetchLike;
  readFile?: typeof readFileSync;
  writeFile?: typeof writeFileSync;
  /** Deletes a stale artifact file (credential hit). */
  removeFile?: (path: string) => void;
  /** Reads the runner's own bundle for the version hash (tests inject bytes). */
  readBundle?: () => Buffer | string;
  now?: () => number;
  /**
   * Override diff retrieval (tests supply a fixture diff directly instead of
   * hitting the GitHub API). Defaults to `fetchPrDiff` via the GitHub REST API.
   */
  fetchDiff?: (
    ctx: { owner: string; repo: string; prNumber: number },
    token: string,
    fetchImpl: FetchLike,
  ) => Promise<string>;
}

export interface RunCiSuccess {
  exitCode: number;
  artifact: CiResultArtifact;
  posted: { kind: PostAs; payload?: GitHubReviewPayload };
  blockers: number;
  gateTriggered: boolean;
  error?: undefined;
}

export interface RunCiFailure {
  exitCode: number;
  artifact: null;
  posted: null;
  blockers?: undefined;
  gateTriggered?: undefined;
  error: string;
}

export type RunCiResult = RunCiSuccess | RunCiFailure;

export async function runCi(deps: RunCiDeps): Promise<RunCiResult> {
  const readFile = deps.readFile ?? readFileSync;
  const writeFile = deps.writeFile ?? writeFileSync;
  const removeFile = deps.removeFile ?? ((p: string) => rmSync(p, { force: true }));
  const now = deps.now ?? Date.now;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const fetchDiffImpl = deps.fetchDiff ?? fetchPrDiff;

  try {
    // 1. Load + validate the agent's OWN manifest, skills and memory before
    //    anything else uses them (AC-54, AC-130).
    const manifest = loadManifest(deps.devdigestDir, deps.env.DEVDIGEST_AGENT, { readFile });
    const skills = loadSkillBodies(deps.devdigestDir, manifest.skills, readFile);
    const memory = loadMemory(deps.devdigestDir, readFile);

    // 2. CI context (PR + run identity) and the runner version; all required.
    const ctx = resolvePrContext(deps.env, readFile);
    const version = runnerVersion(deps.readBundle);

    const githubToken = deps.env.GITHUB_TOKEN;
    if (deps.postAs !== 'none' && !githubToken) {
      throw new RunnerError(`GITHUB_TOKEN is required to post as '${deps.postAs}'`);
    }
    // Empty-key pre-check: fail before building a provider or calling a model (AC-105).
    const apiKey = deps.env.OPENROUTER_API_KEY;
    if (!apiKey) throw new RunnerError('OPENROUTER_API_KEY is not set');

    // 3. Diff, without DevDigest's own exported files.
    const rawDiff = await fetchDiffImpl(ctx, githubToken ?? '', fetchImpl);
    const diff = parseUnifiedDiff(stripIgnoredFiles(rawDiff));

    // 4. Same engine as the studio. PR title and body are untrusted: both go
    //    only inside the fenced `prDescription` (the engine caps it at 4000
    //    chars; the title comes first so the cap trims the body). The task line
    //    and the system prompt never carry PR text (AC-58, AC-59).
    const start = now();
    const outcome = await reviewPullRequest({
      systemPrompt: withCiRule(manifest.system_prompt),
      model: manifest.model,
      diff,
      llm: deps.createLlm(apiKey),
      strategy: manifest.strategy,
      skills,
      memory,
      prDescription: `Title: ${ctx.title}\n\n${ctx.body}`,
      task: `Review pull request #${ctx.prNumber}`,
    });
    const durationMs = now() - start;

    // 5. Deterministic payload/gate from GROUNDED findings + `ci_fail_on`.
    const findings = outcome.review.findings;
    const payload = buildPayload(outcome.review, { failOn: manifest.ci_fail_on, diff, title: manifest.name });
    const blockers = countBlockers(findings, manifest.ci_fail_on);
    const triggered = gateTriggered(findings, manifest.ci_fail_on);

    // 6. Build + validate, then credential-scan the artifact and the post body
    //    BEFORE writing or posting anything (AC-98, AC-109, AC-96).
    const artifact = buildResultArtifact({
      manifest,
      ctx,
      runnerVersion: version,
      findings,
      event: payload.event,
      gateTriggered: triggered,
      costUsd: outcome.costUsd,
      tokensIn: outcome.tokensIn,
      tokensOut: outcome.tokensOut,
      durationMs,
    });
    assertArtifactHasNoCredentials(artifact);
    assertPayloadHasNoCredentials(payload);

    // 7. Write the artifact before posting so a GitHub-side failure never loses
    //    the computed result (AC-107).
    writeFile(deps.resultPath, `${JSON.stringify(artifact, null, 2)}\n`);

    // 8. Post per `post_as`; `none` makes no GitHub write.
    await publish(deps.postAs, ctx, githubToken ?? '', payload, fetchImpl);

    return {
      exitCode: triggered ? 1 : 0,
      artifact,
      posted: { kind: deps.postAs, payload },
      blockers,
      gateTriggered: triggered,
    };
  } catch (err) {
    // A credential hit must leave no artifact behind (E1-E3: none, deleted).
    if (err instanceof CredentialError) {
      try {
        removeFile(deps.resultPath);
      } catch {
        // nothing more to do; the run already fails
      }
    }
    const message = err instanceof Error ? err.message : String(err);
    return { exitCode: 1, artifact: null, posted: null, error: message };
  }
}
