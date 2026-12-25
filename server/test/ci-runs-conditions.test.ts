import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import * as t from '../src/db/schema.js';
import { acceptedRunsCondition, noticesCondition } from '../src/modules/ci-runs/repository.js';

const dialect = new PgDialect();
const sqlOf = (c: ReturnType<typeof acceptedRunsCondition>) => dialect.sqlToQuery(c!);

describe('ci-runs list conditions (AC-138, AC-141)', () => {
  const base = [eq(t.ciRuns.workspaceId, 'ws')];

  it('selects accepted runs by status and does not require agent_run_id', () => {
    const q = sqlOf(acceptedRunsCondition(base));
    // Expected: status filter present, no agent_run_id predicate (the FK is ON DELETE SET NULL).
    expect(q.sql).toContain('"status" in');
    expect(q.sql).not.toContain('agent_run_id');
    expect(q.params).toEqual(['ws', 'succeeded', 'gate_failed']);
  });

  it('selects notices by rejected status only', () => {
    const q = sqlOf(noticesCondition(base));
    expect(q.sql).not.toContain('agent_run_id');
    expect(q.params).toEqual(['ws', 'rejected']);
  });
});
