---
name: unit-testing
description: Rules for writing plain unit tests (`*.test.ts`) in server/, reviewer-core/ and mcp/ with Vitest. Use when writing or reviewing a unit test - fixed clock, cleanup after each test, mocking only I/O boundaries, LLM via the fake provider, no snapshots of dynamic output, an expected-behaviour comment before every assertion. Not for `*.it.test.ts` (Postgres), `*.test.tsx` (React, see react-testing-library) or e2e flows.
---

# Unit testing (`*.test.ts`)

Applies to plain, hermetic unit tests. Integration tests (`*.it.test.ts`), component tests (`*.test.tsx`) and e2e flows have their own rules.

**Most-missed rule (section 6): the line directly above every `expect(...)` is a `//` comment.** Not a blank line, not setup code, not a comment two lines up. Write the comment and the `expect` together, as one unit, every time.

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

Every directory or file a test creates (or points the code at) must be deleted in `afterEach` with `rmSync(dir, { recursive: true, force: true })`. Restoring the env var alone is not enough. Create the directory with `mkdtempSync(path.join(tmpdir(), 'prefix-'))`; do not hand-build a path such as `/tmp/audit-${randomUUID()}`, because a hand-built path is easy to leave behind.

Wrong: the env is restored, the directory is never removed.

```ts
beforeEach(() => {
  dir = path.join('/tmp', `audit-${randomUUID()}`);
  vi.stubEnv('AUDIT_DIR', dir);
});

afterEach(() => {
  vi.unstubAllEnvs();
});
```

Right:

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

**Rule: the line directly above every `expect(...)` is a one-line `//` comment** that says the behaviour the test expects (what and why, not a restatement of the code). Every `expect` has its own comment, even when several follow each other. One comment over a group of assertions is wrong.

How to write it: finish the setup and the call under test first (arrange, act), leave one blank line, then write each assertion as a pair, comment first and `expect` right under it, with nothing between them.

```ts
it('raises a low risk to medium for a critical finding', async () => {
  const provider = new MockLLMProvider('openai', { structured: { summary: 'Two small issues', risk: 'low' } });

  const result = await buildDigest(provider, 'gpt-4.1', [criticalFinding]);

  // A critical input raises the model's low risk to medium.
  expect(result.risk).toBe('medium');

  // The summary text comes from the model reply unchanged.
  expect(result.summary).toBe('Two small issues');
});
```

The most common mistake: the comment is put above the call (act) line instead of above the `expect`. The `expect` then has a blank line above it and no comment, which counts as missing.

Wrong: the comment explains the call, the `expect` below it has no comment of its own.

```ts
// A merged review is never considered stale.
const result = isReviewStale(review);

expect(result).toBe(false);
```

Right: the same test, the comment moved onto the `expect`.

```ts
const result = isReviewStale(review);

// A merged review is never considered stale, however old it is.
expect(result).toBe(false);
```

Wrong: one comment for several assertions, or two `expect`s on the same value back to back under one comment (`item.name` and `item.kind`, `result.risk` and `result.cost`).

```ts
// The result is as expected.
expect(result.risk).toBe('medium');
expect(result.summary).toBe('Two small issues');
```

Wrong: a comment above a setup line, so the `expect` right below has none.

```ts
// The saved item can be loaded back.
const items = loadItems();
expect(items).toHaveLength(1);
expect(items[0].name).toBe('first');
```

Right: setup, then a comment directly above each `expect`, including the one that follows immediately.

```ts
const items = loadItems();

// Exactly one item was saved.
expect(items).toHaveLength(1);

// The saved item keeps the name it was created with.
expect(items[0].name).toBe('first');
```

Self-check before you hand the file over: search the file for `expect(`. For every hit, look at the single line above it. If it does not start with `//`, add the comment. Do this for every test, including short ones and ones inside loops or `it.each`.

## Checklist before finishing

- Clock frozen; no real `Date.now()` / timers.
- `afterEach` restores timers, mocks, env, globals and deletes temp files/dirs (`mkdtempSync` in `beforeEach`, `rmSync` in `afterEach`).
- Only I/O boundaries are replaced; the unit under test is real.
- LLM goes through `MockLLMProvider`.
- No snapshots of dynamic output.
- Every `expect` has its own expected-behaviour comment on the line directly above it (no blank line between), also inside a run of consecutive `expect`s. I searched the file for `expect(` and checked each one.
