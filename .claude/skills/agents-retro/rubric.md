# Efficiency rubric

Input is the `signals`, `agents`, `totals`, `byModel` and `flags` from `analyze.mjs`. Judge from numbers only. Do not read agent prompts or answers. Every finding names an agent (or the whole session) and a number from the JSON.

## Signals the script computes

| `kind` | Good? | Meaning | Typical advice |
|---|---|---|---|
| `expensive-model-on-mechanical-role` | no | Explore / researcher / plan-verifier / architecture-reviewer / doc-writer ran on opus | Pin `model: sonnet` (or haiku) in the agent frontmatter or in the spawn call |
| `model-differs-from-agent-definition` | no | The model in `.claude/agents/<type>.md` is not the one that ran | Find the override (spawn `model` param, session default) and decide which is right |
| `model-matches-definition` | yes | Ran on the model its definition asks for | Keep |
| `low-cache-hit` | no | Cache read under 50% of input on an agent over 50k tokens | Shorten the changing prefix, keep the stable context first, avoid re-sending large files |
| `high-cache-hit` | yes | Cache read at or above 80% | Keep |
| `deep-nesting` | no | Agent at depth 2 or more | Ask if the parent could do the work or if the main session should fan out instead; every level adds a full context and a summary hop |
| `heavy-for-little-work` | no | At least 25% of subagent cost with 3 or fewer tool calls | Context too large for the job: narrow the brief, pass file paths instead of text, or do it inline |
| `duplicate-description` | no | Several agents with the same description | Overlapping work or a retry loop: check if one run could have covered the rest |
| `parallel-siblings` | yes | Agents of one parent overlapped in time | Keep, this is the cheap way to cut wall time |
| `serial-foreground-siblings` | no | 3+ foreground agents ran one after another | Check if they were independent; if so, start them in one message or as background |

## Judgement the model adds

1. **Cost shape.** Which 1 to 3 agents or types hold most of the subagent cost? Is that where the value was (implementation, verification) or in overhead (reviews, re-reviews, fix rounds)? A fix loop that ran more than 3 rounds is worth naming with its total.
2. **Role fit.** Compare each agent type with its role in `.claude/agents/README.md`. A cheap role should be a cheap model. A hard design or fix task on opus is not a problem by itself.
3. **Main vs subagents.** If the main thread is above about 40% of the total, the orchestration context is heavy: long session, many tool results kept in context. Say so.
4. **Outcome.** `status` unfinished or a very short agent with a high cost can mean a failed or abandoned run. Name it, do not guess why.
5. **Good things count.** List at least what the positive signals show, plus anything else that clearly worked (short reviews, clean parallel wave, no depth 2).

## Rules

- Sort findings by money or time at stake, largest first. Skip anything under about 3% of the total unless it is a pattern.
- A finding without a number from the JSON is an opinion: drop it or mark it as such.
- Say what is not known: models without a verified price, the gap between computed cost and `cost-state`, agents without `meta.json`.
- Do not recommend changing the thresholds in `analyze.mjs` as a way to remove a finding.
