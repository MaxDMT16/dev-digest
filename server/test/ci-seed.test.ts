import { describe, it, expect } from 'vitest';
import { buildSeedInstalledConfig, ciSnapshotStale } from '../src/db/seed-ci.js';
import { exportedConfigOf, assignSkillSlugs, isOutdated } from '../src/modules/ci-export/generate.js';
import type { ExportAgent, ExportSkill } from '../src/modules/ci-export/types.js';

const agent: ExportAgent = {
  id: 'a1', name: 'Security Reviewer', provider: 'openrouter', model: 'deepseek/deepseek-v4-flash',
  systemPrompt: 'You review security.', strategy: 'auto', ciFailOn: 'critical', version: 1,
};
const skills: ExportSkill[] = [
  { id: 's1', name: 'Lethal Trifecta', type: 'rule', version: 2, description: 'd', body: 'b' },
];

describe('seeded CI installation snapshot (AC-71, AC-88)', () => {
  it('is not outdated against the matching config and is outdated after a model change', () => {
    const snap = buildSeedInstalledConfig(agent, skills);
    // Expected: carries the prompt hash and skill versions, like a real export.
    expect(snap.system_prompt_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(snap.skills).toEqual([{ id: 's1', slug: 'lethal-trifecta', version: 2 }]);
    expect(isOutdated(snap, exportedConfigOf(agent, assignSkillSlugs(skills)))).toBe(false);
    // Expected: a model change flips it.
    const changed = exportedConfigOf({ ...agent, model: 'other/model' }, assignSkillSlugs(skills));
    expect(isOutdated(snap, changed)).toBe(true);
  });

  it('refreshes a stale stored snapshot and leaves a matching one alone', () => {
    const wanted = buildSeedInstalledConfig(agent, skills);
    // Expected: matching snapshot (even with reordered keys) is kept.
    expect(ciSnapshotStale({ ...wanted, skills: [...wanted.skills] }, wanted)).toBe(false);
    // Expected: old seed shapes (no hash, no skills) and null are refreshed.
    expect(ciSnapshotStale({ ...wanted, system_prompt_sha256: undefined, skills: [] }, wanted)).toBe(true);
    expect(ciSnapshotStale({ ...wanted, skills: [] }, wanted)).toBe(true);
    expect(ciSnapshotStale(null, wanted)).toBe(true);
  });
});
