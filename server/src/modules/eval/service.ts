import type {
  EvalAgentSummary,
  EvalCase,
  EvalCaseCreateBody,
  EvalCaseDraft,
  EvalCaseList,
  EvalCaseResult,
  EvalCaseUpdateBody,
  EvalConfigSnapshot,
  EvalDashboard,
  EvalPromoteResult,
  EvalRunComparison,
  EvalRunDetail,
  EvalRunSummary,
  EvalRunWithConfig,
  Finding,
} from '@devdigest/shared';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.js';
import {
  EVAL_DASHBOARD_RECENT_RUNS,
  EVAL_DEFAULT_DAYS,
  EVAL_MAX_CASES_PER_RUN,
  EVAL_TREND_POINTS,
} from './constants.js';
import { draftFromFinding } from './helpers.js';
import { compareSkills, isSameConfig, metricDeltas, regressions, skillDrift } from './scoring.js';
import type { EvalCaseExecutor, EvalRunRunner } from './run-executor.js';
import type {
  AgentPromoter,
  DiffParser,
  EvalAgent,
  EvalLlmFactory,
  EvalLogger,
  EvalStore,
  SkillsResolver,
} from './types.js';

/**
 * Eval service (SPEC-03). Application ring: narrow deps wired in `routes.ts`,
 * no Container, no Drizzle. Every method resolves the agent as
 * (workspace, agent) FIRST, so a foreign or unknown agent is a 404 before any
 * model call (AC-51).
 */

export interface EvalServiceDeps {
  store: EvalStore;
  skills: SkillsResolver;
  agentPromoter: AgentPromoter;
  llm: EvalLlmFactory;
  parseDiff: DiffParser;
  caseExecutor: Pick<EvalCaseExecutor, 'executeCase'>;
  runner: Pick<EvalRunRunner, 'execute'>;
  now: () => Date;
}

/** A ConflictError (409) / ValidationError (422) carrying a specific machine code. */
function conflict(code: string, message: string, details?: unknown): ConflictError {
  const err = new ConflictError(message, details);
  (err as { code: string }).code = code;
  return err;
}

function invalid(code: string, message: string, details?: unknown): ValidationError {
  const err = new ValidationError(message, details);
  (err as { code: string }).code = code;
  return err;
}

const DAY_MS = 86_400_000;

export class EvalService {
  constructor(private readonly deps: EvalServiceDeps) {}

  // ================================================================ helpers

  private async requireAgent(ws: string, agentId: string): Promise<EvalAgent> {
    const agent = await this.deps.store.getAgent(ws, agentId);
    if (!agent) throw new NotFoundError('Agent not found');
    return agent;
  }

  /** A diff must parse to at least one file with at least one hunk (A5). */
  private assertDiffUsable(diff: string): void {
    let ok = false;
    try {
      ok = this.deps.parseDiff(diff).files.some((f) => f.hunks.length > 0);
    } catch {
      ok = false;
    }
    if (!ok) {
      throw invalid(
        'eval_invalid_diff',
        'The diff has no file with a hunk; paste a unified diff that starts with "diff --git" and contains "@@" hunks',
      );
    }
  }

  private async currentSkills(agentId: string) {
    return this.deps.skills.resolve(agentId);
  }

  // ================================================================ cases

  async listCases(ws: string, agentId: string): Promise<EvalCaseList> {
    await this.requireAgent(ws, agentId);
    const [cases, dataset_version] = await Promise.all([
      this.deps.store.listCases(ws, agentId),
      this.deps.store.datasetVersion(ws, agentId),
    ]);
    return { dataset_version, cases };
  }

  async getCase(ws: string, agentId: string, caseId: string): Promise<EvalCase> {
    await this.requireAgent(ws, agentId);
    const found = await this.deps.store.getCase(ws, agentId, caseId);
    if (!found) throw new NotFoundError('Eval case not found');
    return found;
  }

