
## Codebase Patterns

- 2026-11-29 PR intent section (`specs/2026-11-29-pr-intent-prompt-section.md`): `assembly.intent` holds the whole rendered `## PR intent` section (heading, trusted framing line, fenced body), not the bare summary. The section sits between `## PR description` and `## Skills / rules`, is capped at `MAX_INTENT_PROMPT_CHARS` (2000) and fenced as `pr-intent`. With no intent (or a blank summary) the prompt must stay byte-identical to the pre-feature output; `test/prompt.test.ts` compares against it, so keep that when editing `assemblePrompt`.

- 2026-12-06 Project Context (`specs` in `server/specs/2026-12-06-project-context.md`): `ReviewInput.projectDocs` / `renderProjectContextSection(docs)` render one fenced block per document under `## Project context`, label = path with characters outside `[A-Za-z0-9._/ -]` replaced by `_`, document text has `</untrusted>` case/space variants rewritten to `<\/untrusted>`. A non-empty `projectDocs` REPLACES the legacy `specs: string[]` section; `assembly.specs` is then the whole section (heading included), while in legacy mode it is still the bare fenced blocks, so its shape depends on the mode. `assemblePrompt(base)` is byte-identical to `{...base, projectDocs: []}`. To test neutralisation count `</untrusted>` occurrences (the neutralised form `<\/untrusted>` does not match). `INJECTION_GUARD` and `wrapUntrusted` were deliberately left unchanged; the case-sensitivity gap in `wrapUntrusted` (Open Questions) still applies to every other section.

## Recurring Errors & Fixes

- In a fresh worktree `npm run typecheck` fails with `Cannot find type definition file for 'node'` and `npm test` with `vitest: command not found`: run `npm ci` first (leaves `package-lock.json` unchanged). The `server` typecheck needs it too, because it type-checks this source.

## Open Questions

- `wrapUntrusted` (`src/prompt.ts`) strips only the exact lowercase `</untrusted>`, so variants such as `</UNTRUSTED>` pass through. Derived intent, issue and doc text now go through it as well. No concrete exploit was shown; hardening candidate (existing code, not changed here).
