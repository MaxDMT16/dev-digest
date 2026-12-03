import { describe, it, expect } from 'vitest';
import type { SmartDiffRole } from '@devdigest/shared';
import { classifyPath } from '../src/modules/smart-diff/classifier.js';

const CASES: Array<[string, SmartDiffRole]> = [
  // disputed cases from the spec table
  ['src/config.ts', 'wiring'],
  ['src/config-parser.ts', 'core'],
  ['src/index.ts', 'wiring'],
  ['types/global.d.ts', 'wiring'],
  ['dist/index.d.ts', 'boilerplate'],
  ['src/__snapshots__/Button.test.tsx.snap', 'boilerplate'],
  ['package-lock.json', 'boilerplate'],
  ['package.json', 'wiring'],
  ['README.md', 'docs'],
  ['src/modules/x/README.md', 'docs'],
  ['test/README.md', 'tests'],
  ['test/fixtures/users.json', 'tests'],
  ['e2e/specs/05-pr-diff.flow.json', 'tests'],
  ['server/specs/2026-11-29-x.md', 'docs'],
  ['src/db/migrations/0013_x.sql', 'core'],
  ['src/db/migrations/meta/0013_snapshot.json', 'boilerplate'],
  // a plain case per role
  ['src/modules/pulls/service.ts', 'core'],
  ['src/modules/pulls/service.test.ts', 'tests'],
  ['internal/pkg/thing_test.go', 'tests'],
  ['tsconfig.build.json', 'wiring'],
  ['.github/workflows/ci.yml', 'wiring'],
  ['docs/rate-limiting.md', 'docs'],
  ['LICENSE', 'docs'],
  ['yarn.lock', 'boilerplate'],
  ['pnpm-lock.yaml', 'boilerplate'],
  ['go.sum', 'boilerplate'],
  ['assets/logo.png', 'boilerplate'],
  ['public/app.min.js', 'boilerplate'],
];

describe('classifyPath', () => {
  it.each(CASES)('%s -> %s', (path, role) => {
    expect(classifyPath(path)).toBe(role);
  });

  it('stays fast on a pathological long path', () => {
    const start = Date.now();
    classifyPath('a/'.repeat(20_000) + 'x.generated');
    expect(Date.now() - start).toBeLessThan(500);
  });
});
