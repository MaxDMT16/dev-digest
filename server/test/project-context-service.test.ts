import { describe, it, expect } from 'vitest';
import { NotFoundError, ValidationError } from '../src/platform/errors.js';
import { ProjectContextService } from '../src/modules/project-context/service.js';
import {
  MAX_DOC_TOKENS,
  MAX_LISTED_DOCS,
  TRUNCATION_MARKER,
} from '../src/modules/project-context/constants.js';
import type {
  ContainedRead,
  DocsFs,
  ProjectContextStore,
  WorkspaceUsage,
} from '../src/modules/project-context/types.js';

const WS = 'ws-1';
const REPO = 'repo-1';
const AGENT = 'agent-1';
const SKILL = 'skill-1';
const CLONE = '/clones/acme';
const NOW = new Date('2026-12-06T10:00:00.000Z');

class MemStore implements ProjectContextStore {
  repos = new Map<string, { id: string; ws: string; clonePath: string | null }>();
  agents = new Map<string, string>();
  skills = new Map<string, string>();
  agentPaths = new Map<string, string[]>();
  skillPaths = new Map<string, string[]>();
  usage: WorkspaceUsage = { agents: [], skillPaths: new Map() };

  async repoInWorkspace(ws: string, id: string) {
    const r = this.repos.get(id);
    return r && r.ws === ws ? { id: r.id, clonePath: r.clonePath } : null;
  }
  async agentInWorkspace(ws: string, id: string) {
    return this.agents.get(id) === ws;
  }
  async skillInWorkspace(ws: string, id: string) {
    return this.skills.get(id) === ws;
  }
  async getAgentPaths(id: string) {
    return [...(this.agentPaths.get(id) ?? [])];
  }
  async getSkillPaths(id: string) {
    return [...(this.skillPaths.get(id) ?? [])];
  }
  async setAgentPaths(id: string, paths: string[]) {
    this.agentPaths.set(id, [...paths]);
  }
  async setSkillPaths(id: string, paths: string[]) {
    this.skillPaths.set(id, [...paths]);
  }
  async workspaceUsage() {
    return this.usage;
  }
  async pathsForEnabledAgents(): Promise<string[]> {
    return [];
  }
  async pathsForRun(agentId: string, skillIds: string[]) {
    return {
      agentPaths: this.agentPaths.get(agentId) ?? [],
      skillPaths: skillIds.map((s) => this.skillPaths.get(s) ?? []),
    };
  }
}

class FakeFs implements DocsFs {
  files: { path: string; size: number }[] = [];
  reads: string[] = [];
  contents = new Map<string, ContainedRead>();
  dirExists = true;
  walkTruncated = false;
  async walk() {
    return { files: this.files, truncated: this.walkTruncated };
  }
  async read(_root: string, rel: string): Promise<ContainedRead> {
    this.reads.push(rel);
    return this.contents.get(rel) ?? { status: 'missing' };
  }
  async exists() {
    return this.dirExists;
  }
}

function setup(roots: string[] = []) {
  const store = new MemStore();
  const fs = new FakeFs();
  store.repos.set(REPO, { id: REPO, ws: WS, clonePath: CLONE });
  store.agents.set(AGENT, WS);
  store.skills.set(SKILL, WS);
  const service = new ProjectContextService({ store, fs, roots, now: () => NOW });
  return { store, fs, service };
}

const ok = (content: string, partial = false): ContainedRead => ({
  status: 'ok',
  content,
  bytes: Buffer.byteLength(content),
  partial,
});

