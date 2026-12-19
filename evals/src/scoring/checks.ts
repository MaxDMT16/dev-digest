/**
 * Deterministic checks — no model. A `Check` is a named predicate over the model's output text.
 * Use them for everything a regex or the TypeScript AST can settle (a comment above every
 * `expect`, no snapshots, a JSON field is non-empty) and keep the LLM judge for semantics only
 * ("do the tests cover the grace-period boundary?").
 *
 * Tiers in a case run, cheapest first: grounding (substrings) → checks (this file) → judge.
 * A failing check skips the judge, so a malformed answer costs no tokens.
 */

import ts from "typescript";

/** `true` passes; `false` or a string (the failure detail) fails. */
export type CheckOutcome = boolean | string;

export interface Check {
  /** Shown in the failure message and stored in the record — say what must hold. */
  name: string;
  test: (text: string) => CheckOutcome;
}

export interface CheckFailure {
  name: string;
  detail?: string;
}

export interface CheckReport {
  passed: number;
  total: number;
  failures: CheckFailure[];
}

/** Run every check; a throwing check is a failure with the error message as detail. */
export function runChecks(text: string, checks: Check[]): CheckReport {
  const failures: CheckFailure[] = [];
  for (const c of checks) {
    let out: CheckOutcome;
    try {
      out = c.test(text);
    } catch (e) {
      out = `check threw: ${e instanceof Error ? e.message : String(e)}`;
    }
    if (out !== true) failures.push({ name: c.name, detail: typeof out === "string" ? out : undefined });
  }
  return { passed: checks.length - failures.length, total: checks.length, failures };
}

// --- Extraction -------------------------------------------------------------

const FENCE = /```([a-zA-Z0-9_-]*)[^\n]*\n([\s\S]*?)```/g;

/** The code the model answered with: the longest fenced block, or the whole text if unfenced. */
export function extractCode(text: string): string {
  let best = "";
  for (const m of text.matchAll(FENCE)) if (m[2].length > best.length) best = m[2];
  return best || text;
}

/**
 * The JSON value the model answered with. Tries the whole text, then a ```json fence, then the
 * outermost `[...]` / `{...}` span. Returns `undefined` when nothing parses.
 */
export function extractJson(text: string): unknown {
  const attempts: string[] = [text.trim()];
  for (const m of text.matchAll(FENCE)) attempts.push(m[2].trim());
  const a = text.indexOf("[");
  const z = text.lastIndexOf("]");
  if (a >= 0 && z > a) attempts.push(text.slice(a, z + 1));
  const o = text.indexOf("{");
  const c = text.lastIndexOf("}");
  if (o >= 0 && c > o) attempts.push(text.slice(o, c + 1));
  for (const s of attempts) {
    try {
      return JSON.parse(s);
    } catch {
      /* try the next candidate */
    }
  }
  return undefined;
}

// --- Test-file helpers (vitest) ---------------------------------------------

/** Statements `expect(...)...;` (optionally awaited). Excludes `expect.assertions(...)` etc. */
function isExpectStatement(node: ts.Node): node is ts.ExpressionStatement {
  if (!ts.isExpressionStatement(node)) return false;
  let e: ts.Expression = node.expression;
  while (true) {
    if (ts.isAwaitExpression(e) || ts.isParenthesizedExpression(e)) e = e.expression;
    else if (ts.isPropertyAccessExpression(e)) e = e.expression;
    else if (ts.isCallExpression(e)) {
      if (ts.isIdentifier(e.expression) && e.expression.text === "expect") return true;
      e = e.expression;
    } else return false;
  }
}

/**
 * Lines (1-based) of `expect(...)` statements that do NOT have a `//` comment on the line
 * directly above them. A blank line, setup code or a comment higher up does not count, and one
 * comment above two consecutive expects only covers the first.
 */
export function expectsWithoutComment(code: string): number[] {
  const sf = ts.createSourceFile("answer.test.ts", code, ts.ScriptTarget.Latest, true);
  const lines = code.split("\n");
  const missing: number[] = [];
  const visit = (n: ts.Node): void => {
    if (isExpectStatement(n)) {
      const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line; // 0-based
      const above = line > 0 ? lines[line - 1].trim() : "";
      if (!above.startsWith("//")) missing.push(line + 1);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return missing;
}

/** Number of `expect(...)` statements — guards against "no expects, so trivially commented". */
export function countExpects(code: string): number {
  const sf = ts.createSourceFile("answer.test.ts", code, ts.ScriptTarget.Latest, true);
  let n = 0;
  const visit = (node: ts.Node): void => {
    if (isExpectStatement(node)) n++;
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return n;
}

/** Body text of every `afterEach(...)` call, so a check can ask what the hook restores. */
export function afterEachBodies(code: string): string[] {
  const sf = ts.createSourceFile("answer.test.ts", code, ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "afterEach") {
      out.push(n.getText(sf));
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}
