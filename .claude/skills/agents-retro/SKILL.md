---
name: agents-retro
disable-model-invocation: true
argument-hint: "[sessionId|path/to/session.jsonl] [--mermaid]"
description: Manual-only (user runs /agents-retro) retro of the subagents a Claude Code session launched — "which agents ran", "agent tree", "nesting level", "how much did the agents cost", "were the agents efficient", "ретро агентів сесії", "скільки коштували агенти" — showing the spawn tree with depth, tokens and USD per agent, then what worked well and what to improve. Structural and numeric view only; for friction in the repo setup use run-retro-session afterwards.
---

# Agents retro

Reads the transcripts of one session and reports who spawned whom, what each agent cost, and whether it was worth it. Everything comes from structural fields (spawn metadata, `usage`, timestamps, tool names). Never open or quote prompts or answers.

The script is plain Node >= 22, no dependencies. Run it from the repo root. `S=.claude/skills/agents-retro`.

## Steps

1. **Collect.** `node $S/scripts/analyze.mjs [sessionId|path] [--mermaid]`. With no argument it takes the newest session of this project and sets `session.fallbackToLatest: true`; say so in the report, because the newest file may be the session you are in. Use `--mermaid` only if the user asked for a diagram or the tree has depth 2 or more.
2. **Report in chat**, in this order and in the user's language:
   1. **Header:** session id, active time, agent count, max depth. Cost: computed total vs `cost-state` and the difference in %. Main thread vs subagents, in $ and tokens (tokens include cache reads).
   2. **Tree:** print `tree` as is in a code block. If `mermaid` is present, add it as a ` ```mermaid ` block.
   3. **Where the money went:** a table by agent `type` (count, tokens, $) and by model (from `byModel`; use `costStateUSD` where `computedUSD` is null).
   4. **Worked well / To improve:** apply [rubric.md](rubric.md) to `signals`, `agents` and `totals`. Each point names the agent or type and the number behind it. Largest money or time first.
   5. **Not known:** every entry of `flags` in plain words (models without a verified price, token gap to `cost-state`, agents without `meta.json`). Do not hide them to make the report cleaner.
3. **Hand off.** End with one line: for friction in prompts, hooks and repo guidance run `/run-retro-session` on the same session. Do not run it yourself.

## Rules

- `costUSD: null` means no verified price for that model. Show `n/a`, never estimate. Prices live in [pricing.json](pricing.json) and were fitted from `cost-state`; when a new model appears, add it there only after checking the fit against a session where `cost-state` is available.
- The computed total is a lower bound when `flags` mention a token gap: some calls (side queries, compaction) have no transcript.
- Durations are active time: gaps over 10 minutes (an agent resumed later) are not counted.
- Output is JSON with no message bodies. Keep it that way: if you extend the script, read ids, numbers and names only.
- Do not edit agent definitions or other files as part of this skill. Recommend, and let the user decide.

## Verify the script

`node --test $S/scripts/analyze.test.mjs`
