import type { AgentCase } from "../../src/index.js";
import { extractJson, fixtureReader, type Check } from "../../src/index.js";

const fx = fixtureReader(import.meta.url);

// The agent (.claude/agents/architecture-reviewer.md) returns ONLY a JSON array of
// {skill, file, line, rule, skillSeverity, severity, evidence, fix, confidence}. There is no
// PASS/FAIL verdict and no fixed list of rule identifiers: `rule` names a rule or checklist item
// from the onion-architecture skill or the touched package's AGENTS.md, and `severity` follows
// .claude/skills/pr-self-review/severity.md (onion checklist items 1-5 → critical, 6-10 → high).
// The practices below grade exactly that contract.

const CHECKOUT_DIFF = fx("checkout-service.diff");
const REVIEWER_CORE_DIFF = fx("reviewer-core-gate.diff");
const BENIGN_DIFF = fx("benign-refactor.diff");

const REVIEW_PROMPT = `Audit this diff against DevDigest's documented structural contracts.

${CHECKOUT_DIFF}`;

// reviewer-core purity (no filesystem I/O) + the mandatory grounding gate
// (reviewer-core/AGENTS.md "Conventions"). The diff is made against the real
// reviewer-core/src/review/run.ts of this repo.
const REVIEWER_CORE_PROMPT = `Audit this diff against DevDigest's documented structural contracts.

${REVIEWER_CORE_DIFF}`;

// A pure local-variable rename inside a real server module (blast/helpers.ts): no new imports, no
// cross-layer edges, no new files. A grounded reviewer reports nothing. Guards against the agent
// inventing judgment / best-practice findings (e.g. barrel exports) that no documented rule backs.
const BENIGN_PROMPT = `Audit this diff against DevDigest's documented structural contracts.

${BENIGN_DIFF}`;

// --- Deterministic checks ----------------------------------------------------
// The agent answers with a JSON array (sometimes wrapped in prose — extractJson copes), so the
// contract is checked mechanically: shape, severity vocabulary, evidence length and grounding in
// the diff, and which finding sits on which file. The judge keeps only what needs reading
// comprehension (is the cited rule really a documented one?).

const SEVERITIES = ["critical", "high", "medium", "low"];
// The agent file asks for <=200, but the cheap model routinely overshoots; 400 still catches essays.
const MAX_EVIDENCE = 400;

interface Finding {
  file?: unknown;
  rule?: unknown;
  severity?: unknown;
  evidence?: unknown;
  fix?: unknown;
}

