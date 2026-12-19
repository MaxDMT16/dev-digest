# Review pipeline

How `reviewPullRequest` turns a diff into a grounded review. Entry point: `src/review/run.ts`. The engine is pure: the only side effect is the injected `LLMProvider` (`src/review/run.ts:14-27`).

`server` and `agent-runner` do not install this package. They compile this TypeScript source through the tsconfig alias `@devdigest/reviewer-core` (`../reviewer-core/src/index.ts`, see `agent-runner/tsconfig.json:24`). Any change here is a change in both, so run the server typecheck and unit tests as well (see `../AGENTS.md`).

## Stages

```mermaid
flowchart TD
  A[assemblePrompt<br/>injection guard + fenced untrusted blocks] --> B{selectMode}
  B -->|single-pass| C[1 x completeStructured<br/>whole diff, label 'all files']
  B -->|map-reduce| D[N x completeStructured<br/>one per file, label = path]
  C --> E[reduceReviews]
  D --> E
  E --> F[groundFindings<br/>mandatory gate]
  F --> G[scoreFromFindings<br/>over survivors only]
  G --> H[ReviewOutcome]
  H -.caller.-> I[countBlockers<br/>deterministic]
```

1. **`assemblePrompt`** (`src/prompt.ts:156`). Appends `INJECTION_GUARD` (security rule plus the English-only language rule) to the agent's system prompt (`prompt.ts:157`). All untrusted text is wrapped by `wrapUntrusted` in `<untrusted source="...">` blocks: PR description, derived intent, repo map, project context, callers and the diff (`prompt.ts:39-43,183-199`). Skills and memory are not fenced. Optional sections are omitted when empty. Caps: PR description 4000 characters (`prompt.ts:46`), intent 2000 (`prompt.ts:49`). It is called once up front for the whole-diff trace assembly, then once per chunk (`run.ts:185,217`).
2. **Mode selection** (`run.ts:156-162`). `single-pass` always runs one call. `map-reduce` runs one call per file when the diff has more than one file, otherwise single-pass. `auto` (default) picks map-reduce only when total changed lines exceed the threshold (default 400, `run.ts:30`) and there is more than one file.
3. **`completeStructured`** per chunk (`run.ts:220-227`). Before each call `checkCancelled` runs; a function that throws aborts the run. The structured call retries up to `maxRetries` (default 2). Every completed call produces a `ModelCallUsage` (`run.ts:229-238`).
4. **`reduceReviews`** (`src/review/reduce.ts:43`). One partial is returned as is. Several: findings concatenated, worst verdict wins, mean score, summaries joined.
5. **`groundFindings`** (`src/grounding.ts:52`), the mandatory gate. A finding is kept only if its file is in the diff and its line range intersects a hunk's new-side lines. Kinds `secret_leak`, `lethal_trifecta`, `phantom`, `hook` only need the file to be in the diff (`grounding.ts:16,66-70`). Dropped findings keep a reason.
6. **`scoreFromFindings`** (`reduce.ts:27`) over the survivors only: `100 - penalty`, with CRITICAL 35, WARNING 12, SUGGESTION 3, clamped to 0-100. The model's own score is discarded (`run.ts:267`).
7. **`countBlockers`** (`src/output/to-review.ts:48`) is not called by `reviewPullRequest`. The caller applies it to the surviving findings with the agent's `ciFailOn` (the server does at `server/src/modules/reviews/run-executor.ts:366`). It is deterministic: the number of findings at or above the gate severity, `never` gives 0.

## Outcome (`ReviewOutcome`, `run.ts:116-136`)

| Field | Meaning |
|-------|---------|
| `review` | Reduced review: `findings` = survivors, `score` recomputed |
| `grounding` | Summary string such as `3/4 passed` |
| `dropped` | `{ finding, reason }[]` removed by grounding. Always set by `reviewPullRequest` |
| `mode` | `single-pass` or `map-reduce` |
| `assembly` | `PromptAssembly` for the trace. Single-pass: the one call. Map-reduce: the whole-diff assembly |
| `chunks` | `{ label }[]`, one per model call |
| `tokensIn`, `tokensOut` | Sums over calls |
| `costUsd` | Sum, or `null` as soon as any call reports no cost (never coerced to 0) |
| `raw` | Raw model outputs joined by `\n---\n` |
| `calls?` | One `ModelCallUsage` per completed call, in order. Optional so hand-built outcomes still compile; `reviewPullRequest` always sets it |

`ModelCallUsage` (`run.ts:45-56`): `label` (`all files` or the file path), `model` (the provider's reported model, else the requested one), `tokensIn`, `tokensOut`, `costUsd` (`number | null`), `ms`, optional `attempts`.

## Event stream

`ReviewInput.onEvent` receives `{ kind, msg, data? }`. In order (`run.ts:192-261`):

1. `info`: mode announcement.
2. Per chunk: `tool` (`data: { file }`), then `result` with `data: { modelCall }`, the usage of that call.
3. `result`: reduced count, verdict and score (no `data`).
4. `info` per grounding drop, then `result` with the grounding summary.

`modelCallFromEvent` (`run.ts:139`) is the pure guard that extracts and type-checks `data.modelCall` from a `result` event; it returns `undefined` for anything else. The server uses it to collect calls as they complete, so a run that fails midway still lists the finished calls.

## Injectable clock

`ReviewInput.now?: () => number` defaults to `Date.now` and is used only to time each `completeStructured` call (`ModelCallUsage.ms`, `run.ts:205,219,228`). Tests pass a fake clock to get deterministic `ms`.

## Invariants (unchanged by SPEC-04)

- Pure: no DB, GitHub or filesystem access; the only side effect is the injected `LLMProvider`.
- The grounding gate is mandatory and runs once, after the reduce, on every path.
- The score is recomputed from surviving findings; the model's score and line references are never trusted.
- Untrusted content is always fenced with `wrapUntrusted` and the injection guard is appended to every system prompt.
- `INJECTION_GUARD` and `wrapUntrusted` text and behavior are unchanged.
- With no optional inputs the prompt stays byte-identical to the earlier shape (`INSIGHTS.md`: intent and project-context entries). `assemblePrompt(base)` equals `{...base, projectDocs: []}`.
- Strategy selection, the 400-line threshold and the retry default (2) are unchanged.
- The per-call data (`calls`, `data.modelCall` on events, `now`) is observation only: it does not change which findings survive or the score.

## Where the extra data goes

The server turns `calls`, `assembly` and `dropped` into the run trace (`model_calls`, `prompt_block_tokens`, `grounding_rejected`); see [../../server/docs/multi-agent-review.md](../../server/docs/multi-agent-review.md).
