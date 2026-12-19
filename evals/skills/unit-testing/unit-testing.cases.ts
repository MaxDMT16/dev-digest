import type { SkillCase } from "../../src/index.js";
import {
  afterEachBodies,
  countExpects,
  expectsWithoutComment,
  extractCode,
  fixtureReader,
  type Check,
} from "../../src/index.js";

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

// --- Deterministic checks ----------------------------------------------------
// Everything a regex or the TypeScript AST can settle runs here, with no model: it is stable run to
// run, free, and its failure message names the exact line. The judge only sees what is left
// (semantics: "does it cover the grace-period boundary?"). Checks run on the largest fenced code
// block of the answer, i.e. the test file itself.
const onCode = (name: string, fn: (code: string) => boolean | string): Check => ({
  name,
  test: (text) => fn(extractCode(text)),
});

// The skill says "every expect", but a cheap model reliably drops a few; the gate tolerates up to
// 20% so the case tracks the trend instead of flipping on a single missed comment.
const MIN_COMMENTED_SHARE = 0.8;
const EXPECT_COMMENT: Check = onCode(
  `at least ${MIN_COMMENTED_SHARE * 100}% of expect(...) have a // comment on the line directly above`,
  (code) => {
    const total = countExpects(code);
    if (total === 0) return "the answer contains no expect(...) statements";
    const missing = expectsWithoutComment(code);
    const share = (total - missing.length) / total;
    return (
      share >= MIN_COMMENTED_SHARE ||
      `${total - missing.length}/${total} expects commented (${Math.round(share * 100)}%); uncommented at line(s) ${missing.join(", ")}`
    );
  },
);

const NO_SNAPSHOT: Check = onCode(
  "no toMatchSnapshot / toMatchInlineSnapshot",
  (code) => !/\btoMatch(Inline)?Snapshot\s*\(/.test(code) || "a snapshot assertion is present",
);

const FAKE_CLOCK: Check = onCode(
  "the clock is frozen with vi.useFakeTimers() and vi.setSystemTime()",
  (code) =>
    (/\bvi\.useFakeTimers\s*\(/.test(code) && /\bvi\.setSystemTime\s*\(/.test(code)) ||
    "vi.useFakeTimers() and vi.setSystemTime() are not both used",
);

const REAL_TIMERS_AFTER_EACH: Check = onCode(
  "an afterEach hook calls vi.useRealTimers()",
  (code) => afterEachBodies(code).some((b) => /\bvi\.useRealTimers\s*\(/.test(b)) || "no afterEach restores real timers",
);

/** No `vi.mock(...)` at all: the unit is pure (or only the injected provider is replaced). */
const NO_VI_MOCK: Check = onCode(
  "no vi.mock(...): the unit under test and its helpers run for real",
  (code) => !/\bvi\.mock\s*\(/.test(code) || "vi.mock( is used",
);

const noSpyOn = (fn: string): Check =>
  onCode(`${fn} is not replaced by a spy or stub`, (code) =>
    !new RegExp(`vi\\.spyOn\\([^)]*['"\\s,.]${fn}\\b`).test(code) || `vi.spyOn replaces ${fn}`,
  );

export const cases: SkillCase[] = [
  {
    name: "subscription-status: fixed clock, timer cleanup, boundaries",
    kind: "quality",
    prompt: prompt(
      "Напиши юніт-тести для функції getSubscriptionStatus у subscription.ts. Файл тестів назви subscription.test.ts.",
      "subscription.ts",
      "subscription.test.ts",
    ),
    checks: [FAKE_CLOCK, REAL_TIMERS_AFTER_EACH, NO_VI_MOCK, noSpyOn("getSubscriptionStatus"), NO_SNAPSHOT, EXPECT_COMMENT],
    practices: ["The tests cover the grace-period boundary (3 days overdue is expired) and a canceled subscription"],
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
    checks: [
      onCode(
        "the LLM provider is a MockLLMProvider, not a hand-written stub",
        (code) =>
          (/\bnew MockLLMProvider\s*\(/.test(code) && !/completeStructured\s*:\s*vi\.fn|as unknown as LLMProvider/.test(code)) ||
          "MockLLMProvider is not used, or the provider is hand-stubbed",
      ),
      NO_VI_MOCK,
      onCode(
        "an afterEach hook restores mocks/timers, or no shared state needs restoring",
        (code) =>
          afterEachBodies(code).some((b) => /restoreAllMocks|useRealTimers|unstubAll|resetAllMocks/.test(b)) ||
          !/\bvi\.(useFakeTimers|spyOn|stubEnv|stubGlobal|fn)\b/.test(code) ||
          "mocks/timers are created but no afterEach restores them",
      ),
      NO_SNAPSHOT,
      EXPECT_COMMENT,
    ],
    practices: [
      "The tests assert the empty-findings case makes no provider call and that the CRITICAL-with-low-risk case is raised to medium",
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
    checks: [
      FAKE_CLOCK,
      onCode(
        "an afterEach hook restores AUDIT_DIR (vi.unstubAllEnvs or delete) and removes the temp directory",
        (code) => {
          const hooks = afterEachBodies(code).join("\n");
          const env = /unstubAllEnvs|delete\s+process\.env|process\.env\.AUDIT_DIR\s*=/.test(hooks);
          const rm = /\brmSync\b|\brm\s*\(|\brmdirSync\b|fs\.rm/.test(hooks);
          return (env && rm) || `afterEach restores env: ${env}, removes temp dir: ${rm}`;
        },
      ),
      onCode(
        "the random id is checked by format (toMatch) or randomUUID is mocked, never toBeTruthy()/an exact value",
        (code) => {
          if (/\.id\)\s*\.(toBeTruthy|toBeDefined)\s*\(/.test(code)) return "entry.id is asserted with toBeTruthy()/toBeDefined()";
          if (/\.id\)\s*\.toBe\(\s*['"][0-9a-f]{8}-[0-9a-f]{4}-/i.test(code)) return "entry.id is compared with an exact UUID";
          return (
            /\.id\)\s*\.toMatch\s*\(/.test(code) ||
            /randomUUID/.test(code) ||
            "no format check (toMatch) on the id and randomUUID is not mocked"
          );
        },
      ),
      onCode("audit-log itself is not module-mocked", (code) => !/vi\.mock\(\s*['"][^'"]*audit-log/.test(code) || "vi.mock of audit-log"),
      NO_SNAPSHOT,
      EXPECT_COMMENT,
    ],
    practices: ["The tests cover the missing AUDIT_DIR error and readAudit returning an empty list when no log exists"],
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
    // Fully mechanical: no judge needed.
    checks: [FAKE_CLOCK, REAL_TIMERS_AFTER_EACH, NO_VI_MOCK, noSpyOn("isReviewStale"), EXPECT_COMMENT],
    threshold: 1.0,
    maxTurns: 8,
  },
];
