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

Also remove temp files/dirs the test created and reset any module-level state or env vars it set. No test may depend on another test having run first.

## 3. Mock only I/O boundaries

Replace only what leaves the process: network (`fetch`, GitHub), LLM, git, filesystem, database, clock, randomness. Never mock the unit under test, its own helpers, or sibling modules of the same layer: run the real code.

Prefer the existing in-repo fakes (`src/adapters/mocks.ts`: `MockGitClient`, etc.) over ad-hoc `vi.mock` of internals.

## 4. LLM through the fake provider

Never call a real model and never hand-stub the provider client. Use `MockLLMProvider` from `src/adapters/mocks.ts`, scripted with the response the test needs, and assert on what the code did with it (parsed findings, retries, errors) and on the prompt it sent if that matters.

## 5. No snapshots of dynamic output

No `toMatchSnapshot()` / `toMatchInlineSnapshot()` on output that contains timestamps, ids, random values, ordering that is not guaranteed, or LLM text. Assert the specific fields that define the behaviour. If you must compare a larger object, normalise or omit the dynamic fields first.

## 6. Expected-behaviour comment before every assertion

Each `expect(...)` is preceded by a one-line comment that says the behaviour the test expects (what and why, not a restatement of the code).

```ts
// A review of an empty diff yields no findings instead of calling the model.
expect(result.findings).toEqual([]);

// The model was never called, so no tokens are billed.
expect(provider.calls).toHaveLength(0);
```

## Checklist before finishing

- Clock frozen; no real `Date.now()` / timers.
- `afterEach` restores timers, mocks, env, globals, temp files.
- Only I/O boundaries are replaced; the unit under test is real.
- LLM goes through `MockLLMProvider`.
- No snapshots of dynamic output.
- Every `expect` has its expected-behaviour comment.
