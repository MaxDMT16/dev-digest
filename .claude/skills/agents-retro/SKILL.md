---
name: agents-retro
disable-model-invocation: true
argument-hint: "[sessionId|path/to/session.jsonl ...] [--mermaid] [--no-ledger]"
description: Manual-only (user runs /agents-retro) retro of the subagents a Claude Code session launched — "which agents ran", "agent tree", "nesting level", "how much did the agents cost", "were the agents efficient", "ретро агентів сесії", "скільки коштували агенти" — showing the spawn tree with depth, tokens and USD per agent, then what worked well and what to improve, plus one trend row in docs/retros/ledger.md. Structural and numeric view only; for friction in the repo setup use run-retro-session afterwards.
---

# Agents retro

Reads the transcripts of one session (or several, when one run was split over worktrees) and reports who spawned whom, what each agent cost, and whether it was worth it. The result goes to the chat **and** as one row to `docs/retros/ledger.md`. Everything comes from structural fields (spawn metadata, `usage`, timestamps, tool names). Never open or quote prompts or answers.

The script is plain Node >= 22, no dependencies. Run it from the repo root. `S=.claude/skills/agents-retro`.

## Steps

1. **Collect.** `node $S/scripts/analyze.mjs [sessionId|path] [--mermaid]`. With no argument it takes the newest session of this project and sets `session.fallbackToLatest: true`; say so in the report, because the newest file may be the session you are in. Use `--mermaid` only if the user asked for a diagram or the tree has depth 2 or more. With several sessions run it once per session and give each its own header and tree, with shared findings; ids from other worktrees of this repo are found too.
2. **Report in chat**, in this order and in the user's language:
   1. **Header:** session id, active time, agent count, max depth. Cost: computed total vs `cost-state` and the difference in %. Main thread vs subagents, in $ and tokens (tokens include cache reads).
   2. **Tree:** print `tree` as is in a code block. If `mermaid` is present, add it as a ` ```mermaid ` block.
   3. **Where the money went:** a table by agent `type` (count, tokens, $) and by model (from `byModel`; use `costStateUSD` where `computedUSD` is null).
   4. **Worked well / To improve:** apply [rubric.md](rubric.md) to `signals`, `agents` and `totals`. Each point names the agent or type and the number behind it. Largest money or time first.
   5. **Not known:** every entry of `flags` in plain words (models without a verified price, token gap to `cost-state`, agents without `meta.json`). Do not hide them to make the report cleaner.
3. **Write the ledger row** (skip only with `--no-ledger`).
   1. Ask the user in one `AskUserQuestion` for what transcripts cannot show: merge conflicts, human review time, reruns, and the PR of the green merge if there was one. Skip what the user already told you. If the user does not know or cannot answer, leave the flag out: the row shows `n/a`. Never fill these from your own estimate, and never turn "unknown" into 0.
   2. If a PR was merged, take the end time from `gh pr view <n> --repo MaxDMT16/dev-digest --json mergedAt` (the last PR when there are several).
   3. Run `node $S/scripts/ledger.mjs <sessionId>... --label <slug> --recommendation '<text>' [--conflicts <n>] [--review <1h20m>] [--reruns <n>] [--end <mergedAt>]`. Pass the `session.id` values from step 1. One run is one row: two agents in two worktrees are one call with the ids of every session of both (spec, plan and implementation may be separate sessions; if one looks missing, say so). `--label` is a kebab-case name of the feature or run. `--recommendation` is the top "To improve" point as one short English sentence, target and change; keep the single quotes, because `$` in double quotes is eaten by the shell.
   4. Show the printed row in the chat. Its cost is the larger of `cost-state` and the computed total per session, so it can differ from the header. If the script refuses (a fork, a session with no subagents, a row that already exists), report its message; use `--force` only if the user asks for a second row.
4. **Hand off.** End with one line: for friction in prompts, hooks and repo guidance run `/run-retro-session` on the same session. Do not run it yourself.

## Rules

- `costUSD: null` means no verified price for that model. Show `n/a`, never estimate. Prices live in [pricing.json](pricing.json) and were fitted from `cost-state`; when a new model appears, add it there only after checking the fit against a session where `cost-state` is available.
- The computed total is a lower bound when `flags` mention a token gap: some calls (side queries, compaction) have no transcript.
- Durations are active time: gaps over 10 minutes (an agent resumed later) are not counted.
- Output is JSON with no message bodies. Keep it that way: if you extend the script, read ids, numbers and names only.
- The ledger row is the only file write, and only through `ledger.mjs`: never edit or reorder `docs/retros/ledger.md` by hand. Do not edit agent definitions or other files. Recommend, and let the user decide. Do not commit the row; mention that it is uncommitted.
- The ledger is committed to git: `--label` and `--recommendation` hold agent names, paths and numbers only, no prompt or answer text.

## Verify the script

`node --test $S/scripts/*.test.mjs`