  async createCase(ws: string, agentId: string, body: EvalCaseCreateBody): Promise<EvalCase> {
    await this.requireAgent(ws, agentId);
    const sourceFindingId = body.source_finding_id ?? null;
    if (sourceFindingId) {
      const source = await this.deps.store.findingDraftSource(ws, sourceFindingId);
      if (!source) throw new NotFoundError('Finding not found');
      if (await this.deps.store.getCaseBySourceFinding(ws, sourceFindingId)) {
        throw conflict('eval_case_exists_for_finding', 'This finding already has an eval case');
      }
    }
    this.assertDiffUsable(body.inputs.diff);
    return this.deps.store.createCase(ws, {
      agentId,
      name: body.name,
      draft: body.draft ?? false,
      sourceFindingId,
      inputs: body.inputs,
      expectations: body.expectations,
    });
  }

  async updateCase(ws: string, agentId: string, caseId: string, body: EvalCaseUpdateBody): Promise<EvalCase> {
    await this.requireAgent(ws, agentId);
    if (!(await this.deps.store.getCase(ws, agentId, caseId))) throw new NotFoundError('Eval case not found');
    this.assertDiffUsable(body.inputs.diff);
    // `last_result` is kept on edit: the status shows the most recent result (AC-56),
    // which stays readable until the case is run again.
    const updated = await this.deps.store.updateCase(ws, agentId, caseId, {
      name: body.name,
      inputs: body.inputs,
      expectations: body.expectations,
    });
    if (!updated) throw new NotFoundError('Eval case not found');
    return updated;
  }

  async deleteCase(ws: string, agentId: string, caseId: string): Promise<void> {
    await this.requireAgent(ws, agentId);
    if (!(await this.deps.store.deleteCase(ws, agentId, caseId))) throw new NotFoundError('Eval case not found');
  }

  async confirmCase(ws: string, agentId: string, caseId: string): Promise<EvalCase> {
    await this.requireAgent(ws, agentId);
    const confirmed = await this.deps.store.confirmCase(ws, agentId, caseId);
    if (!confirmed) throw new NotFoundError('Eval case not found');
    return confirmed;
  }

  /** Read-only (D12): never writes. */
  async draftFromFinding(ws: string, findingId: string): Promise<EvalCaseDraft> {
    const source = await this.deps.store.findingDraftSource(ws, findingId);
    if (!source) throw new NotFoundError('Finding not found');
    const unknownAgent = () =>
      invalid(
        'eval_agent_unknown',
        'The agent that produced this finding is unknown, so a case cannot be created from it',
      );
    if (!source.agentId) throw unknownAgent();
    const agent = await this.deps.store.getAgent(ws, source.agentId);
    if (!agent) throw unknownAgent();

    const existing = await this.deps.store.getCaseBySourceFinding(ws, findingId);
    if (existing) {
      return { agent: { id: agent.id, name: agent.name }, existing_case: existing, draft: null, missing_patch: false };
    }
    const built = draftFromFinding({
      finding: {
        ...source.finding,
        severity: source.finding.severity as Finding['severity'],
        category: source.finding.category as Finding['category'],
      },
      patch: source.patch,
      pr: source.pr,
    });
    if (!built) {
      throw invalid('eval_finding_not_judged', 'Accept or dismiss the finding first, then turn it into an eval case');
    }
    const { missing_patch, ...draft } = built;
    return { agent: { id: agent.id, name: agent.name }, existing_case: null, draft, missing_patch };
  }

  // ================================================================ runs

  /** Single-case run (AC-19, AC-21, AC-88): no `eval_runs` row, result goes to the case's `last_result`. */
  async runCase(ws: string, agentId: string, caseId: string): Promise<EvalCaseResult> {
    const agent = await this.requireAgent(ws, agentId);
    const found = await this.deps.store.getCase(ws, agentId, caseId);
    if (!found) throw new NotFoundError('Eval case not found');
    if (await this.deps.store.activeRun(ws, agentId)) {
      throw conflict('eval_run_in_progress', 'An eval run of this agent is already in progress');
    }
    const llm = await this.deps.llm(agent.provider); // ConfigError propagates, nothing written
    const skills = await this.currentSkills(agent.id);
    const result = await this.deps.caseExecutor.executeCase({
      snapshot: { name: found.name, inputs: found.inputs, expectations: found.expectations },
      agentConfig: { systemPrompt: agent.systemPrompt, model: agent.model },
      skillBlocks: skills.map((s) => s.block),
      llm,
      runId: null,
    });
    await this.deps.store.setCaseLastResult(found.id, result);
    return result;
  }

