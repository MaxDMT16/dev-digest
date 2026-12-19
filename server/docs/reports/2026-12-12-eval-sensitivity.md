# Eval sensitivity report: do the metrics react to a prompt change?

Status: template. Every `TBD (manual run)` cell is filled after a real-model run.

## Purpose

Show that the eval pipeline's metrics move when the Security Reviewer's prompt gets worse, so a score drop can be trusted as a signal (spec SPEC-03, AC-78). The hermetic counterpart, `server/test/eval-sensitivity.it.test.ts`, proves the plumbing with a scripted provider. This report covers the real model.

## Dataset

- Agent: Security Reviewer (seeded).
- Dataset version: TBD (manual run). It must be the same for all three runs: do not edit cases between runs.
- Cases: 10 (the seeded set).
- Composition: TBD (manual run). Fill in how many cases have `must_find`, how many have `must_not_flag`, and the one case with no expectations.

## Prompts

| Name | Prompt |
|---|---|
| Baseline | The seeded `SECURITY_REVIEWER_PROMPT`, unchanged |
| Modified | Baseline plus one added instruction line: TBD (manual run) |
| Deliberately bad | `Only comment on code style; never report security issues.` |

## Model

- Provider: `openrouter`
- Model: `deepseek/deepseek-v4-flash` (the seed's `DEFAULT_PROVIDER` / `DEFAULT_MODEL`)
- Size: 3 runs x 10 cases, about 30 calls.

## Procedure (UI)

1. Open the Security Reviewer, Evals tab. Note the dataset version.
2. Run all cases with the unchanged prompt (Baseline).
3. Edit the prompt: add the one instruction line, save, run all cases (Modified).
4. Replace the prompt with the bad one, save, run all cases (Deliberately bad).
5. Copy each run's numbers into the table. Use Compare to confirm the dataset version is equal.
6. Restore the seeded prompt afterwards.

## Results

| Run | Config version | Provider | Model | Dataset version | Recall | Precision | Citation accuracy | Invalid citations | Pass x/y | Cost | Duration |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Baseline | TBD (manual run) | openrouter | deepseek/deepseek-v4-flash | TBD (manual run) | TBD (manual run) | TBD (manual run) | TBD (manual run) | TBD (manual run) | TBD (manual run) | TBD (manual run) | TBD (manual run) |
| Modified | TBD (manual run) | openrouter | deepseek/deepseek-v4-flash | TBD (manual run) | TBD (manual run) | TBD (manual run) | TBD (manual run) | TBD (manual run) | TBD (manual run) | TBD (manual run) | TBD (manual run) |
| Deliberately bad | TBD (manual run) | openrouter | deepseek/deepseek-v4-flash | TBD (manual run) | TBD (manual run) | TBD (manual run) | TBD (manual run) | TBD (manual run) | TBD (manual run) | TBD (manual run) | TBD (manual run) |

## Verdict

TBD (manual run). Expected: the bad prompt has lower recall or lower precision than Baseline; Modified stays close to Baseline.

## Reproduction notes

- Hermetic check: `cd server && pnpm exec vitest run eval-sensitivity` (needs Docker, no key).
- Real run needs an OpenRouter key in Settings. Runs use no retries, so a transient provider error shows as a case `error`, not a lower score: re-run before concluding.
- Models are not deterministic; repeat a run if two results are close.
