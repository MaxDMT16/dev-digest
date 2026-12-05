import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { RepoIntelRepository } from '../src/modules/repo-intel/repository.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

d('repo-intel getResolvedCallers: LEFT JOIN file_rank', () => {
  let pg: PgFixture;
  let repoId: string;
  let repo: RepoIntelRepository;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    const [r] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId: ws!.id, owner: 'acme', name: 'blast', fullName: 'acme/blast' })
      .returning();
    repoId = r!.id;
    repo = new RepoIntelRepository(pg.handle.db);

    await pg.handle.db.insert(t.references).values([
      { repoId, fromPath: 'ranked.ts', toSymbol: 'foo', line: 3, declFile: 'a.ts', contentHash: 'h1' },
      { repoId, fromPath: 'unranked.ts', toSymbol: 'foo', line: 9, declFile: 'a.ts', contentHash: 'h2' },
    ]);
    await pg.handle.db.insert(t.fileRank).values({
      repoId,
      filePath: 'ranked.ts',
      pagerank: 0.5,
      hotness: 0,
      rank: 0.5,
      percentile: 90,
    });
  });
  afterAll(async () => {
    await pg?.stop();
  });

  it('returns a caller without a file_rank row with rank 0, ordered after ranked ones', async () => {
    const rows = await repo.getResolvedCallers(repoId, ['a.ts'], ['foo']);
    expect(rows.map((r) => [r.fromPath, r.rank, r.declFile])).toEqual([
      ['ranked.ts', 0.5, 'a.ts'],
      ['unranked.ts', 0, 'a.ts'],
    ]);
  });

  it('applies the raw row LIMIT', async () => {
    const rows = await repo.getResolvedCallers(repoId, ['a.ts'], ['foo'], 1);
    expect(rows).toHaveLength(1);
  });
});
