# Multi-agent review (server)

Run 2 to 5 enabled agents in parallel on one pull request, then compare their findings by location. Code: `src/modules/reviews/` (`routes.ts`, `multi-run-service.ts`, `multi-run-helpers.ts`, `multi-run-grouping.ts`, `trace-additions.ts`, `constants.ts`, `repository/multi-run.repo.ts`). Spec: [../specs/2026-12-19-multi-agent-review.md](../specs/2026-12-19-multi-agent-review.md). Engine side: [../../reviewer-core/docs/pipeline.md](../../reviewer-core/docs/pipeline.md).

`MultiRunService` has narrow deps (store, launcher, clock) and no LLM, GitHub or git access, so reading, grouping and estimating never call a model (`multi-run-service.ts:1-4`).

## Routes (`routes.ts:67-111`)

| Route | Result |
|-------|--------|
| `POST /pulls/:id/multi-agent-runs` body `{agent_ids}` | 201 `{multi_agent_run_id, runs[{run_id, agent_id, agent_name}]}`. Rate limit `REVIEW_START_RATE_LIMIT` (10 per minute), shared with `POST /pulls/:id/review` (`constants.ts:23`) |
| `GET /multi-agent-runs` | The 10 newest runs of the workspace (`MULTI_RUN_RECENT_LIMIT`, `constants.ts:17`) |
| `GET /multi-agent-runs/:id` | One run with per-agent results, findings and location groups |
| `GET /pulls/:id/multi-agent-runs/latest` | `{run: summary or null}` |
| `GET /pulls/:id/agent-estimates` | One entry per enabled agent with its `last_run` hint |

Unknown PR or run id gives 404 (`multi-run-service.ts:36,77,89,97`).

## Start lifecycle

```mermaid
sequenceDiagram
  participant C as Client
  participant S as MultiRunService.start
  participant R as MultiRunRepository
  participant L as ReviewService.launchRuns
  participant E as executeRuns (parallel)
  C->>S: POST agent_ids
  S->>R: pullInWorkspace, listEnabledAgents
  S->>S: validateSelection (count, ids)
  S->>R: createMultiRun
  Note over R: one tx, pg_advisory_xact_lock per PR
  alt a run of this PR is still running
    R-->>S: active
    S-->>C: 409 multi_agent_run_active
  else
    R-->>S: multi id + one running agent_run per agent
    S->>L: launch (fire-and-forget)
    S-->>C: 201
    L->>E: all jobs, parallel
  end
```

1. **Validation** (`multi-run-helpers.ts:27-53`). The count must be within `MULTI_AGENT_MIN_AGENTS`..`MULTI_AGENT_MAX_AGENTS` (2..5 per the route comment), checked first; failure is a validation error with `reason: 'agent_count'`, `min`, `max`, `received`. Then ids: missing, foreign-workspace and disabled ids count as unknown, repeated ids as duplicates; failure is `reason: 'invalid_agents'` with `unknown_agent_ids` and `duplicate_agent_ids`. Agents keep the request order.
2. **Start transaction** (`multi-run.repo.ts:63-111`). One transaction takes `pg_advisory_xact_lock(hashtextextended('multi_agent_run:' + prId, 0))`, so two concurrent starts for one PR cannot both pass the active check. If any `agent_runs` row of a multi-run of this PR and workspace has status `running`, it returns `active`. Otherwise it inserts the `multi_agent_runs` row and one `agent_runs` row per agent (`status: 'running'`, `source: 'local'`, `multiAgentRunId` set).
3. **409** (`multi-run-service.ts:55-61`). A `ConflictError` with `code = 'multi_agent_run_active'` (`constants.ts:20`) and details `{active_multi_agent_run_id}`.
4. **Launch** (`service.ts:150-190`). Fire-and-forget after the 201 data is built. It loads the pull, repo and agents; a missing pull, repo or agent fails the affected runs with a reason instead of leaving them `running`. Then `executeRuns(..., {parallel: true})`.
5. **Parallel only for multi-runs** (`run-executor.ts:190-196`). With `parallel`, jobs run through `Promise.allSettled`; the default (`POST /pulls/:id/review`) stays sequential. The diff and stored intent are loaded once and shared; a diff load failure fails every queued run. A failure in one agent is isolated and does not stop the others.

## Derived status and the reaper

There is no stored status on `multi_agent_runs`. A multi-run is `running` while any of its agent runs is `running`, otherwise `finished` (`multiRunStatus`, `multi-run-helpers.ts:56-58`). The same rule backs the 409 check.

The reaper runs on boot (`app.ts:83`, `ReviewService.reapStaleRuns`). It sets every `agent_runs` row still `running` to `failed`, keeping an existing error or else using the reaped-run message (`repository/run.repo.ts:108-118`). That ends orphaned multi-runs, so they become `finished` and unblock new starts.
## Grouping rule (`multi-run-grouping.ts`)

Pure function `groupFindings(agents, findings)`; no model call. Two findings match when all hold:

