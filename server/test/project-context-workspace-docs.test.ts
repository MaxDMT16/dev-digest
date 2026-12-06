import { describe, it, expect } from 'vitest';
import { NotFoundError } from '../src/platform/errors.js';
import { ProjectContextService } from '../src/modules/project-context/service.js';
import type {
  ContainedRead,
  DocsFs,
  ProjectContextStore,
} from '../src/modules/project-context/types.js';

const WS = 'ws-1';
const REPO = 'repo-1';
const CLONE = '/clones/acme';

interface FakeAgent {
  id: string;
  name: string;
  enabled: boolean;
  own: string[];
  skills: { enabled: boolean; globallyEnabled: boolean; paths: string[] }[];
}

/** Store fake that models the union rule of `pathsForEnabledAgents` (real SQL is covered by the IT test). */
class UnionStore implements ProjectContextStore {
  agents: FakeAgent[] = [];
  clonePath: string | null = CLONE;
  async repoInWorkspace(ws: string, id: string) {
    return ws === WS && id === REPO ? { id, clonePath: this.clonePath } : null;
  }
  async pathsForEnabledAgents() {
    const seen = new Set<string>();
    const out: string[] = [];
    const sorted = [...this.agents].filter((a) => a.enabled).sort((a, b) => a.name.localeCompare(b.name));
    for (const a of sorted) {
      const skillPaths = a.skills.filter((s) => s.enabled && s.globallyEnabled).flatMap((s) => s.paths);
      for (const p of [...a.own, ...skillPaths]) {
        if (!seen.has(p)) {
          seen.add(p);
          out.push(p);
        }
      }
    }
    return out;
  }
  async agentInWorkspace() { return true; }
  async skillInWorkspace() { return true; }
  async getAgentPaths() { return []; }
  async getSkillPaths() { return []; }
  async setAgentPaths() {}
  async setSkillPaths() {}
  async workspaceUsage() { return { agents: [], skillPaths: new Map() }; }
  async pathsForRun() { return { agentPaths: [], skillPaths: [] }; }
}

class FakeFs implements DocsFs {
  dirExists = true;
  contents = new Map<string, string>();
  reads: string[] = [];
  async walk() { return { files: [], truncated: false }; }
  async read(_root: string, rel: string): Promise<ContainedRead> {
    this.reads.push(rel);
    const c = this.contents.get(rel);
    return c === undefined
      ? { status: 'missing' }
      : { status: 'ok', content: c, bytes: Buffer.byteLength(c), partial: false };
  }
  async exists() { return this.dirExists; }
}

function setup() {
  const store = new UnionStore();
  const fs = new FakeFs();
  const svc = new ProjectContextService({ store, fs, roots: [], now: () => new Date('2026-12-06T00:00:00Z') });
  return { store, fs, svc };
}

const agent = (over: Partial<FakeAgent> & { id: string; name: string }): FakeAgent => ({
  enabled: true,
  own: [],
  skills: [],
  ...over,
});

