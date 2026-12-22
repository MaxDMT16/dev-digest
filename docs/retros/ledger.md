# Agents Retro Ledger

One row per `/agents-retro` run, so multi-agent runs can be compared over time. The skill appends rows; do not rewrite old ones.

- **date**: the day the run ended. All times are UTC. **label**: run name and the ids of its sessions.
- **wall**: first event to the green merge, or to the last event if no merge time was given. Includes idle time.
- **overlap**: time when two or more units were active, with its first and last moment. **parallelism**: summed active time ÷ time when at least one was active. Units are the subagents of a single session, or whole sessions when the row covers several (one per worktree).
- **cost**: main thread plus subagents; per session the larger of `cost-state` and the total computed from transcripts, as both can miss calls. `≥` means a model without a verified price is left out.
- **conflicts** (merge), **human review**, **reruns**: stated by a person. `n/a` means not known, never zero.

| date | label | agents | in→out tok | cache hit | wall | parallelism | overlap | cost | conflicts | human review | reruns | top recommendation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-19 | ci-export-multi-agent-review [0419329c, 18e545c8, 740790f6, ba8cd839, cd4fa939] | 126 (124+2 nested) in 5 sessions | 4k→2.2M (221.3M cache-read, 13.2M cache-write) | 94% | 5h15m | 1.46× | 1h33m (12-19 15:39 – 12-19 20:46) | $114.15 | n/a | n/a | n/a | Bound implementation-planner repo reading: one ci-export run cost $22.64, 54M tokens and 417 tool calls |
