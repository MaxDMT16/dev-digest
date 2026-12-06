import type {
  BlastRadius,
  LLMProvider,
  PrBriefRecord,
  SmartDiffRole,
} from '@devdigest/shared';
import type { BRIEF_FEATURE } from './constants.js';

/** Minimal structured logger (pino-compatible `(obj, msg)`); passed per call, never stored. */
export interface BriefLogger {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
}

export interface BriefPull {
  repoId: string;
  number: number;
  repoFullName: string;
  title: string;
  body: string | null;
  headSha: string | null;
  files: Array<{ path: string; additions: number; deletions: number; patch: string | null }>;
}

/** What `BriefStore.get` found: a valid record, nothing, or a stored row that failed validation. */
export interface StoredBrief {
  record: PrBriefRecord | null;
  invalid: boolean;
}

/** Data port; `BriefRepository` satisfies it. All reads are workspace-scoped through the PR. */
export interface BriefStore {
  pullHead(workspaceId: string, prId: string): Promise<{ headSha: string | null } | null>;
  pullForBrief(workspaceId: string, prId: string): Promise<BriefPull | null>;
  get(prId: string): Promise<StoredBrief>;
  upsert(prId: string, record: PrBriefRecord): Promise<void>;
}

export interface BriefIntentReader {
  get(prId: string): Promise<{ intent: string; in_scope: string[]; out_of_scope: string[] } | null>;
}

export interface BriefBlastReader {
  get(workspaceId: string, prId: string, log: BriefLogger): Promise<BlastRadius>;
}

/** Structurally satisfied by project-context's `ResolvedWorkspaceDocs`; declared here to stay decoupled. */
export interface BriefDocsReader {
  resolveForWorkspace(input: {
    workspaceId: string;
    repoId: string;
    maxTotalTokens: number;
  }): Promise<{
    docs: Array<{ path: string; content: string; tokens: number; truncated: boolean }>;
    skipped: Array<{ path: string; reason: string }>;
    attachedCount: number;
  }>;
}

/** Resolves the `risk_brief` feature's provider/model and returns a ready-to-use LLM. */
export type GetLlmForFeature = (
  workspaceId: string,
  feature: typeof BRIEF_FEATURE,
) => Promise<{ llm: LLMProvider; model: string; provider: string }>;

export interface BriefServiceDeps {
  store: BriefStore;
  intent: BriefIntentReader;
  blast: BriefBlastReader;
  docs: BriefDocsReader;
  getLlmForFeature: GetLlmForFeature;
  classifyRole: (path: string) => SmartDiffRole;
  now: () => Date;
}
