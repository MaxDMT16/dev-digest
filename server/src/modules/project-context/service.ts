import type {
  ContextAttachments,
  ProjectDocContent,
  ProjectDocList,
  SetContextAttachmentsBody,
} from '@devdigest/shared';
import { NotFoundError, ValidationError } from '../../platform/errors.js';
import {
  BYTES_PER_TOKEN,
  DOC_FOLDERS,
  MAX_DOC_TOKENS,
  MAX_LISTED_DOCS,
  MAX_PREVIEW_BYTES,
  MAX_SCAN_ENTRIES,
  MAX_TOTAL_TOKENS,
  SCAN_EXCLUDED_DIRS,
  TRUNCATION_MARKER,
} from './constants.js';
import {
  applyRunBudget,
  checkAttachmentPath,
  classifyDocPath,
  countUsedBy,
  cutUtf8,
  estimateTokens,
  mergeRunPaths,
  toProjectDoc,
} from './helpers.js';
import type {
  DocsFs,
  ProjectContextResolver,
  ProjectContextStore,
  ResolvedProjectContext,
  ResolvedProjectDoc,
  ResolvedWorkspaceDocs,
} from './types.js';

const UNSAFE = 'unsafe_path';

/** Project documents of a repository clone and their attachment to agents and skills. No LLM. */
export class ProjectContextService implements ProjectContextResolver {
  private store: ProjectContextStore;
  private fs: DocsFs;
  private roots: string[];
  private now: () => Date;

  constructor(deps: { store: ProjectContextStore; fs: DocsFs; roots: string[]; now: () => Date }) {
    this.store = deps.store;
    this.fs = deps.fs;
    this.roots = deps.roots;
    this.now = deps.now;
  }

  async listDocs(workspaceId: string, repoId: string): Promise<ProjectDocList> {
    const repo = await this.requireRepo(workspaceId, repoId);
    const scannedAt = this.now().toISOString();
    const folders = this.roots.length > 0 ? [...this.roots] : [...DOC_FOLDERS];
    const clone = repo.clonePath;
    if (!clone || !(await this.fs.exists(clone))) {
      return { status: 'no_clone', docs: [], total: 0, truncated: false, scanned_at: scannedAt, folders };
    }
    const walked = await this.fs.walk(clone, {
      excludeDirs: SCAN_EXCLUDED_DIRS,
      maxEntries: MAX_SCAN_ENTRIES,
    });
    const matches: { file: { path: string; size: number }; type: NonNullable<ReturnType<typeof classifyDocPath>> }[] =
      [];
    for (const file of walked.files) {
      const type = classifyDocPath(file.path, this.roots);
      if (type) matches.push({ file, type });
    }
    matches.sort((a, b) => (a.file.path < b.file.path ? -1 : a.file.path > b.file.path ? 1 : 0));
    const usage = await this.store.workspaceUsage(workspaceId);
    const usedBy = countUsedBy(usage.agents, usage.skillPaths);
    const docs = matches
      .slice(0, MAX_LISTED_DOCS)
      .map((m) => toProjectDoc(m.file, m.type, usedBy.get(m.file.path) ?? 0));
    return {
      status: 'ok',
      docs,
      total: matches.length,
      truncated: matches.length > MAX_LISTED_DOCS || walked.truncated,
      scanned_at: scannedAt,
      folders,
    };
  }

  async readDoc(workspaceId: string, repoId: string, path: string): Promise<ProjectDocContent> {
    const repo = await this.requireRepo(workspaceId, repoId);
    if (checkAttachmentPath(path, this.roots) !== 'ok') {
      throw new ValidationError('Not a project document path', { code: UNSAFE, path });
    }
    if (!repo.clonePath) return { status: 'missing', path };
    const res = await this.fs.read(repo.clonePath, path, { maxBytes: MAX_PREVIEW_BYTES });
    if (res.status === 'ok') return { status: 'ok', path, content: res.content, size_bytes: res.bytes };
    if (res.status === 'too_large') return { status: 'too_large', path, size_bytes: res.bytes };
    return { status: 'missing', path };
  }

  async getAgentAttachments(workspaceId: string, agentId: string): Promise<ContextAttachments> {
    await this.requireAgent(workspaceId, agentId);
    return { paths: await this.store.getAgentPaths(agentId) };
  }

  async setAgentAttachments(
    workspaceId: string,
    agentId: string,
    body: SetContextAttachmentsBody,
  ): Promise<ContextAttachments> {
    await this.requireAgent(workspaceId, agentId);
    this.validatePaths(body.paths);
    await this.store.setAgentPaths(agentId, body.paths);
    return { paths: await this.store.getAgentPaths(agentId) };
  }

