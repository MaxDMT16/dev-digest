---
name: unit-testing
description: Rules for writing plain unit tests (`*.test.ts`) in server/, reviewer-core/ and mcp/ with Vitest. Use when writing or reviewing a unit test - fixed clock, cleanup after each test, mocking only I/O boundaries, LLM via the fake provider, no snapshots of dynamic output, an expected-behaviour comment before every assertion. Not for `*.it.test.ts` (Postgres), `*.test.tsx` (React, see react-testing-library) or e2e flows.
---

# Unit testing (`*.test.ts`)

Applies to plain, hermetic unit tests. Integration tests (`*.it.test.ts`), component tests (`*.test.tsx`) and e2e flows have their own rules.

## 1. Fixed clock

Never depend on the real time. Freeze it in the test (or `beforeEach`) and use that instant for every date in the test.

```ts
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2025-01-15T12:00:00.000Z'));
});
```

Advance time explicitly with `vi.advanceTimersByTime(...)`; do not `sleep` and do not call `Date.now()` / `new Date()` to build expected values.

## 2. Clean up after every test

Whatever a test changes, it puts back. Do it in `afterEach`, not at the end of the test body (a failed assertion would skip it).

```ts
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
```

Temp files and dirs belong in the same `afterEach`: keep the path in a variable shared by the tests and delete it there. Also reset any module-level state or env vars the test set. No test may depend on another test having run first.

```ts
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'audit-'));
  vi.stubEnv('AUDIT_DIR', dir);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});
```

## 3. Mock only I/O boundaries

Replace only what leaves the process: network (`fetch`, GitHub), LLM, git, filesystem, database, clock, randomness. Never mock the unit under test, its own helpers, or sibling modules of the same layer: run the real code.

Prefer the existing in-repo fakes (`src/adapters/mocks.ts`: `MockGitClient`, etc.) over ad-hoc `vi.mock` of internals.

## 4. LLM through the fake provider

Never call a real model and never hand-stub the provider client: no `{ completeStructured: vi.fn() } as unknown as LLMProvider`, no `vi.mock` of the provider. Use `MockLLMProvider` from `src/adapters/mocks.ts`, scripted with the response the test needs, and assert on what the code did with it (parsed findings, retries, errors) and on the prompt it sent if that matters.

```ts
import { MockLLMProvider } from '../adapters/mocks.js';

// `structured` is returned by completeStructured and validated against the caller's schema;
// `structuredBySchema` scripts several calls by schemaName.
const provider = new MockLLMProvider('openai', {
  structured: { summary: 'Two small issues', risk: 'low' },
});

const result = await summarizeThing(provider, 'gpt-4.1', input);

// The provider was asked exactly once, so one call is billed.
expect(provider.calls.filter((c) => c.method === 'completeStructured')).toHaveLength(1);
```

The mock records every request in `provider.calls`; assert "no model call" with `expect(provider.calls).toHaveLength(0)`. Adjust the import path to the test's location (`server/src/adapters/mocks.ts`).

## 5. No snapshots of dynamic output

No `toMatchSnapshot()` / `toMatchInlineSnapshot()` on output that contains timestamps, ids, random values, ordering that is not guaranteed, or LLM text. Assert the specific fields that define the behaviour. If you must compare a larger object, normalise or omit the dynamic fields first.

A random id (`randomUUID()`) is checked by its format, never with a bare `toBeTruthy()` and never by an exact value:

```ts
// The generated id is a UUID v4.
expect(entry.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
```

## 6. Expected-behaviour comment before every assertion

Each `expect(...)` is preceded by a one-line comment that says the behaviour the test expects (what and why, not a restatement of the code). Every `expect` has its own comment, even when several follow each other. This holds for every single `expect`: each gets its own comment on the line directly above it. One comment over a group of assertions is wrong.

```ts
// A review of an empty diff yields no findings instead of calling the model.
expect(result.findings).toEqual([]);

// The model was never called, so no tokens are billed.
expect(provider.calls).toHaveLength(0);
```

Wrong: one comment for several assertions.

```ts
// The result is as expected.
expect(result.risk).toBe('medium');
expect(result.summary).toBe('Two small issues');
```

Wrong: the comment sits above a setup line, so the `expect` right below has none. Also wrong: two `expect`s on the same value or entry back to back under one comment (`item.name` and `item.kind`, `result.risk` and `result.cost`).

```ts
// The saved item can be loaded back.
const items = loadItems();
expect(items).toHaveLength(1);
expect(items[0].name).toBe('first');
```

Right: a comment before each one.

```ts
// A critical input raises the model's low risk to medium.
expect(result.risk).toBe('medium');

// The summary text comes from the model reply unchanged.
expect(result.summary).toBe('Two small issues');
```

Right: setup first, then the comment directly above the `expect` it explains, and a fresh comment above the next `expect` even though it follows immediately.

```ts
const entries = readAudit();

// Exactly one entry was written for the single recordAudit call.
expect(entries).toHaveLength(1);

// The entry keeps the action it was recorded with.
expect(entries[0].action).toBe('login');
```

## Checklist before finishing

- Clock frozen; no real `Date.now()` / timers.
- `afterEach` restores timers, mocks, env, globals and deletes temp files/dirs.
- Only I/O boundaries are replaced; the unit under test is real.
- LLM goes through `MockLLMProvider`.
- No snapshots of dynamic output.
- Every `expect` has its own expected-behaviour comment on the line above, also inside a run of consecutive `expect`s.
