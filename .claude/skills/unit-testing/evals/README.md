# unit-testing evals

Four cases, each a small comment-free fixture the agent must write `*.test.ts` for, graded against the six rules in `../SKILL.md`.

| Case | Fixture | Stresses |
|------|---------|----------|
| `subscription-status` | `subscription.ts` | fixed clock, timer cleanup, boundaries |
| `findings-digest` | `digest.ts` | LLM through `MockLLMProvider`, no mocking of the unit |
| `audit-log` | `audit-log.ts` | clock + env + temp-file cleanup, random ids, no dynamic snapshots |
| `stale-review` | `stale-review.ts` | `vi.useFakeTimers` + `setSystemTime`, `useRealTimers` in `afterEach`, unit not mocked, comment before every `expect` |

Case layout (format in skill-creator `references/schemas.md`): `prompt.md`, `case.yaml`, `graders/NN-*.md` (one assertion each), `files/` (fixture), `place-files.sh`. Fixtures must stay free of hint comments.

## Run (with vs without the skill)

Needs `reviewer-core/node_modules` (`npm ci` there). Fixtures import `@devdigest/shared` and tests import `server/src/adapters/mocks.ts`, so runs are staged inside `reviewer-core/.eval/` (not committed; `collect` removes it).

```sh
WS=<scratch>/unit-testing-workspace/iteration-N
.claude/skills/unit-testing/evals/eval.sh setup $WS
# per case and config, spawn a subagent: with_skill reads ../SKILL.md, without_skill must not.
# Each works in reviewer-core/.eval/<case>/<config>/ and runs:
#   cd reviewer-core && npx vitest run --config .eval/vitest.config.ts .eval/<case>/<config>
.claude/skills/unit-testing/evals/eval.sh collect $WS   # copies tests to outputs/, prints metrics
```

Grade with code: `node check.mjs $WS [--only <case>[/<config>]] [--write]` (Node >= 22, uses `typescript` from `reviewer-core/node_modules`). One check per file in `graders/`, matched by the slug after `NN-`; `--write` saves `grading.json` per run. Static checks use the TS AST; `tests-pass` runs vitest on the fixture; `boundary-cases`, `asserts-provider-calls` and `missing-env` are mutation checks (the tests must fail on a deliberately broken fixture). A grader file with no check in `check.mjs` is reported as `--` (needs a judge). The comment check is strict: each `expect` needs its own comment on the line above.

Otherwise grade each run into `grading.json` (assertions = the `graders/` files), aggregate with skill-creator's `scripts.aggregate_benchmark` and open the viewer with `eval-viewer/generate_review.py`. `eval.sh metrics` gives mechanical numbers (expects vs commented expects, fake timers, afterEach, snapshots, MockLLMProvider) to ground the grading.

## Iteration 1 (2026-12-09)

With skill 90% vs 76% without (7 assertions x 3 cases, 1 run each). The skill won on comments-before-expect and on the fake LLM provider; clock/cleanup/no-snapshot rules were already followed by the baseline. Known gap: agents put one comment over a group of consecutive `expect`s, so the comment rule needs clarifying before iteration 2.

## LLM graders on CI

The `type: llm` graders are judged by Haiku. `run-llm-graders.sh` pins it with `--judge-model haiku` (override with `JUDGE_MODEL=...`) instead of relying on the CLI default; CI should call it rather than `claude plugin eval` directly. The code graders (`check.mjs`) use no model.
