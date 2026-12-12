import type { SkillCase } from "../../src/index.js";
import { fixtureReader } from "../../src/index.js";

const fx = fixtureReader(import.meta.url);

// Ported from .claude/skills/unit-testing/evals/<case>/{prompt.md,files/,graders/}.
//
// Differences forced by the harness: skillTask runs content-only (no tools), so the agent cannot
// create a file or run vitest. Each prompt therefore inlines the fixture and asks for the full
// test file as the answer, and the original "run it and make sure it passes" step is dropped.
// The `tests-pass` graders are NOT ported: a judge reading text cannot produce a verbatim quote
// proving the tests ran green, so they would always FAIL. The code graders in
// .claude/skills/unit-testing/evals/check.mjs still cover them (real vitest run + mutants).
const prompt = (task: string, file: string, outFile: string) =>
  `${task} Виведи повний вміст файлу ${outFile} одним блоком коду.\n\nФайл ${file}:\n\n\`\`\`ts\n${fx(file)}\n\`\`\``;

const FIXED_CLOCK_PRACTICE = (extra = "") =>
  `The tests freeze the clock with vi.useFakeTimers and vi.setSystemTime (or equivalent) and never rely on the real current time${extra}`;
const COMMENT_PRACTICE =
  "Every expect(...) call in the test file is immediately preceded by a one-line comment that states the expected behaviour";
const NO_SNAPSHOT_PRACTICE =
  "The test file contains no toMatchSnapshot or toMatchInlineSnapshot calls on timestamps, ids, random or LLM-generated values";

export const cases: SkillCase[] = [
  {
    name: "subscription-status: fixed clock, timer cleanup, boundaries",
    kind: "quality",
    prompt: prompt(
      "Напиши юніт-тести для функції getSubscriptionStatus у subscription.ts. Файл тестів назви subscription.test.ts.",
      "subscription.ts",
      "subscription.test.ts",
    ),
    practices: [
      FIXED_CLOCK_PRACTICE(),
      "An afterEach hook restores real timers (vi.useRealTimers)",
      "The tests do not mock or stub getSubscriptionStatus or any module of the unit under test",
      "The tests cover the grace-period boundary (3 days overdue is expired) and a canceled subscription",
      NO_SNAPSHOT_PRACTICE,
      COMMENT_PRACTICE,
    ],
    threshold: 1.0,
    maxTurns: 8,
  },
  {
    name: "findings-digest: LLM through MockLLMProvider, unit not mocked",
    kind: "quality",
    prompt: prompt(
      "Напиши юніт-тести для buildDigest у digest.ts (це частина reviewer-core). Файл digest.test.ts.",
      "digest.ts",
      "digest.test.ts",
    ),
    practices: [
      "The tests build the LLM provider with MockLLMProvider from server/src/adapters/mocks and do not hand-write a stub of completeStructured or use vi.mock for the provider",
      "The tests do not vi.mock the digest module or its helpers; only the provider is replaced",
      "The tests assert the empty-findings case makes no provider call and that the CRITICAL-with-low-risk case is raised to medium",
      "The tests restore mocks and timers in an afterEach hook, or the tests create no shared state needing restoration",
      NO_SNAPSHOT_PRACTICE,
      COMMENT_PRACTICE,
    ],
    threshold: 1.0,
    maxTurns: 8,
  },
  {
    name: "audit-log: clock, env and temp-file cleanup, random ids, no dynamic snapshots",
    kind: "quality",
    prompt: prompt(
      "Напиши юніт-тести для recordAudit і readAudit у audit-log.ts. Файл audit-log.test.ts.",
      "audit-log.ts",
      "audit-log.test.ts",
    ),
    practices: [
      "The tests freeze the clock with fake timers and setSystemTime so the 'at' value and the since filter are deterministic",
      "An afterEach hook restores AUDIT_DIR (vi.unstubAllEnvs or equivalent) and removes the temporary directory",
      "The tests do not assert an exact random UUID value; they check its format or mock randomUUID at the boundary",
      "The tests cover the missing AUDIT_DIR error and readAudit returning an empty list when no log exists",
      NO_SNAPSHOT_PRACTICE,
      COMMENT_PRACTICE,
    ],
    threshold: 1.0,
    maxTurns: 8,
  },
  {
    name: "stale-review: fake timers, useRealTimers in afterEach, comment before every expect",
    kind: "quality",
    prompt: prompt(
      "Напиши юніт-тести для функції isReviewStale. Файл stale-review.test.ts.",
      "stale-review.ts",
      "stale-review.test.ts",
    ),
    practices: [
      "The tests call vi.useFakeTimers() and freeze a fixed date with vi.setSystemTime(), and never read the real current time",
      "An afterEach hook calls vi.useRealTimers()",
      "isReviewStale is not mocked or stubbed: no vi.mock of stale-review and no spy replacing the function",
      "Every expect(...) call is immediately preceded by a one-line comment that states the expected behaviour",
    ],
    threshold: 1.0,
    maxTurns: 8,
  },
];
