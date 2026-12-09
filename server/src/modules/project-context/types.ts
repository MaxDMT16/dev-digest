import type { ProjectContextSkipReason, ProjectDocType } from '@devdigest/shared';

/** Result of a containment-checked read (mirrors `platform/contained-read.ts`). */
export type ContainedRead =
  | { status: 'ok'; content: string; bytes: number; partial: boolean }
  | { status: 'missing' }
  | { status: 'escape' }
  | { status: 'not_file' }
  | { status: 'too_large'; bytes: number };

export interface WalkedFile {
  path: string;
  size: number;
}

/** Filesystem port of the module; the real one is wired in `routes.ts`. */
export interface DocsFs {
  walk(
    root: string,
    opts: { excludeDirs: readonly string[]; maxEntries: number },
  ): Promise<{ files: WalkedFile[]; truncated: boolean }>;
  read(root: string, rel: string, opts: { maxBytes?: number; headBytes?: number }): Promise<ContainedRead>;
  exists(dir: string): Promise<boolean>;
}

/** One agent's attachments and the skills linked (and enabled) on it, in link order. */
export interface AgentUsage {
  ownPaths: string[];
  skillIds: string[];
}

export interface WorkspaceUsage {
  agents: AgentUsage[];
  skillPaths: Map<string, string[]>;
}

/** Store port (implemented by the Drizzle repository). Domain shapes only. */
export interface ProjectContextStore {
  repoInWorkspace(workspaceId: string, repoId: string): Promise<{ id: string; clonePath: string | null } | null>;
  agentInWorkspace(workspaceId: string, agentId: string): Promise<boolean>;
  skillInWorkspace(workspaceId: string, skillId: string): Promise<boolean>;
  getAgentPaths(agentId: string): Promise<string[]>;
  getSkillPaths(skillId: string): Promise<string[]>;
  setAgentPaths(agentId: string, paths: string[]): Promise<void>;
  setSkillPaths(skillId: string, paths: string[]): Promise<void>;
  workspaceUsage(workspaceId: string): Promise<WorkspaceUsage>;
  pathsForRun(agentId: string, skillIds: string[]): Promise<{ agentPaths: string[]; skillPaths: string[][] }>;
}

export interface ResolvedProjectDoc {
  path: string;
  content: string;
  tokens: number;
  truncated: boolean;
}

export interface ResolvedProjectContext {
  docs: ResolvedProjectDoc[];
  skipped: { path: string; reason: ProjectContextSkipReason }[];
}

export interface ProjectContextResolver {
  resolveForRun(input: {
    agentId: string;
    skillIds: string[];
    clonePath: string | null;
  }): Promise<ResolvedProjectContext>;
}

export type { ProjectDocType };
