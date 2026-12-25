import YAML, { LineCounter, isAlias, isMap, isScalar, isSeq, type Node, type Pair, type YAMLMap } from 'yaml';
import type { WorkflowPolicyViolation, YamlError } from '@devdigest/shared';
import { CHECKOUT_BASE_REF, FORK_GUARD_IF } from './workflow.js';

const SHA_RE = /^[0-9a-f]{40}$/;
const ALLOWED_ACTIONS = new Set(['actions/checkout', 'actions/upload-artifact']);
const ALLOWED_PERMS: Record<string, string> = { contents: 'read', 'pull-requests': 'write' };

export interface PolicyResult {
  yaml_error: YamlError | null;
  violations: WorkflowPolicyViolation[];
}

const norm = (s: string): string => s.replace(/\s+/g, ' ').trim();
/** GitHub Actions treats workflow keys case-insensitively (`With:` == `with:`), so the policy must too. */
const keyIs = (p: Pair, name: string): boolean => isScalar(p.key) && String(p.key.value).toLowerCase() === name;

/**
 * D9 policy over the workflow text (generated or edited). Any violation blocks Install.
 * Lines are 1-based; `null` when the offending thing is absent.
 */
export function checkWorkflow(text: string): PolicyResult {
  const lc = new LineCounter();
  const doc = YAML.parseDocument(text, { lineCounter: lc });
  if (doc.errors.length > 0) {
    const e = doc.errors[0]!;
    const line = e.linePos?.[0]?.line ?? null;
    return { yaml_error: { message: e.message.split('\n')[0]!.slice(0, 300), line }, violations: [] };
  }

  // Anchors, aliases and merge keys let a value hide behind a node the checks below never inspect
  // (`run: *t`, `steps: *s`), so the policy cannot vouch for such a document: reject it outright.
  const offenders: Array<number | null> = [];
  const flag = (node: unknown): void => {
    offenders.push((node as Node | null | undefined)?.range?.[0] ?? null);
  };
  YAML.visit(doc, {
    Alias: (_k, node) => flag(node),
    Node: (_k, node) => {
      if ((isScalar(node) || isMap(node) || isSeq(node)) && node.anchor) flag(node);
    },
    Pair: (_k, pair) => {
      if (isScalar(pair.key) && pair.key.value === '<<') flag(pair.key);
    },
  });
  if (offenders.length > 0) {
    const off = offenders[0] ?? null;
    return {
      yaml_error: {
        message: 'YAML anchors, aliases and merge keys are not allowed in the workflow',
        line: off === null ? null : lc.linePos(off).line,
      },
      violations: [],
    };
  }

  const lineOf = (node: unknown): number | null => {
    const range = (node as Node | null | undefined)?.range;
    return range ? lc.linePos(range[0]).line : null;
  };
  const out: WorkflowPolicyViolation[] = [];
  const add = (rule: WorkflowPolicyViolation['rule'], node: unknown): void => {
    out.push({ rule, line: lineOf(node) });
  };

  const root = doc.contents;
  if (!isMap(root)) {
    add('permissions', null);
    add('fork_guard', null);
    return { yaml_error: null, violations: out };
  }

  // ---- triggers (the `on` key is a plain string in YAML 1.2)
  const onPair = root.items.find((p) => keyIs(p, 'on'));
  const triggerNames: { name: string; node: unknown }[] = [];
  const on = onPair?.value;
  if (isScalar(on)) triggerNames.push({ name: String(on.value), node: on });
  else if (isSeq(on)) for (const it of on.items) triggerNames.push({ name: String(isScalar(it) ? it.value : ''), node: it });
  else if (isMap(on)) for (const p of on.items) triggerNames.push({ name: String(isScalar(p.key) ? p.key.value : ''), node: p.key });
  for (const t of triggerNames) {
    if (t.name === 'pull_request_target') add('pull_request_target', t.node);
    else if (t.name !== 'pull_request') add('extra_trigger', t.node);
  }

  // ---- permissions
  const permPair = root.items.find((p) => keyIs(p, 'permissions'));
  if (!permPair) add('permissions', null);
  else if (!isMap(permPair.value)) add('permissions', permPair.key);
  else {
    for (const p of permPair.value.items) {
      const scope = String(isScalar(p.key) ? p.key.value : '');
      const value = String(isScalar(p.value) ? p.value.value : '');
      if (value !== 'none' && ALLOWED_PERMS[scope] !== value) add('permissions', p.key);
    }
  }

  // ---- jobs
  const jobsPair = root.items.find((p) => keyIs(p, 'jobs'));
  const jobs = jobsPair?.value;
  let hasReview = false;
  if (isMap(jobs)) {
    for (const jp of jobs.items) {
      const job = jp.value;
      if (!isMap(job)) continue;
      const jobId = isScalar(jp.key) ? String(jp.key.value) : '';
      if (jobId === 'review') hasReview = true;
      // E1-E3: EVERY job carries the fork guard, not just `review` — an extra job added to the
      // file would otherwise run on fork PRs with the repo's secrets.
      const jobIf = job.items.find((p) => keyIs(p, 'if'));
      if (!jobIf || !isScalar(jobIf.value) || norm(String(jobIf.value.value)) !== FORK_GUARD_IF) {
        add('fork_guard', jobIf?.key ?? jp.key);
      }
      const jobPerm = job.items.find((p) => keyIs(p, 'permissions'));
      if (jobPerm) add('permissions', jobPerm.key);
      const jobUses = job.items.find((p) => keyIs(p, 'uses'));
      if (jobUses) checkUses(jobUses.value);
      const steps = job.items.find((p) => keyIs(p, 'steps'))?.value;
      if (steps === undefined) continue;
      if (!isSeq(steps)) {
        add('third_party_action', jp.key);
        continue;
      }
      for (const step of steps.items) {
        if (!isMap(step)) continue;
        if (isCheckoutStep(step)) checkCheckout(step);
        for (const sp of step.items) {
          const key = isScalar(sp.key) ? String(sp.key.value).toLowerCase() : null;
          if (key === 'uses') checkUses(sp.value);
          if (key === 'run') {
            if (!isScalar(sp.value) || String(sp.value.value).includes('${{')) add('expression_in_run', sp.value ?? sp.key);
          }
        }
      }
    }
  }
  function isCheckoutStep(step: YAMLMap): boolean {
    const uses = step.items.find((p) => keyIs(p, 'uses'))?.value;
    return isScalar(uses) && String(uses.value).startsWith('actions/checkout@');
  }
  /** The checkout must stay on the PR base commit of this repo. A missing `with`/`ref` is refused too:
      actions/checkout then defaults to the PR merge ref, i.e. untrusted head code next to the secrets. */
  function checkCheckout(step: YAMLMap): void {
    const withPair = step.items.find((p) => keyIs(p, 'with'));
    if (!withPair || !isMap(withPair.value)) {
      add('fork_guard', withPair?.key ?? step.items[0]?.key ?? null);
      return;
    }
    let hasRef = false;
    for (const wp of withPair.value.items) {
      if (keyIs(wp, 'repository')) add('fork_guard', wp.key);
      else if (keyIs(wp, 'ref')) {
        hasRef = true;
        if (!isScalar(wp.value) || norm(String(wp.value.value)) !== CHECKOUT_BASE_REF) add('fork_guard', wp.key);
      }
    }
    if (!hasRef) add('fork_guard', withPair.key);
  }
  function checkUses(node: unknown): void {
    if (!isScalar(node) || isAlias(node)) {
      add('third_party_action', node);
      return;
    }
    const ref = String(node.value);
    const at = ref.lastIndexOf('@');
    const action = at === -1 ? ref : ref.slice(0, at);
    const version = at === -1 ? '' : ref.slice(at + 1);
    if (!ALLOWED_ACTIONS.has(action)) add('third_party_action', node);
    else if (!SHA_RE.test(version)) add('unpinned_action', node);
  }

  // ---- E1-E3 fork guard
  if (!hasReview) add('fork_guard', null);

  return { yaml_error: null, violations: out };
}
