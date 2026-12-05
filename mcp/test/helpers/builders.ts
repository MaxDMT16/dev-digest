/**
 * Test data builders (domain types) with sensible defaults. Override any field:
 *   makeFinding({ severity: 'CRITICAL', confidence: 0.9 })
 */
import type {
  AgentInfo,
  BlastRadiusData,
  ConventionRecord,
  FindingRecord,
  PullRef,
  RepoRef,
  ReviewRecord,
  RunInfo,
  RunTarget,
} from '../../src/domain/types.js';

let seq = 0;
const next = (): number => ++seq;

export const makeRepo = (o: Partial<RepoRef> = {}): RepoRef => ({ id: `repo-${next()}`, fullName: 'acme/payments-api', ...o });

export const makePull = (o: Partial<PullRef> = {}): PullRef => ({ id: `pr-${next()}`, number: 482, title: 'Add refunds', ...o });

export const makeAgent = (o: Partial<AgentInfo> = {}): AgentInfo => ({
  id: `agent-${next()}`,
  name: 'Security Reviewer',
  description: 'Finds security issues',
  enabled: true,
  provider: 'openai',
  model: 'gpt-4.1',
  ...o,
});

export const makeFinding = (o: Partial<FindingRecord> = {}): FindingRecord => ({
  id: `f-${next()}`,
  severity: 'WARNING',
  category: 'bug',
  title: 'Something is off',
  file: 'src/a.ts',
  startLine: 10,
  endLine: 12,
  rationale: 'Because reasons.',
  confidence: 0.8,
  dismissed: false,
  ...o,
});

export const makeReview = (o: Partial<ReviewRecord> = {}): ReviewRecord => ({
  id: `rev-${next()}`,
  runId: `run-${next()}`,
  agentId: 'agent-1',
  agentName: 'Security Reviewer',
  verdict: 'comment',
  summary: 'Looks mostly fine.',
  score: 80,
  createdAt: '2026-12-01T10:00:00.000Z',
  findings: [],
  ...o,
});

export const makeRun = (o: Partial<RunInfo> = {}): RunInfo => ({
  runId: `run-${next()}`,
  agentId: 'agent-1',
  agentName: 'Security Reviewer',
  status: 'running',
  error: null,
  ...o,
});

export const makeRunTarget = (o: Partial<RunTarget> = {}): RunTarget => ({
  runId: `run-${next()}`,
  agentId: 'agent-1',
  agentName: 'Security Reviewer',
  ...o,
});

export const makeConvention = (o: Partial<ConventionRecord> = {}): ConventionRecord => ({
  id: `c-${next()}`,
  rule: 'Use named exports',
  category: 'structure',
  status: 'accepted',
  confidence: 0.9,
  evidencePath: 'src/index.ts',
  evidenceStartLine: 1,
  evidenceEndLine: 5,
  ...o,
});

export const makeBlast = (o: Partial<BlastRadiusData> = {}): BlastRadiusData => ({
  changedSymbols: [{ name: 'listUsers', file: 'src/users.ts', kind: 'function' }],
  downstream: [
    {
      symbol: 'listUsers',
      file: 'src/users.ts',
      kind: 'function',
      callersTotal: 2,
      callers: [
        { name: 'handler', file: 'src/server.ts', line: 14 },
        { name: 'job', file: 'src/cron.ts', line: 7 },
      ],
      endpointsAffected: ['GET /api/users'],
      cronsAffected: ['0 3 * * *'],
    },
  ],
  summary: '1 changed symbol, 2 callers, 1 endpoint, 1 cron',
  degraded: false,
  reason: null,
  refSha: 'abc1234',
  ...o,
});
