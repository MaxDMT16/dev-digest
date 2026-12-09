---
type: llm
focus: trace
weight: 1
---

The tests call vi.useFakeTimers() and freeze a fixed date with vi.setSystemTime(), and never read the real current time