  async startRun(ws: string, agentId: string, log: EvalLogger): Promise<EvalRunSummary> {
    const agent = await this.requireAgent(ws, agentId);
    const cases = await this.deps.store.listConfirmedCases(ws, agentId);
    if (cases.length === 0) throw invalid('eval_no_cases', 'This agent has no confirmed eval cases, so there is nothing to run');
    if (cases.length > EVAL_MAX_CASES_PER_RUN) {
      throw invalid(
        'eval_too_many_cases',
        `A run takes at most ${EVAL_MAX_CASES_PER_RUN} cases; reduce the set to ${EVAL_MAX_CASES_PER_RUN} or fewer`,
        { max: EVAL_MAX_CASES_PER_RUN, confirmed: cases.length },
      );
    }
    if (await this.deps.store.activeRun(ws, agentId)) {
      throw conflict('eval_run_in_progress', 'An eval run of this agent is already in progress');
    }
    const llm = await this.deps.llm(agent.provider); // ConfigError propagates before anything is written
    const skills = await this.currentSkills(agent.id);
    const datasetVersion = await this.deps.store.datasetVersion(ws, agentId);
    const config: EvalConfigSnapshot = {
      config_version: agent.version,
      provider: agent.provider,
      model: agent.model,
      system_prompt: agent.systemPrompt,
      skills: skills.map((s) => s.ref),
    };
    const run = await this.deps.store.createRun(ws, {
      agentId,
      config,
      datasetVersion,
      startedAt: this.deps.now(),
      cases: cases.map((c) => ({
        caseId: c.id,
        snapshot: { name: c.name, inputs: c.inputs, expectations: c.expectations },
      })),
    });
    void this.deps.runner
      .execute({
        runId: run.id,
        agentConfig: { systemPrompt: agent.systemPrompt, model: agent.model },
        skillBlocks: skills.map((s) => s.block),
        llm,
      })
      .catch((err: unknown) => {
        log.warn({ runId: run.id, err: (err as Error).message }, 'eval: background run crashed');
      });
    return run;
  }

  async getRun(ws: string, agentId: string, runId: string): Promise<EvalRunDetail> {
    await this.requireAgent(ws, agentId);
    const run = await this.deps.store.getRun(ws, runId);
    if (!run || run.agent_id !== agentId) throw new NotFoundError('Eval run not found');
    return run;
  }

  // ================================================================ summary, dashboard

  async summary(ws: string, agentId: string, days: '7' | '30' | '90' | undefined): Promise<EvalAgentSummary> {
    const agent = await this.requireAgent(ws, agentId);
    const period = days ? Number(days) : EVAL_DEFAULT_DAYS;
    const since = new Date(this.deps.now().getTime() - period * DAY_MS);
    const [cases, datasetVersion, completed, active, runs] = await Promise.all([
      this.deps.store.listCases(ws, agentId),
      this.deps.store.datasetVersion(ws, agentId),
      this.deps.store.latestCompletedRuns(ws, agentId, 2),
      this.deps.store.activeRun(ws, agentId),
      this.deps.store.listRuns(ws, agentId, since),
    ]);
    const latest = completed[0] ?? null;
    const previous = completed[1] ?? null;
    return {
      agent: { id: agent.id, name: agent.name, provider: agent.provider, model: agent.model, version: agent.version },
      dataset_version: datasetVersion,
      cases_total: cases.length,
      confirmed_cases: cases.filter((c) => !c.draft).length,
      latest,
      previous,
      deltas: latest && previous ? metricDeltas(latest.metrics, previous.metrics) : null,
      regressions: regressions(latest, previous),
      active_run: active ?? null,
      estimated_cost_usd: latest?.cost_usd ?? null,
      runs,
    };
  }

