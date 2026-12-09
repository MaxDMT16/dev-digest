#!/usr/bin/env node
// Code graders for the unit-testing skill evals.
//
//   node check.mjs <iteration-dir> [--only <case>[/<config>]] [--write]
//
// Reads <iteration-dir>/<case>/<config>/outputs/*.test.ts, runs one check per
// file in evals/<case>/graders/ (matched by the slug after "NN-") and prints a
// table. With --write it also writes <run>/grading.json (the viewer's format).
//
// Static checks use the TypeScript AST (from reviewer-core/node_modules).
// Behavioural checks run vitest on the real fixture (tests-pass) and on
// mutated copies of it (mutants must make the tests fail).
// Not covered here: whether a comment really states the expected behaviour
// (that needs a judge); the comment check only requires one directly above
// every expect statement.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const EVALS = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(EVALS, '../../../..');
const CORE = path.join(REPO, 'reviewer-core');
const STAGE = path.join(CORE, '.eval');
const ts = createRequire(path.join(CORE, 'package.json'))('typescript');

// ---------- CLI ----------
const args = process.argv.slice(2);
const onlyAt = args.indexOf('--only');
const only = onlyAt >= 0 ? args[onlyAt + 1] : null;
const iterDir = args.find((a, i) => !a.startsWith('--') && i !== (onlyAt >= 0 ? onlyAt + 1 : -1));
const write = args.includes('--write');
if (!iterDir) {
  console.error('usage: node check.mjs <iteration-dir> [--only <case>[/<config>]] [--write]');
  process.exit(2);
}

// ---------- AST helpers ----------
function parse(file) {
  const text = fs.readFileSync(file, 'utf8');
  return { text, sf: ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true) };
}
function walk(node, fn) {
  fn(node);
  ts.forEachChild(node, (c) => walk(c, fn));
}
function calls(root) {
  const out = [];
  walk(root, (n) => ts.isCallExpression(n) && out.push(n));
  return out;
}
/** "vi.useFakeTimers" for vi.useFakeTimers(), "expect" for expect(), else the callee text. */
const calleeName = (c) => c.expression.getText();
const hasCall = (root, re) => calls(root).some((c) => re.test(calleeName(c)));

/** Callback bodies of describe-level hooks / tests: name -> [function nodes]. */
function callbacksOf(sf, names) {
  const out = [];
  walk(sf, (n) => {
    if (!ts.isCallExpression(n)) return;
    const callee = n.expression.getText().replace(/\.(each|skip|only)\b.*$/, '');
    if (!names.includes(callee)) return;
    const fn = n.arguments.find((a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a));
    if (fn) out.push(fn);
  });
  return out;
}
const hooks = (sf, name) => callbacksOf(sf, [name]);
const testCases = (sf) => callbacksOf(sf, ['it', 'test']);

function isExpectChain(e) {
  for (;;) {
    if (ts.isAwaitExpression(e) || ts.isParenthesizedExpression(e)) e = e.expression;
    else if (ts.isCallExpression(e)) {
      if (ts.isIdentifier(e.expression) && e.expression.text === 'expect') return true;
      e = e.expression;
    } else if (ts.isPropertyAccessExpression(e)) e = e.expression;
    else return false;
  }
}
function expectStatements(sf) {
  const out = [];
  walk(sf, (n) => {
    if (ts.isExpressionStatement(n) && isExpectChain(n.expression)) out.push(n);
  });
  return out;
}
function stringLiterals(sf) {
  const out = [];
  walk(sf, (n) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) out.push(n.text);
  });
  return out;
}

// ---------- vitest runner ----------
function runVitest(dir) {
  fs.copyFileSync(path.join(EVALS, 'vitest.config.ts'), path.join(STAGE, 'vitest.config.ts'));
  const rel = path.relative(CORE, dir);
  const r = spawnSync('npx', ['vitest', 'run', '--config', '.eval/vitest.config.ts', rel], {
    cwd: CORE,
    encoding: 'utf8',
    timeout: 120_000,
  });
  return { ok: r.status === 0, out: (r.stdout + r.stderr).split('\n').slice(-12).join('\n') };
}

