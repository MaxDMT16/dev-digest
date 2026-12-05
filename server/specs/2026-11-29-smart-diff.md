# Smart Diff

Status: implemented
Date: 2026-11-29

Owner spec: contract, classification rules, route semantics and the "which findings count" rule. Linked specs: [client UI](../../client/specs/2026-11-29-smart-diff-ui.md) · [e2e flow](../../e2e/docs/specs/2026-11-29-pr-smart-diff-flow.md).

## Size & risk
Medium+ on both axes.
- Size: new module `src/modules/smart-diff/` and a new route; client component plus diff-viewer annotations; seed and e2e changes (>15 files across 3 packages).
- Risk: shared Zod contract change (`SmartDiffRole`) in both vendor copies; new route response shape; findings/review UI; TanStack Query keys; i18n structure; e2e seed assumptions (PR #482 `pr_files`).

## Context & problem
Files changed lists files in GitHub order, so lock files sit next to business logic, and findings live only on Agent runs. The reviewer cross-references file:line by hand.

State today (verified):
- `SmartDiffRole` (`core|wiring|boilerplate`), `SmartDiffFile`, `SmartDiffGroup`, `SmartDiff` exist in `vendor/shared/contracts/brief.ts` (both copies identical); `SmartDiffResponse = SmartDiff` in `review-api.ts`. No module serves them.
- `pr_files` has no order column. `GET /pulls/:id` deletes and re-inserts rows on each GitHub refresh, without a transaction (`modules/pulls/routes.ts`).
- "Current findings" = latest `kind='review'` per (pr, agent), null agent = one agent, dismissed excluded (`modules/pulls/findings-summary.ts`).
- Seed PR #482: 4 `pr_files` without patches, 2 findings, `filesCount: 9`.

## Goals & non-goals
Goals
- `GET /pulls/:id/smart-diff` classifies PR files by path into core → tests → wiring → docs → boilerplate (always 5 groups, that order) and reports per-file open-finding lines. Deterministic, no model call, works before the first review.
- Patterns, match precedence and display order live in one file: `src/modules/smart-diff/constants.ts`.
- `SmartDiffRole` gains `tests` and `docs` in both vendor copies, byte-identical.
- UI per the client spec.

Non-goals
- `pseudocode_summary` (needs an LLM): always `null`.
- Split-suggestion UI (`split_suggestion` is filled, `proposed_splits` is `[]`).
- Classification by content or repo-intel rank; anchoring on deleted lines; findings on files outside the PR; making the pulls refresh transactional.

## Design
### Contract
`SmartDiffRole = z.enum(['core', 'tests', 'wiring', 'docs', 'boilerplate'])`. Nothing else changes. Edit both `brief.ts` copies identically.

### Route
`GET /pulls/:id/smart-diff`, `{ params: IdParams, response: { 200: SmartDiffResponse } }`.
- 404 when the PR is not in the caller's workspace.
- `groups`: exactly 5 in `SMART_DIFF_ROLE_ORDER`; empty groups `files: []`; files sorted by `path`.
- `additions`/`deletions` from `pr_files`; `pseudocode_summary: null`.
- `finding_lines`: unique ascending `start_line` of findings with `dismissed_at IS NULL` and `file = path` from the latest `kind='review'` review of each agent (null agent = one agent). `[]` = none or no review.
- `split_suggestion`: `total_lines = Σ(additions+deletions)`, `too_big = total_lines > 1000`, `proposed_splits = []`.

### Module layout (onion)
- `constants.ts`: `SMART_DIFF_ROLE_ORDER`, `ROLE_MATCH_PRECEDENCE = ['boilerplate','tests','docs','wiring']` (core = fallback), `ROLE_PATTERNS`, `SMART_DIFF_TOO_BIG_LINES`. Regexes anchored, linear, no nested quantifiers (paths are author input).
- `classifier.ts` (pure): `classifyPath(path)`.
- `helpers.ts` (pure): `buildSmartDiff(files, openFindingAnchors)`.
- `repository.ts`: `pullInWorkspace`, `listFiles`, `openFindingAnchors`.
- `service.ts`: `SmartDiffStore` interface + `SmartDiffService({ store })`. No LLM/GitHub/Container dependency.
- `routes.ts`, `index.ts`; register in `modules/index.ts`.

### Classification rules (precedence boilerplate → tests → docs → wiring → core)
- boilerplate: lock files (`package-lock.json`, `npm-shrinkwrap.json`, `pnpm-lock.yaml`, `yarn.lock`, `bun.lock(b)`, `Cargo.lock`, `Gemfile.lock`, `poetry.lock`, `composer.lock`, `Pipfile.lock`, `uv.lock`, `go.sum`); `__snapshots__/`, `*.snap`; generated dirs (`dist/`, `build/`, `out/`, `coverage/`, `generated/`, `__generated__/`, `.next/`), `*.generated.*`, `*.gen.*`, `*.min.(js|css)`, `*.pb.go`, `*_pb2.py`, `migrations/meta/`; binary assets.
- tests: dirs `test/`, `tests/`, `__tests__/`, `__mocks__/`, `__fixtures__/`, `fixtures/`, `e2e/`, `spec/`; files `*.test.*`, `*.spec.*`, `*_test.go`, `*_test.py`, `test_*.py`.
- docs: `*.md`, `*.mdx`, `*.markdown`, `*.rst`, `*.adoc`; `docs/`, `doc/`; `LICENSE*`, `CHANGELOG*`, `NOTICE*`, `AUTHORS*`.
- wiring: barrels `index.(c|m)?(j|t)sx?`, `__init__.py`, `mod.rs`; `*.d.(c|m)?ts`; `config.(c|m)?(j|t)s`, `config/`, `*.config.*`; `tsconfig*.json`, `package.json`, `*.ya?ml`, `*.toml`, `*.ini`, dot-rc files, `Dockerfile`, `Makefile`, `Procfile`, `.env.example`, `.github/`, `requirements*.txt`, `go.mod`.

Disputed cases (all in the classifier test table):
| path | role | reason |
|---|---|---|
| `src/config.ts` | wiring | config surface; `src/config-parser.ts` stays core |
| `src/index.ts`, `types/global.d.ts` | wiring | barrel/declarations (a "fat" index.ts can't be detected by path) |
| `dist/index.d.ts` | boilerplate | generated-dir precedence |
| `src/__snapshots__/Button.test.tsx.snap` | boilerplate | snapshot beats `.test.` name |
| `package-lock.json` / `package.json` | boilerplate / wiring | lock vs manifest |
| `README.md`, `src/modules/x/README.md` | docs | location-independent |
| `test/README.md` | tests | tests precedence over docs |
| `test/fixtures/users.json`, `e2e/specs/05-pr-diff.flow.json` | tests | fixtures and flows |
| `server/specs/2026-11-29-x.md` | docs | `specs/` (plural) is not a test dir |
| `src/db/migrations/0013_x.sql` | core | reviewable schema change (`migrations/meta/` is boilerplate) |

### Client consumption
See the client spec. Query `["smart-diff", prId, headSha]`, gated on PR detail loaded and not fetching. Counters and dots use `finding_lines` (open only); inline comments use reviews filtered by the same latest-per-agent rule.

### Seed (e2e determinism; user-approved)
Inside `if (!pr)` for PR #482: add `test/middleware/ratelimit.test.ts`, `src/middleware/index.ts`, `package.json`, `docs/rate-limiting.md`, `package-lock.json` (9 files = `filesCount`; groups 3/1/3/1/1). Give `src/config.ts` a patch whose new line 12 is an added line (4 additions; placeholder value, no secret-like literal). `src/api/users.ts` keeps no patch so its finding exercises the outside-diff block.

## Affected packages & files
- server: `src/vendor/shared/contracts/brief.ts`, `src/modules/smart-diff/*`, `src/modules/index.ts`, `src/db/seed.ts`, `README.md`, `test/contracts.test.ts`, `test/smart-diff-*.test.ts`, `test/smart-diff.it.test.ts`.
- client / e2e: see linked specs.

## Risks & rollback
- Read during the `pr_files` re-insert window: client gating + `headSha` key + tolerant join.
- Latest-review rule duplicated (findings-summary, smart-diff repo, client helper): mirrored fixtures.
- Path-only heuristics misclassify some files; tunable in one file.
- Rollback: additive, no migration. Revert client, unregister module; seed rows harmless.

## Test plan
- Unit: classifier table; `buildSmartDiff`; 5-role contract parse.
- Integration (`*.it.test.ts`): response passes `SmartDiffResponse`; workspace 404; latest-per-agent; dismissed excluded; no reviews; mock LLM gets zero calls.
- Not covered automatically: refresh after a real LLM run; Accept/Dismiss in e2e; visual sticky.

## Open questions
None (empty groups are rendered; seed additions approved; `SMART_DIFF_TOO_BIG_LINES = 1000`, unused by UI).