- they belong to different agent runs;
- same file after `normalizePath` (trim, strip leading `./` repeatedly, case-sensitive);
- line ranges overlap (`end = max(start, end_line ?? start)`);
- similarity `S >= 0.35`.

```
S = 0.8 * Jaccard(titleTokens) + 0.2 * [categories equal]
```

Constants in `constants.ts:40-42`: `GROUP_TITLE_WEIGHT 0.8`, `GROUP_CATEGORY_WEIGHT 0.2`, `GROUP_SIMILARITY_THRESHOLD 0.35`. Title tokens: NFKC, lowercase, split on non-letter/digit, drop the stop words in `GROUP_STOP_WORDS`. Two empty token sets give Jaccard 0.

Examples from `constants.ts:33-38`:

- "Magic number 3600" vs "Magic number for timeout", different categories: tokens `{magic, number, 3600}` and `{magic, number, timeout}`, Jaccard 2/4 = 0.5, S = 0.4, match.
- "Hardcoded secret" vs "Missing input validation", same category: Jaccard 0, S = 0.2, no match.

Matching is transitive (union-find), so a group can chain A-B and B-C. Findings are sorted by file, start, end, run id, finding id first, so the result is deterministic. A group's range is the union of its members; its title is that of the highest-severity member (CRITICAL > WARNING > SUGGESTION, ties go to the earliest in sort order). The key is `file:start:firstFindingId`. Groups are sorted by file, start, end, key.

## Cells and conflicts

Each group has one cell per agent run, in the run order. Cell `state`:

| State | When |
|-------|------|
| `flagged` | the agent has at least one finding in the group (`finding_ids` lists them) |
| `did_not_flag` | agent run is `done` with no finding in the group |
| `failed` / `cancelled` | the agent run has that status |
| `running` | any other status |

`conflict` is true when any cell is `did_not_flag`, or the group's findings have more than one distinct severity (`multi-run-grouping.ts:151-152`). A `failed`, `cancelled` or `running` cell alone does not make a conflict. A group where every agent flagged with the same severity is an agreement.

Agents in the detail are sorted by name ascending (unnamed last), then run id (`multi-run-helpers.ts:91-102`).

## Totals (`multiRunTotals`, `multi-run-helpers.ts:62-88`)

- `duration_ms`: while running, `now - multi ranAt` and `duration_in_progress: true`. When finished, the latest `agent.ranAt + durationMs` minus the multi-run `ranAt` (wall clock, not a sum); `null` if no agent has a duration.
- `cost_usd`: sum of known agent costs; `null` if none is known. `cost_partial` is true when some, not all, are known. An unknown cost is never counted as 0.

Seed example (`src/db/seed-multi-agent.ts:3-12`): PR #482 of `acme/payments-api` with the Security Reviewer run (8.2 s, $0.014, 2 findings) and a Performance Reviewer run (6.1 s, $0.011, 1 finding), started 1 s apart. The seed documents totals of 9.2 s and $0.025, one agreement (`src/api/users.ts:45-52`, WARNING from both) and one conflict (`src/config.ts:12`, only Security flagged it).

## Estimates

`GET /pulls/:id/agent-estimates` returns every enabled agent. `last_run` is `{run_id, duration_ms, cost_usd, summary}` from that agent's newest `done` run on this PR with `source = 'local'`, or `null` (`multi-run.repo.ts:127-161`). CI runs (`source = 'ci'`), failed and cancelled runs are ignored. The summary comes from the run's `kind = 'review'` review row. The rule is applied in SQL (`DISTINCT ON agent_id`, newest `ran_at` first).

## Trace additions (`trace-additions.ts`, written by `run-executor.ts:375-414`)

- `prompt_block_tokens`: estimated input tokens per prompt block, `ceil(utf8 bytes / 4)`, `method: 'utf8_bytes_div_4'`. Absent blocks are `null`, never 0. `user_total` is the whole user message; `diff_and_task` is `user_total` minus the user-side blocks (PR description, intent, skills, memory, repo map, specs, callers), floored at 0. `system` is counted separately.
- `model_calls`: one entry per engine call (`label`, `model`, `tokens_in`, `tokens_out`, `cost_usd`, `ms` rounded). Unknown cost stays `null`. It is also written on failure or cancellation: `calls` is collected from `result` events through `modelCallFromEvent`, outside the `try`, so calls that finished before the error are listed (`run-executor.ts:227,327-331,462`).
- `grounding_rejected`: `{title, file, start_line, end_line, reason}` per finding dropped by grounding, from `outcome.dropped`. Only the success trace has it (and `prompt_block_tokens`); the failure trace built by `traceFromBuffer` carries `model_calls` but not these two.
- `tool_calls[].ms` uses the measured per-call `ms` when the number of calls equals the number of chunks; otherwise an even split of the run duration, with a log line saying so (`run-executor.ts:369-401`).
- `trace.config.source` is `'local'` for these runs. The trace is saved before the run is marked `done`, so `done` implies a readable trace (`run-executor.ts:416-418`).
