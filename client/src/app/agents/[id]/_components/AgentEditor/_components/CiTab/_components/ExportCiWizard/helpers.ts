/* Pure helpers of the Export to CI wizard: preview/install bodies and blockers. No React, no fetch. */
import { ApiError } from "@/lib/api";
import type { CiFile, CiInstallInput, CiMemoryEntry, CiPreview, CiPreviewInput } from "@devdigest/shared";
import type { PreviewState } from "./hooks/useWizardPreview";
import type { MemoryItem, WizardState } from "./hooks/useWizardState";

export const errorCode = (err: unknown): string | undefined => (err instanceof ApiError ? err.code : undefined);

export const errorDetail = (err: unknown, key: string): string | null => {
  if (!(err instanceof ApiError) || typeof err.details !== "object" || err.details === null) return null;
  const v = (err.details as Record<string, unknown>)[key];
  return typeof v === "string" ? v : null;
};

export const isDirty = (st: WizardState): boolean => st.workflowText !== null || st.memory !== null;

export function buildPreviewInput(st: WizardState): CiPreviewInput | null {
  if (!st.repoId || st.triggers.length === 0) return null;
  return {
    repo_id: st.repoId,
    triggers: st.triggers,
    post_as: st.postAs,
    ...(st.installationId ? { installation_id: st.installationId } : {}),
    ...(st.workflowText !== null ? { workflow: st.workflowText } : {}),
    ...(st.memory !== null ? { memory: stripIds(st.memory) } : {}),
  };
}

export const stripIds = (items: readonly MemoryItem[]): CiMemoryEntry[] =>
  items.map(({ kind, content, confidence }) => ({ kind, content, confidence }));

export const workflowFile = (p: CiPreview | undefined): CiFile | undefined => p?.files.find((f) => f.kind === "workflow");

export function buildInstallInput(st: WizardState, p: CiPreview, input: CiPreviewInput): CiInstallInput {
  return {
    ...input,
    target: "gha",
    workflow: st.workflowText ?? workflowFile(p)?.contents ?? "",
    memory: st.memory !== null ? stripIds(st.memory) : p.memory.entries,
    ...(st.confirmNewPr ? { confirm_new_pr: true } : {}),
  };
}

export type Blocker = "yaml" | "policy" | "secrets" | "skills" | "provider";

/** Everything that must be fixed before files can be installed or downloaded. */
export function installBlockers(p: CiPreview | undefined): Blocker[] {
  if (!p) return [];
  const out: Blocker[] = [];
  if (!p.provider_supported) out.push("provider");
  if (p.yaml_error) out.push("yaml");
  if (p.policy_violations.length > 0) out.push("policy");
  if (p.secret_findings.length > 0) out.push("secrets");
  if (p.skill_conflicts.length > 0) out.push("skills");
  return out;
}

export const FIX_KEY: Record<CiFile["kind"], string> = {
  manifest: "secretFindings.fixManifest",
  skill: "secretFindings.fixSkill",
  memory: "secretFindings.fixMemory",
  workflow: "secretFindings.fixWorkflow",
  runner: "secretFindings.fixRunner",
};

/** Step gating (Target → Preview → Configure → Install): whether "Continue" is enabled on the current step. */
export function canContinueFrom(st: WizardState, preview: Pick<PreviewState, "data" | "error" | "isPending">): boolean {
  const code = errorCode(preview.error);
  return [
    !!st.repoId && code !== "ci_slug_taken" && code !== "ci_provider_unsupported" && preview.data?.provider_supported !== false,
    !preview.isPending && !!preview.data && !preview.data.yaml_error && preview.data.provider_supported,
    st.triggers.length > 0,
    false,
  ][st.step]!;
}

/** Whether the final "Install" / "Download" action may run: a complete body, no blockers, nothing in flight. */
export function canInstallNow(args: {
  body: CiInstallInput | null;
  blocked: boolean;
  settling: boolean;
  pending: boolean;
  done: boolean;
  existingPrOpen: boolean;
}): boolean {
  return !!args.body && !args.blocked && !args.settling && !args.pending && !args.done && !args.existingPrOpen;
}