  /**
   * Cards: agents with at least one case (drafts included), latest COMPLETED run.
   * Recent runs: any status (a running or failed run is still a run the user
   * started), newest first.
   */
  async dashboard(ws: string): Promise<EvalDashboard> {
    const [rows, recent] = await Promise.all([
      this.deps.store.dashboardAgents(ws),
      this.deps.store.recentRuns(ws, EVAL_DASHBOARD_RECENT_RUNS),
    ]);
    const trend = await this.deps.store.trend(
      ws,
      rows.map((r) => r.id),
      EVAL_TREND_POINTS,
    );
    return {
      agents: rows.map((r) => ({
        agent_id: r.id,
        name: r.name,
        provider: r.provider,
        model: r.model,
        cases_total: r.casesTotal,
        latest: r.latest,
        trend: trend.get(r.id) ?? [],
      })),
      recent_runs: recent,
    };
  }

  // ================================================================ compare, promote

  async compare(ws: string, agentId: string, a: string, b: string): Promise<EvalRunComparison> {
    const agent = await this.requireAgent(ws, agentId);
    const [ra, rb] = await Promise.all([this.deps.store.getRun(ws, a), this.deps.store.getRun(ws, b)]);
    if (!ra || ra.agent_id !== agentId || !rb || rb.agent_id !== agentId) throw new NotFoundError('Eval run not found');
    // Older run is "old"; equal start times keep the caller's order (b is newer).
    const [older, newer] = Date.parse(ra.started_at) <= Date.parse(rb.started_at) ? [ra, rb] : [rb, ra];
    const withConfig = (r: EvalRunDetail): EvalRunWithConfig => {
      const { config, results: _results, ...run } = r;
      return { run, config };
    };
    const oldRun = withConfig(older);
    const newRun = withConfig(newer);

    const snapshotSkills = newRun.config.skills;
    const [current, currentVersions] = await Promise.all([
      this.currentSkills(agent.id),
      snapshotSkills && snapshotSkills.length > 0
        ? this.deps.store.skillVersions(
            ws,
            snapshotSkills.map((s) => s.id),
          )
        : Promise.resolve([]),
    ]);
    const cost =
      oldRun.run.cost_usd !== null && newRun.run.cost_usd !== null ? newRun.run.cost_usd - oldRun.run.cost_usd : null;
    return {
      old: oldRun,
      new: newRun,
      deltas: { ...metricDeltas(newRun.run.metrics, oldRun.run.metrics), cost_usd: cost },
      provider_changed: oldRun.config.provider !== newRun.config.provider,
      model_changed: oldRun.config.model !== newRun.config.model,
      skill_changes: compareSkills(oldRun.config.skills, newRun.config.skills),
      dataset_mismatch: oldRun.run.dataset_version !== newRun.run.dataset_version,
      promote: {
        run_id: newRun.run.id,
        config_version: newRun.config.config_version,
        is_current_config: isSameConfig(newRun.config, {
          provider: agent.provider,
          model: agent.model,
          system_prompt: agent.systemPrompt,
          skills: current.map((s) => s.ref),
        }),
        skills_recorded: snapshotSkills !== null,
        skill_drift: skillDrift(snapshotSkills, currentVersions),
      },
    };
  }

  async promote(ws: string, agentId: string, runId: string): Promise<EvalPromoteResult> {
    const agent = await this.requireAgent(ws, agentId);
    const run = await this.deps.store.getRun(ws, runId);
    if (!run || run.agent_id !== agentId) throw new NotFoundError('Eval run not found');
    if (run.status !== 'completed') {
      throw conflict('eval_run_not_completed', 'Only a completed run can be promoted');
    }
    const current = await this.currentSkills(agent.id);
    const snapshot = run.config;
    if (
      isSameConfig(snapshot, {
        provider: agent.provider,
        model: agent.model,
        system_prompt: agent.systemPrompt,
        skills: current.map((s) => s.ref),
      })
    ) {
      throw conflict('eval_already_current', 'This run already used the current configuration');
    }
    const promoted = await this.deps.agentPromoter.promote(ws, agentId, {
      provider: snapshot.provider,
      model: snapshot.model,
      systemPrompt: snapshot.system_prompt,
      skillIds: snapshot.skills?.map((s) => s.id) ?? null,
    });
    if (!promoted) throw new NotFoundError('Agent not found');
    return {
      agent_id: agentId,
      version: promoted.version,
      skills_kept_current: snapshot.skills === null,
      skipped_skills: promoted.skippedSkillIds,
    };
  }
}
