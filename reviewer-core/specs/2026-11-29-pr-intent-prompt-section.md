# PR intent prompt section

Status: implemented
Date: 2026-11-29

Owner: the [server spec](../../server/specs/2026-11-29-intent-layer.md), which derives and stores the intent. This spec covers only how the review engine renders it.

## Size & risk
Medium: it changes prompt text and the `PromptAssembly` trace contract. `server` is affected: it type-checks against this source and owns the shared `trace.ts` copy.

## Context & problem
The engine receives only the raw PR description. It has no structured statement of why the PR exists, so findings cannot be weighed against the author's motivation.

## Goals & non-goals
Goals
- Accept an optional, already-derived intent and render it as a fenced, length-capped section in the user message.
- Record it in the prompt assembly trace.
- Leave the prompt byte-identical when no intent is given.

Non-goals
- Deriving intent (that is server-side); changing `INJECTION_GUARD` (it already treats derived intent as untrusted and says intent never turns a real defect into zero findings).

## Design
- `prompt.ts`: export `PromptIntent { summary; inScope[]; outOfScope[]; riskAreas[]; confidence: 'high'|'medium'|'low' }`; add `PromptParts.intent?`; add `MAX_INTENT_PROMPT_CHARS = 2000`.
- Placement: `## PR intent` after `## PR description` and before `## Skills / rules`.
- Content: a trusted framing line stating the intent was derived automatically (with the confidence value), is context only, and never narrows or waives the review (out-of-scope items may still contain real defects), followed by the body passed through `wrapUntrusted('pr-intent', …)` after capping, so a closing fence in the text is escaped.
- If `intent` is undefined or its summary is blank, the section is omitted.
- `review/run.ts`: add `ReviewInput.intent?: PromptIntent` and pass it into the prompt parts. Export `PromptIntent` from `src/index.ts`.
- `PromptAssembly.intent` (nullish) in `trace.ts` holds the rendered section, or `null`.

## Affected packages & files
`reviewer-core/src/{prompt.ts,review/run.ts,index.ts}`, `reviewer-core/test/{prompt,run}.test.ts`, and `server/src/vendor/shared/contracts/trace.ts` (plus the client copy). The server type-checks against this source, so run server typecheck and unit tests too.

## Risks & rollback
- Prompt injection through the intent text: fenced, capped, and covered by the existing guard.
- Rollback: omit the field; the prompt returns to today's output.

## Test plan
Stubbed-model tests in the existing style: section rendered, fenced, capped, ordered between the description and the skills; byte-identical prompt without intent; closing-fence escaping; `assembly.intent` set or `null`; pass-through from `reviewPullRequest`. Then the server typecheck and unit tests.

## Open questions
None.