describe('ProjectContextService.listDocs', () => {
  it('sorts by path, classifies, and ignores non-doc files', async () => {
    const { fs, service } = setup();
    fs.files = [
      { path: 'docs/b.md', size: 10 },
      { path: 'README.md', size: 5 },
      { path: 'specs/a.md', size: 400 },
      { path: 'docs/plans/p.md', size: 1 },
    ];
    const res = await service.listDocs(WS, REPO);
    expect(res.status).toBe('ok');
    expect(res.docs.map((d) => d.path)).toEqual(['docs/b.md', 'specs/a.md']);
    expect(res.total).toBe(2);
    expect(res.truncated).toBe(false);
    expect(res.scanned_at).toBe(NOW.toISOString());
    expect(res.docs[1]).toMatchObject({ type: 'specs', tokens: 100, name: 'a.md', dir: 'specs' });
  });

  it('limits to 500 while total counts every match and sets truncated', async () => {
    const { fs, service } = setup();
    fs.files = Array.from({ length: MAX_LISTED_DOCS + 7 }, (_, i) => ({
      path: `docs/f${String(i).padStart(4, '0')}.md`,
      size: 4,
    }));
    const res = await service.listDocs(WS, REPO);
    expect(res.docs).toHaveLength(MAX_LISTED_DOCS);
    expect(res.total).toBe(MAX_LISTED_DOCS + 7);
    expect(res.truncated).toBe(true);
  });

  it('marks truncated when the walk hit its bound', async () => {
    const { fs, service } = setup();
    fs.walkTruncated = true;
    expect((await service.listDocs(WS, REPO)).truncated).toBe(true);
  });

  it('used_by counts an agent once, via own paths or enabled skills', async () => {
    const { fs, store, service } = setup();
    fs.files = [{ path: 'docs/a.md', size: 4 }, { path: 'docs/b.md', size: 4 }];
    store.usage = {
      agents: [
        { ownPaths: ['docs/a.md'], skillIds: ['s1'] },
        { ownPaths: [], skillIds: ['s1'] },
      ],
      skillPaths: new Map([['s1', ['docs/a.md', 'docs/b.md']]]),
    };
    const res = await service.listDocs(WS, REPO);
    expect(res.docs.map((d) => [d.path, d.used_by])).toEqual([
      ['docs/a.md', 2],
      ['docs/b.md', 2],
    ]);
  });

  it('returns no_clone for a null clone path or a missing directory, without walking', async () => {
    const { fs, store, service } = setup();
    store.repos.set('r2', { id: 'r2', ws: WS, clonePath: null });
    expect((await service.listDocs(WS, 'r2')).status).toBe('no_clone');
    fs.dirExists = false;
    const res = await service.listDocs(WS, REPO);
    expect(res).toMatchObject({ status: 'no_clone', docs: [], total: 0, truncated: false });
  });

  it('404s for a repo outside the workspace', async () => {
    const { service } = setup();
    await expect(service.listDocs('other', REPO)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('ProjectContextService.readDoc', () => {
  it('returns ok / too_large / missing', async () => {
    const { fs, service } = setup();
    fs.contents.set('docs/a.md', ok('# hi'));
    fs.contents.set('docs/big.md', { status: 'too_large', bytes: 2_000_000 });
    expect(await service.readDoc(WS, REPO, 'docs/a.md')).toEqual({
      status: 'ok',
      path: 'docs/a.md',
      content: '# hi',
      size_bytes: 4,
    });
    expect(await service.readDoc(WS, REPO, 'docs/big.md')).toEqual({
      status: 'too_large',
      path: 'docs/big.md',
      size_bytes: 2_000_000,
    });
    expect(await service.readDoc(WS, REPO, 'docs/none.md')).toEqual({ status: 'missing', path: 'docs/none.md' });
  });

  it('maps a symlink escape to missing and no clone to missing', async () => {
    const { fs, store, service } = setup();
    fs.contents.set('docs/link.md', { status: 'escape' });
    expect((await service.readDoc(WS, REPO, 'docs/link.md')).status).toBe('missing');
    store.repos.set('r2', { id: 'r2', ws: WS, clonePath: null });
    expect((await service.readDoc(WS, 'r2', 'docs/a.md')).status).toBe('missing');
  });

  it.each(['../secret.md', '/etc/passwd.md', 'docs/../x.md', 'docs/a.txt', 'src/a.md', 'docs\\a.md'])(
    'rejects unsafe path %s with ValidationError and no read',
    async (p) => {
      const { fs, service } = setup();
      await expect(service.readDoc(WS, REPO, p)).rejects.toBeInstanceOf(ValidationError);
      expect(fs.reads).toEqual([]);
    },
  );

  it('404s for a foreign repo', async () => {
    const { service } = setup();
    await expect(service.readDoc('other', REPO, 'docs/a.md')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('ProjectContextService attachments', () => {
  it('sets and returns an ordered list for agents and skills', async () => {
    const { service } = setup();
    const body = { paths: ['docs/b.md', 'specs/a.md'] };
    expect(await service.setAgentAttachments(WS, AGENT, body)).toEqual(body);
    expect(await service.getAgentAttachments(WS, AGENT)).toEqual(body);
    expect(await service.setSkillAttachments(WS, SKILL, body)).toEqual(body);
    expect(await service.getSkillAttachments(WS, SKILL)).toEqual(body);
  });

  it('rejects duplicates with 422 and does not write', async () => {
    const { store, service } = setup();
    const err = await service
      .setAgentAttachments(WS, AGENT, { paths: ['docs/a.md', 'docs/a.md'] })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.statusCode).toBe(422);
    expect(store.agentPaths.has(AGENT)).toBe(false);
  });

  it('rejects unsafe paths with 422 and does not write', async () => {
    const { store, service } = setup();
    await expect(
      service.setSkillAttachments(WS, SKILL, { paths: ['docs/a.md', '../x.md'] }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(store.skillPaths.has(SKILL)).toBe(false);
  });

  it('404s for an owner outside the workspace', async () => {
    const { service } = setup();
    await expect(service.getAgentAttachments('other', AGENT)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.setAgentAttachments('other', AGENT, { paths: [] })).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.getSkillAttachments('other', SKILL)).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.setSkillAttachments('other', SKILL, { paths: [] })).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('ProjectContextService.resolveForRun', () => {
  const run = (service: ProjectContextService, skillIds = [SKILL], clonePath: string | null = CLONE) =>
    service.resolveForRun({ agentId: AGENT, skillIds, clonePath });

  it('orders agent paths first, then skills in given order, deduped, one read per path', async () => {
    const { store, fs, service } = setup();
    store.agentPaths.set(AGENT, ['docs/a.md', 'docs/b.md']);
    store.skillPaths.set('s-x', ['docs/c.md', 'docs/a.md']);
    store.skillPaths.set('s-y', ['specs/d.md', 'docs/c.md']);
    for (const p of ['docs/a.md', 'docs/b.md', 'docs/c.md', 'specs/d.md']) fs.contents.set(p, ok(`body ${p}`));
    const res = await run(service, ['s-x', 's-y']);
    expect(res.docs.map((d) => d.path)).toEqual(['docs/a.md', 'docs/b.md', 'docs/c.md', 'specs/d.md']);
    expect(res.skipped).toEqual([]);
    expect([...fs.reads].sort()).toEqual(['docs/a.md', 'docs/b.md', 'docs/c.md', 'specs/d.md']);
    expect(res.docs[0]).toMatchObject({ content: 'body docs/a.md', truncated: false });
  });

  it('returns nothing when no paths are attached', async () => {
    const { service, fs } = setup();
    expect(await run(service)).toEqual({ docs: [], skipped: [] });
    expect(fs.reads).toEqual([]);
  });

  it('skips every path with no_clone and never reads', async () => {
    const { store, fs, service } = setup();
    store.agentPaths.set(AGENT, ['docs/a.md', 'docs/b.md']);
    const res = await run(service, [], null);
    expect(res.docs).toEqual([]);
    expect(res.skipped).toEqual([
      { path: 'docs/a.md', reason: 'no_clone' },
      { path: 'docs/b.md', reason: 'no_clone' },
    ]);
    expect(fs.reads).toEqual([]);
  });

  it('skips every path with no_clone when the clone directory no longer exists', async () => {
    const { store, fs, service } = setup();
    store.agentPaths.set(AGENT, ['docs/a.md', 'docs/b.md']);
    fs.dirExists = false;
    const res = await run(service, []);
    expect(res.docs).toEqual([]);
    expect(res.skipped).toEqual([
      { path: 'docs/a.md', reason: 'no_clone' },
      { path: 'docs/b.md', reason: 'no_clone' },
    ]);
    expect(fs.reads).toEqual([]);
  });

  it('skips missing, unsafe (read not called), escape and not_file', async () => {
    const { store, fs, service } = setup();
    store.agentPaths.set(AGENT, ['docs/gone.md', '../evil.md', 'docs/link.md', 'docs/dir.md', 'docs/ok.md']);
    fs.contents.set('docs/link.md', { status: 'escape' });
    fs.contents.set('docs/dir.md', { status: 'not_file' });
    fs.contents.set('docs/ok.md', ok('fine'));
    const res = await run(service, []);
    expect(res.docs.map((d) => d.path)).toEqual(['docs/ok.md']);
    expect(res.skipped).toEqual([
      { path: 'docs/gone.md', reason: 'missing' },
      { path: '../evil.md', reason: 'unsafe_path' },
      { path: 'docs/link.md', reason: 'unsafe_path' },
      { path: 'docs/dir.md', reason: 'unsafe_path' },
    ]);
    expect(fs.reads).not.toContain('../evil.md');
  });

  it('cuts an over-long document at a UTF-8 boundary, appends the marker and flags truncated', async () => {
    const { store, fs, service } = setup();
    store.agentPaths.set(AGENT, ['docs/long.md']);
    const head = MAX_DOC_TOKENS * 4;
    // 2-byte chars so the byte cut can land mid-character
    fs.contents.set('docs/long.md', ok('é'.repeat(head), true));
    const res = await run(service, []);
    const doc = res.docs[0]!;
    expect(doc.truncated).toBe(true);
    expect(doc.content.endsWith(TRUNCATION_MARKER)).toBe(true);
    const body = doc.content.slice(0, -TRUNCATION_MARKER.length);
    expect(Buffer.byteLength(body)).toBeLessThanOrEqual(head);
    expect(body).not.toContain('�');
    expect(doc.tokens).toBe(Math.ceil(Buffer.byteLength(doc.content) / 4));
  });

  it('applies the total limit: first misfit and all later docs are skipped, even small ones', async () => {
    const { store, fs, service } = setup();
    const big = 'x'.repeat(MAX_DOC_TOKENS * 4); // 8000 tokens each
    store.agentPaths.set(AGENT, ['docs/1.md', 'docs/2.md', 'docs/3.md', 'docs/4.md', 'docs/5.md']);
    for (const n of [1, 2, 3, 4]) fs.contents.set(`docs/${n}.md`, ok(big));
    fs.contents.set('docs/5.md', ok('tiny'));
    const res = await run(service, []);
    expect(res.docs.map((d) => d.path)).toEqual(['docs/1.md', 'docs/2.md', 'docs/3.md']);
    expect(res.skipped).toEqual([
      { path: 'docs/4.md', reason: 'total_limit' },
      { path: 'docs/5.md', reason: 'total_limit' },
    ]);
  });
});