describe('ProjectContextService.resolveForWorkspace', () => {
  it('deduplicates a doc shared by two agents and reads it once', async () => {
    const { store, fs, svc } = setup();
    store.agents = [
      agent({ id: 'a1', name: 'A', own: ['specs/shared.md', 'specs/a.md'] }),
      agent({ id: 'a2', name: 'B', own: ['specs/shared.md', 'specs/b.md'] }),
    ];
    for (const p of ['specs/shared.md', 'specs/a.md', 'specs/b.md']) fs.contents.set(p, 'content ' + p);
    const res = await svc.resolveForWorkspace({ workspaceId: WS, repoId: REPO, maxTotalTokens: 6000 });
    expect(res.docs.map((d) => d.path)).toEqual(['specs/shared.md', 'specs/a.md', 'specs/b.md']);
    expect(res.attachedCount).toBe(3);
    expect(fs.reads.filter((r) => r === 'specs/shared.md')).toHaveLength(1);
  });

  it('excludes a disabled agent and a disabled skill link', async () => {
    const { store, fs, svc } = setup();
    store.agents = [
      agent({
        id: 'a1',
        name: 'A',
        own: ['specs/a.md'],
        skills: [
          { enabled: true, globallyEnabled: true, paths: ['docs/on.md'] },
          { enabled: false, globallyEnabled: true, paths: ['docs/link-off.md'] },
          { enabled: true, globallyEnabled: false, paths: ['docs/skill-off.md'] },
        ],
      }),
      agent({ id: 'a2', name: 'B', enabled: false, own: ['specs/disabled-agent.md'] }),
    ];
    for (const p of ['specs/a.md', 'docs/on.md', 'docs/link-off.md', 'docs/skill-off.md', 'specs/disabled-agent.md']) {
      fs.contents.set(p, 'x');
    }
    const res = await svc.resolveForWorkspace({ workspaceId: WS, repoId: REPO, maxTotalTokens: 6000 });
    expect(res.docs.map((d) => d.path)).toEqual(['specs/a.md', 'docs/on.md']);
    expect(res.attachedCount).toBe(2);
  });

  it('respects maxTotalTokens: first misfit and later docs become total_limit', async () => {
    const { store, fs, svc } = setup();
    store.agents = [agent({ id: 'a1', name: 'A', own: ['specs/1.md', 'specs/2.md', 'specs/3.md'] })];
    fs.contents.set('specs/1.md', 'a'.repeat(400)); // 100 tokens
    fs.contents.set('specs/2.md', 'b'.repeat(400));
    fs.contents.set('specs/3.md', 'c'.repeat(40)); // would fit, but follows a misfit
    const res = await svc.resolveForWorkspace({ workspaceId: WS, repoId: REPO, maxTotalTokens: 150 });
    expect(res.docs.map((d) => d.path)).toEqual(['specs/1.md']);
    expect(res.skipped).toEqual([
      { path: 'specs/2.md', reason: 'total_limit' },
      { path: 'specs/3.md', reason: 'total_limit' },
    ]);
    expect(res.attachedCount).toBe(3);
  });

  it('returns no_clone for every path when clone_path is null', async () => {
    const { store, fs, svc } = setup();
    store.clonePath = null;
    store.agents = [agent({ id: 'a1', name: 'A', own: ['specs/a.md', 'specs/b.md'] })];
    const res = await svc.resolveForWorkspace({ workspaceId: WS, repoId: REPO, maxTotalTokens: 6000 });
    expect(res.docs).toEqual([]);
    expect(res.skipped).toEqual([
      { path: 'specs/a.md', reason: 'no_clone' },
      { path: 'specs/b.md', reason: 'no_clone' },
    ]);
    expect(res.attachedCount).toBe(2);
    expect(fs.reads).toEqual([]);
  });

  it('returns no_clone when the clone directory is missing', async () => {
    const { store, fs, svc } = setup();
    fs.dirExists = false;
    store.agents = [agent({ id: 'a1', name: 'A', own: ['specs/a.md'] })];
    const res = await svc.resolveForWorkspace({ workspaceId: WS, repoId: REPO, maxTotalTokens: 6000 });
    expect(res.skipped).toEqual([{ path: 'specs/a.md', reason: 'no_clone' }]);
    expect(res.attachedCount).toBe(1);
  });

  it('returns attachedCount 0 and no skips when nothing is attached', async () => {
    const { svc } = setup();
    expect(await svc.resolveForWorkspace({ workspaceId: WS, repoId: REPO, maxTotalTokens: 6000 })).toEqual({
      docs: [],
      skipped: [],
      attachedCount: 0,
    });
  });

  it('throws NotFoundError for a repo outside the workspace', async () => {
    const { svc } = setup();
    await expect(
      svc.resolveForWorkspace({ workspaceId: 'other', repoId: REPO, maxTotalTokens: 6000 }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});