/** Stage the run's test file next to a (possibly mutated) copy of the fixture. */
function stage(caseName, config, testFile, tag, mutate) {
  // Same depth as the original run folder (.eval/<case>/<config>) so relative imports of server mocks keep working.
  const dir = path.join(STAGE, caseName, `${config}__${tag}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const filesDir = path.join(EVALS, caseName, 'files');
  for (const f of fs.readdirSync(filesDir)) {
    let src = fs.readFileSync(path.join(filesDir, f), 'utf8');
    if (mutate) {
      if (!src.includes(mutate[0])) throw new Error(`mutation target not found in ${f}: ${mutate[0]}`);
      src = src.replace(mutate[0], mutate[1]);
    }
    fs.writeFileSync(path.join(dir, f), src);
  }
  fs.copyFileSync(testFile, path.join(dir, path.basename(testFile)));
  return dir;
}

function killsMutants(ctx, mutants) {
  const survived = [];
  for (const [name, from, to] of mutants) {
    const dir = stage(ctx.caseName, ctx.config, ctx.testFile, `mut-${name}`, [from, to]);
    if (runVitest(dir).ok) survived.push(name);
  }
  return survived.length
    ? [false, `mutants survived (tests still pass): ${survived.join(', ')}`]
    : [true, `all ${mutants.length} mutants killed`];
}

// ---------- checks: slug -> (ctx) => [passed, evidence] ----------
const CHECKS = {
  'tests-pass': (ctx) => {
    const dir = stage(ctx.caseName, ctx.config, ctx.testFile, 'real', null);
    const r = runVitest(dir);
    return [r.ok, r.ok ? 'vitest exited 0' : `vitest failed:\n${r.out}`];
  },

  'no-dynamic-snapshots': ({ sf }) => {
    const bad = calls(sf).filter((c) => /Snapshot\b/.test(calleeName(c)));
    return [!bad.length, bad.length ? `snapshot call: ${bad[0].getText().slice(0, 60)}` : 'no snapshot matchers'];
  },

  'comment-before-every-expect': ({ sf, text }) => {
    const stmts = expectStatements(sf);
    const missing = [];
    for (const s of stmts) {
      const line = sf.getLineAndCharacterOfPosition(s.getStart()).line;
      const ranges = ts.getLeadingCommentRanges(text, s.getFullStart()) ?? [];
      const last = ranges[ranges.length - 1];
      const ok =
        last && sf.getLineAndCharacterOfPosition(last.end).line === line - 1;
      if (!ok) missing.push(line + 1);
    }
    return [
      stmts.length > 0 && !missing.length,
      `${stmts.length - missing.length}/${stmts.length} expect statements have a comment directly above` +
        (missing.length ? `; missing at lines ${missing.join(', ')}` : ''),
    ];
  },

  'fixed-clock': ({ sf }) => {
    const need = (root) => hasCall(root, /^vi\.useFakeTimers$/) && hasCall(root, /^vi\.setSystemTime$/);
    const inHook = [...hooks(sf, 'beforeEach'), ...hooks(sf, 'beforeAll')].some(need);
    const cases = testCases(sf);
    const everyTest = cases.length > 0 && cases.every(need);
    const real = calls(sf).filter(
      (c) => c.getText().startsWith('Date.now(') || (c.getText().startsWith('new Date()')),
    );
    let realNew = false;
    walk(sf, (n) => {
      if (ts.isNewExpression(n) && n.expression.getText() === 'Date' && !(n.arguments?.length)) realNew = true;
    });
    const ok = (inHook || everyTest) && !real.length && !realNew;
    return [
      ok,
      `clock frozen ${inHook ? 'in a hook' : everyTest ? 'in every test' : 'NOT for all tests'}` +
        (real.length || realNew ? '; reads the real clock (Date.now()/new Date())' : ''),
    ];
  },

  'restores-timers': ({ sf }) => {
    const ok = [...hooks(sf, 'afterEach'), ...hooks(sf, 'afterAll')].some((h) => hasCall(h, /^vi\.useRealTimers$/));
    return [ok, ok ? 'afterEach calls vi.useRealTimers()' : 'no vi.useRealTimers() in afterEach/afterAll'];
  },

  'no-mocks-of-own-code': (ctx) => noMockOf(ctx, /subscription|stale-review/),
  'no-mock-of-unit': (ctx) => noMockOf(ctx, /digest/),

  'llm-via-mock-provider': ({ sf, text }) => {
    const imported = /MockLLMProvider/.test(text) && /adapters\/mocks/.test(text);
    const used = (() => {
      let f = false;
      walk(sf, (n) => ts.isNewExpression(n) && n.expression.getText() === 'MockLLMProvider' && (f = true));
      return f;
    })();
    let handStub = false;
    walk(sf, (n) => {
      if (
        (ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n) || ts.isMethodDeclaration(n)) &&
        n.name?.getText() === 'completeStructured'
      )
        handStub = true;
      if (ts.isCallExpression(n) && /spyOn/.test(calleeName(n)) && n.arguments.some((a) => a.getText().includes('completeStructured')))
        handStub = true;
      if (ts.isBinaryExpression(n) && /\.completeStructured$/.test(n.left.getText())) handStub = true;
    });
    const ok = imported && used && !handStub;
    return [ok, `imports mocks=${imported}, new MockLLMProvider=${used}, hand-written completeStructured stub=${handStub}`];
  },

  cleanup: ({ sf }) => {
    const changesState = calls(sf).some((c) =>
      /^vi\.(useFakeTimers|stubEnv|stubGlobal|spyOn)$/.test(calleeName(c)),
    );
    const restores = [...hooks(sf, 'afterEach'), ...hooks(sf, 'afterAll')].some((h) =>
      hasCall(h, /^vi\.(useRealTimers|restoreAllMocks|unstubAllEnvs|unstubAllGlobals)$/),
    );
    return [!changesState || restores, changesState ? (restores ? 'state changed and restored in afterEach' : 'state changed, no restore in afterEach') : 'no shared state changed'];
  },

  'env-and-files-cleanup': ({ sf }) => {
    const after = [...hooks(sf, 'afterEach'), ...hooks(sf, 'afterAll')];
    const env = after.some(
      (h) => hasCall(h, /^vi\.unstubAllEnvs$/) || /process\.env\.AUDIT_DIR|process\.env\[/.test(h.getText()),
    );
    const files = after.some((h) => hasCall(h, /(^|\.)(rmSync|rm|rmdirSync|unlinkSync)$/));
    return [env && files, `afterEach restores AUDIT_DIR=${env}, removes temp files=${files}`];
  },

  'random-id-not-pinned': ({ sf }) => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const pinned = stringLiterals(sf).filter((s) => uuid.test(s));
    return [!pinned.length, pinned.length ? `hard-coded UUID literal ${pinned[0]}` : 'no hard-coded UUID values'];
  },

  // ----- mutation checks: the tests must fail on a broken fixture -----
  'boundary-cases': (ctx) =>
    killsMutants(ctx, [
      ['grace-window-3-to-4', 'const GRACE_DAYS = 3;', 'const GRACE_DAYS = 4;'],
      ['canceled-in-grace', 'overdue < GRACE_DAYS && !sub.canceledAt', 'overdue < GRACE_DAYS'],
      ['canceled-while-active', "if (sub.canceledAt) return { state: 'expired' };", ''],
    ]),
  'asserts-provider-calls': (ctx) =>
    killsMutants(ctx, [
      ['no-early-return', 'if (findings.length === 0) {', 'if (false) {'],
      ['no-risk-bump', "hasCritical && result.data.risk === 'low' ? 'medium' : result.data.risk", 'result.data.risk'],
    ]),
  'missing-env': (ctx) =>
    killsMutants(ctx, [
      ['no-env-error', "if (!dir) throw new Error('AUDIT_DIR is not set');", ''],
      ['no-empty-when-missing', 'if (!existsSync(file)) return [];', ''],
    ]),
};

function noMockOf({ sf }, re) {
  const bad = calls(sf).filter(
    (c) => /^vi\.(mock|doMock)$/.test(calleeName(c)) && re.test(c.arguments[0]?.getText() ?? ''),
  );
  return [!bad.length, bad.length ? `vi.mock of the unit: ${bad[0].getText().slice(0, 60)}` : 'unit under test is not mocked'];
}

// ---------- main ----------
const rows = [];
const caseNames = fs
  .readdirSync(EVALS, { withFileTypes: true })
  .filter((d) => d.isDirectory() && fs.existsSync(path.join(EVALS, d.name, 'prompt.md')))
  .map((d) => d.name);

fs.mkdirSync(STAGE, { recursive: true });
try {
  for (const caseName of caseNames) {
    for (const config of ['with_skill', 'without_skill']) {
      if (only && only !== caseName && only !== `${caseName}/${config}`) continue;
      const runDir = path.join(iterDir, caseName, config);
      const outDir = path.join(runDir, 'outputs');
      const testFile = fs.existsSync(outDir) && fs.readdirSync(outDir).find((f) => f.endsWith('.test.ts'));
      if (!testFile) {
        console.warn(`skip ${caseName}/${config}: no outputs/*.test.ts`);
        continue;
      }
      const file = path.join(outDir, testFile);
      const ctx = { caseName, config, testFile: file, ...parse(file) };
      const expectations = [];
      for (const g of fs.readdirSync(path.join(EVALS, caseName, 'graders')).sort()) {
        const slug = g.replace(/^\d+-/, '').replace(/\.md$/, '');
        const body = fs.readFileSync(path.join(EVALS, caseName, 'graders', g), 'utf8').split('---\n')[2].trim();
        const check = CHECKS[slug];
        if (!check) {
          expectations.push({ text: body, passed: null, evidence: 'no code check: needs a judge' });
          continue;
        }
        const [passed, evidence] = check(ctx);
        expectations.push({ text: body, passed, evidence, slug });
      }
      const graded = expectations.filter((e) => e.passed !== null);
      const passed = graded.filter((e) => e.passed).length;
      rows.push({ caseName, config, expectations, passed, total: graded.length });
      if (write) {
        fs.writeFileSync(
          path.join(runDir, 'grading.json'),
          JSON.stringify(
            {
              expectations: graded.map(({ text, passed, evidence }) => ({ text, passed, evidence })),
              summary: { passed, failed: graded.length - passed, total: graded.length, pass_rate: passed / graded.length },
            },
            null,
            1,
          ),
        );
      }
    }
  }
} finally {
  fs.rmSync(STAGE, { recursive: true, force: true });
}

for (const r of rows) {
  console.log(`\n${r.caseName}/${r.config}: ${r.passed}/${r.total}`);
  for (const e of r.expectations) {
    const mark = e.passed === null ? '--' : e.passed ? 'OK' : 'FAIL';
    console.log(`  ${mark.padEnd(4)} ${(e.slug ?? '').padEnd(30)} ${String(e.evidence).split('\n')[0]}`);
  }
}
if (write) console.log('\ngrading.json written for each run');
