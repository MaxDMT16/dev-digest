import type { Finding, GroundingRejection, ModelCallTrace, PromptAssembly, PromptBlockTokens } from '@devdigest/shared';
import type { ModelCallUsage } from '@devdigest/reviewer-core';

/** Rough input-token estimate: utf8 bytes / 4 (same rule as project-context). */
const TOKEN_ESTIMATE_BYTES_PER_TOKEN = 4;
const ESTIMATE_METHOD = 'utf8_bytes_div_4';

const encoder = new TextEncoder();

/** `null` for an absent block; never 0 for "missing". */
export function estimateTokens(text: string | null | undefined): number | null {
  if (text == null) return null;
  return Math.ceil(encoder.encode(text).length / TOKEN_ESTIMATE_BYTES_PER_TOKEN);
}

/**
 * Estimated input tokens per prompt block. `assembly.user` is the whole user
 * message, so `diff_and_task` is what remains after the user-side blocks.
 */
export function promptBlockTokens(assembly: PromptAssembly): PromptBlockTokens {
  const system = estimateTokens(assembly.system);
  const skills = estimateTokens(assembly.skills);
  const memory = estimateTokens(assembly.memory);
  const specs = estimateTokens(assembly.specs);
  const callers = estimateTokens(assembly.callers);
  const repo_map = estimateTokens(assembly.repo_map);
  const pr_description = estimateTokens(assembly.pr_description);
  const intent = estimateTokens(assembly.intent);
  const user_total = estimateTokens(assembly.user);
  const userSide = [pr_description, intent, skills, memory, repo_map, specs, callers].reduce<number>(
    (sum, n) => sum + (n ?? 0),
    0,
  );
  const diff_and_task = user_total === null ? null : Math.max(0, user_total - userSide);
  return {
    system,
    skills,
    memory,
    specs,
    callers,
    repo_map,
    pr_description,
    intent,
    diff_and_task,
    user_total,
    method: ESTIMATE_METHOD,
  };
}

/** Map engine calls to the trace shape; unknown cost stays null (never 0). */
export function modelCallsTrace(calls: readonly ModelCallUsage[]): ModelCallTrace[] {
  return calls.map((c) => ({
    label: c.label,
    model: c.model,
    tokens_in: c.tokensIn,
    tokens_out: c.tokensOut,
    cost_usd: c.costUsd,
    ms: Math.round(c.ms),
  }));
}

export function groundingRejectedTrace(
  dropped: readonly { finding: Pick<Finding, 'title' | 'file' | 'start_line' | 'end_line'>; reason: string }[],
): GroundingRejection[] {
  return dropped.map((d) => ({
    title: d.finding.title,
    file: d.finding.file,
    start_line: d.finding.start_line ?? null,
    end_line: d.finding.end_line ?? null,
    reason: d.reason,
  }));
}