  async getSkillAttachments(workspaceId: string, skillId: string): Promise<ContextAttachments> {
    await this.requireSkill(workspaceId, skillId);
    return { paths: await this.store.getSkillPaths(skillId) };
  }

  /** Never touches the skill's version or `skill_versions` (AC-45). */
  async setSkillAttachments(
    workspaceId: string,
    skillId: string,
    body: SetContextAttachmentsBody,
  ): Promise<ContextAttachments> {
    await this.requireSkill(workspaceId, skillId);
    this.validatePaths(body.paths);
    await this.store.setSkillPaths(skillId, body.paths);
    return { paths: await this.store.getSkillPaths(skillId) };
  }

  async resolveForRun(input: {
    agentId: string;
    skillIds: string[];
    clonePath: string | null;
  }): Promise<ResolvedProjectContext> {
    const { agentPaths, skillPaths } = await this.store.pathsForRun(input.agentId, input.skillIds);
    const paths = mergeRunPaths(agentPaths, skillPaths);
    if (paths.length === 0) return { docs: [], skipped: [] };
    if (!input.clonePath || !(await this.fs.exists(input.clonePath))) {
      return { docs: [], skipped: paths.map((path) => ({ path, reason: 'no_clone' as const })) };
    }

    return this.loadDocs(paths, input.clonePath, MAX_TOTAL_TOKENS);
  }

  /** Union of the docs of all enabled agents of the workspace, for one repo (PR Brief). */
  async resolveForWorkspace(input: {
    workspaceId: string;
    repoId: string;
    maxTotalTokens: number;
  }): Promise<ResolvedWorkspaceDocs> {
    const repo = await this.requireRepo(input.workspaceId, input.repoId);
    const paths = mergeRunPaths(await this.store.pathsForEnabledAgents(input.workspaceId), []);
    if (paths.length === 0) return { docs: [], skipped: [], attachedCount: 0 };
    if (!repo.clonePath || !(await this.fs.exists(repo.clonePath))) {
      return {
        docs: [],
        skipped: paths.map((path) => ({ path, reason: 'no_clone' as const })),
        attachedCount: paths.length,
      };
    }
    const loaded = await this.loadDocs(paths, repo.clonePath, input.maxTotalTokens);
    return { ...loaded, attachedCount: paths.length };
  }

  private async loadDocs(
    paths: string[],
    clonePath: string,
    maxTotalTokens: number,
  ): Promise<ResolvedProjectContext> {
    const headBytes = MAX_DOC_TOKENS * BYTES_PER_TOKEN;
    const skipped: ResolvedProjectContext['skipped'] = [];
    const loaded: ResolvedProjectDoc[] = [];
    for (const path of paths) {
      if (checkAttachmentPath(path, this.roots) !== 'ok') {
        skipped.push({ path, reason: 'unsafe_path' });
        continue;
      }
      const res = await this.fs.read(clonePath, path, { headBytes });
      if (res.status === 'missing') {
        skipped.push({ path, reason: 'missing' });
        continue;
      }
      if (res.status !== 'ok') {
        // escape, not_file (and an unexpected too_large) never reach the prompt
        skipped.push({ path, reason: res.status === 'too_large' ? 'missing' : 'unsafe_path' });
        continue;
      }
      const cut = res.partial || Buffer.byteLength(res.content, 'utf8') > headBytes;
      const content = cut ? cutUtf8(res.content, headBytes) + TRUNCATION_MARKER : res.content;
      loaded.push({
        path,
        content,
        tokens: estimateTokens(Buffer.byteLength(content, 'utf8')),
        truncated: cut,
      });
    }
    const { kept, overflow } = applyRunBudget(loaded, maxTotalTokens);
    for (const o of overflow) skipped.push({ path: o.path, reason: 'total_limit' });
    return { docs: kept, skipped };
  }

  private validatePaths(paths: string[]): void {
    if (new Set(paths).size !== paths.length) {
      throw new ValidationError('Duplicate paths', { code: 'duplicate_path' });
    }
    const bad = paths.filter((p) => checkAttachmentPath(p, this.roots) !== 'ok');
    if (bad.length > 0) throw new ValidationError('Not a project document path', { code: UNSAFE, paths: bad });
  }

  private async requireRepo(workspaceId: string, repoId: string) {
    const repo = await this.store.repoInWorkspace(workspaceId, repoId);
    if (!repo) throw new NotFoundError('Repo not found');
    return repo;
  }

  private async requireAgent(workspaceId: string, agentId: string): Promise<void> {
    if (!(await this.store.agentInWorkspace(workspaceId, agentId))) throw new NotFoundError('Agent not found');
  }

  private async requireSkill(workspaceId: string, skillId: string): Promise<void> {
    if (!(await this.store.skillInWorkspace(workspaceId, skillId))) throw new NotFoundError('Skill not found');
  }
}