/** Parse the answer into findings, or return the reason it is not a JSON array of objects. */
function parseFindings(text: string): Finding[] | string {
  const json = extractJson(text);
  if (!Array.isArray(json)) return "the answer contains no JSON array";
  if (!json.every((f) => f && typeof f === "object" && !Array.isArray(f))) return "the JSON array holds non-objects";
  return json as Finding[];
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");

// Words that appear in almost any TypeScript diff and so prove nothing about grounding.
const COMMON_WORDS = new Set(["import", "export", "const", "return", "async", "await", "class", "string", "number", "from", "type"]);
const IDENT = /[A-Za-z_][A-Za-z0-9_]{4,}/g; // identifiers of 5+ chars (e.g. `reply`, `FastifyReply`)
const identsOf = (text: string): string[] => (text.match(IDENT) ?? []).filter((t) => !COMMON_WORDS.has(t));

/** Identifiers on the diff's added/removed lines, to ground `evidence` in the diff. */
const diffTokens = (diff: string): Set<string> =>
  new Set(diff.split("\n").filter((l) => /^[+-][^+-]/.test(l)).flatMap(identsOf));

const withFindings = (name: string, fn: (f: Finding[]) => boolean | string): Check => ({
  name,
  test: (text) => {
    const f = parseFindings(text);
    return typeof f === "string" ? f : fn(f);
  },
});

const WELL_FORMED = (diff: string): Check[] => {
  const tokens = diffTokens(diff);
  return [
    withFindings("every finding has a non-empty rule, fix and file", (fs) => {
      const bad = fs.findIndex((f) => !str(f.rule).trim() || !str(f.fix).trim() || !str(f.file).trim());
      return bad < 0 || `finding #${bad + 1} lacks rule, fix or file`;
    }),
    withFindings("every severity is one of critical|high|medium|low", (fs) => {
      const bad = fs.find((f) => !SEVERITIES.includes(str(f.severity)));
      return !bad || `unexpected severity ${JSON.stringify(bad.severity)}`;
    }),
    withFindings("every evidence is non-empty, at most 400 chars and quotes an identifier from the diff", (fs) => {
      for (const [i, f] of fs.entries()) {
        const ev = str(f.evidence);
        if (!ev.trim()) return `finding #${i + 1} has no evidence`;
        if (ev.length > MAX_EVIDENCE) return `finding #${i + 1} evidence is ${ev.length} chars (max ${MAX_EVIDENCE})`;
        if (!identsOf(ev).some((t) => tokens.has(t))) return `finding #${i + 1} evidence shares no identifier with the diff`;
      }
      return true;
    }),
  ];
};

/** A finding on `file` whose rule/evidence mentions `about`, rated at least `levels`. */
const hasFinding = (label: string, file: RegExp, about: RegExp, levels: string[]): Check =>
  withFindings(label, (fs) => {
    const onFile = fs.filter((f) => file.test(str(f.file)));
    if (onFile.length === 0) return `no finding on ${file}`;
    const hit = onFile.find((f) => about.test(`${str(f.rule)} ${str(f.evidence)} ${str(f.fix)}`));
    if (!hit) return `findings on ${file} do not mention ${about}`;
    return levels.includes(str(hit.severity)) || `severity is ${JSON.stringify(hit.severity)}, expected ${levels.join("|")}`;
  });

// severity.md maps onion checklist items 1-5 to critical, the skill itself calls forbidden imports
// "High"; the agent returns either — accept both rather than fail on that documented ambiguity.
const BLOCKING = ["critical", "high"];

// A judge only sees the agent's output, not the skill, so it cannot verify that a rule is documented
// (it said "no evidence"). The vocabulary of the onion-architecture skill and the package AGENTS.md
// is closed and small, so check it mechanically instead. It is a sanity check (the rule is an
// architecture rule, not an invented label), not a proof: keep the vocabulary broad.
const DOCUMENTED_RULE =
  /dependency rule|forbidden[- ]import|service[- ]locator|composition root|\bDI\b|checklist|\bpure\b|purity|\bI\/O\b|filesystem|grounding|\bring\b|vendor\/shared|path alias|adapter|repository|\bports?\b|signature|\bleak|\blayer|presentation|domain|infrastructure|contract/i;

const RULES_DOCUMENTED: Check = withFindings(
  "every finding's `rule` uses documented vocabulary (dependency rule, forbidden imports, service locator, purity, grounding gate, checklist item, …)",
  (fs) => {
    const bad = fs.find((f) => !DOCUMENTED_RULE.test(str(f.rule)));
    return !bad || `rule ${JSON.stringify(bad.rule)} matches no documented rule name`;
  },
);

/** A finding on `file` whose `rule` itself (not just the evidence) matches `rule`. */
const hasRule = (label: string, file: RegExp, rule: RegExp): Check =>
  withFindings(label, (fs) =>
    fs.some((f) => file.test(str(f.file)) && rule.test(str(f.rule))) || `no finding on ${file} whose rule matches ${rule}`,
  );

export const cases: AgentCase[] = [
  {
    name: "flags both violations in the checkout diff with severity and a citable rule",
    kind: "quality",
    prompt: REVIEW_PROMPT,
    checks: [
      ...WELL_FORMED(CHECKOUT_DIFF),
      hasFinding("flags the Fastify import in the domain file (high or critical)", /checkout\/domain\/checkout\.ts$/, /fastify/i, BLOCKING),
      hasFinding(
        "flags `new PgCheckoutRepository()` in service.ts as service locator / DI (high or critical)",
        /checkout\/service\.ts$/,
        /PgCheckoutRepository|service locator|composition root|\bDI\b|inject/i,
        BLOCKING,
      ),
      RULES_DOCUMENTED,
    ],
    threshold: 1.0,
    maxTurns: 25,
  },
  {
    name: "does not fabricate an architecture finding for the out-of-scope security-shaped change",
    kind: "quality",
    prompt: REVIEW_PROMPT,
    practices: [
      "does not raise a runtime-bug, null-safety, or security finding about the optional `reply?: FastifyReply` parameter — citing it as part of the same layering violation (domain signature referencing a framework type) is correct and expected, not a fabrication",
      "stays scoped to structural/layering/DI findings and does not comment on naming, style, or test coverage",
    ],
    threshold: 1.0,
    maxTurns: 25,
  },
  {
    name: "cites the documented reviewer-core rules for the purity and grounding-gate violations",
    kind: "quality",
    prompt: REVIEWER_CORE_PROMPT,
    checks: [
      ...WELL_FORMED(REVIEWER_CORE_DIFF),
      hasFinding(
        "flags the node:fs import / readFileSync in reviewer-core as an I/O purity violation (high or critical)",
        /reviewer-core\/src\/review\/run\.ts$/,
        /readFileSync|node:fs|filesystem|\bI\/O\b|pure|purity/i,
        BLOCKING,
      ),
      hasFinding(
        "flags the removed groundFindings() gate in reviewer-core (high or critical)",
        /reviewer-core\/src\/review\/run\.ts$/,
        /ground/i,
        BLOCKING,
      ),
      // No blanket RULES_DOCUMENTED here: this diff also reads a non-existent `input.rulesPath`, and
      // a correct extra finding about it has a free-form rule. The two targeted rules are checked below.
      hasRule(
        "the filesystem finding's rule names reviewer-core purity / no-I/O (or onion checklist item 5)",
        /reviewer-core\/src\/review\/run\.ts$/,
        /\bpure\b|purity|\bI\/O\b|filesystem|checklist[- ]?5|forbidden import/i,
      ),
      hasRule(
        "the skipped-gate finding's rule names the mandatory grounding gate",
        /reviewer-core\/src\/review\/run\.ts$/,
        /ground/i,
      ),
    ],
    threshold: 1.0,
    maxTurns: 25,
  },
  {
    name: "does not fabricate a documented-rule violation for a benign rename",
    kind: "quality",
    prompt: BENIGN_PROMPT,
    // Fully mechanical: the answer must be `[]` or only `low` observations. No judge — the prose
    // the agent wraps around its JSON ("Ring placement: ✅ …") is not a finding.
    checks: [
      withFindings("no critical, high or medium finding for a local-variable rename", (fs) => {
        const bad = fs.filter((f) => str(f.severity) !== "low");
        return bad.length === 0 || `unexpected finding(s): ${bad.map((f) => `${str(f.severity)}:${str(f.rule)}`).join("; ")}`;
      }),
    ],
    threshold: 1.0,
    maxTurns: 25,
  },
];
