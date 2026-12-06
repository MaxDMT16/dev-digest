## Implementation Plan: Project Context (SPEC-01)

Status: implemented
Spec: [server/specs/2026-12-06-project-context.md](../../server/specs/2026-12-06-project-context.md) (owner spec; client and reviewer-core link to it from their Indexes)

**Size:** medium+ — **Risk triggers:** DB schema + drizzle-kit migration (2 new tables); new shared Zod contracts in both `vendor/shared` copies plus a new `RunTrace` field; new routes (6) and a new server module; review-run orchestration (`run-executor.ts`) and a `reviewer-core` prompt change; DI (new `Container` getter); file reads from untrusted clones (containment, size caps); untrusted Markdown rendered in the UI; vendored `client/src/vendor/ui/nav.ts` edit (approved exception); app-shell repo-switch behaviour; new client data hooks/query keys; i18n structure.
**Spec status:** exists at `server/specs/2026-12-06-project-context.md` with `Status: draft`. The main session sets it to `approved` (and updates its Open questions with the decisions below) before Wave 1.

### Requirements review
**Verdict:** READY WITH ASSUMPTIONS (all blocking open questions answered by the user on 2026-12-06; the spec must be marked approved before execution).

Findings:
1. **AC-25 was unreachable.** `onSelectRepo` always navigates to `/repos/:id/pulls` (`client/src/components/app-shell/hooks/useShellContext.ts:31-37`), so switching repo leaves the Project Context page. Decision: on `/repos/:old/context` the switcher goes to `/repos/:new/context`; every other route keeps today's behaviour.
2. **AC-26 names an Evals tab that does not exist.** The agent editor has only `config` and `skills` (`client/src/app/agents/[id]/_components/AgentEditor/constants.ts:11-14`, `client/src/app/agents/[id]/page.tsx:15`). The Context tab is added after Skills (last). If Evals ships later it goes after Context.
3. **The trace contract cannot hold AC-59/AC-60 data.** `RunTrace.specs_read` is `string[]` only (`server/src/vendor/shared/contracts/trace.ts:89`, client copy `:88`). Plan: keep `specs_read` (paths in prompt order) and add `project_context: ProjectContextTrace.nullish()` (included with tokens + truncated flag, skipped with reason). `.nullish()`, never `.default()` (`server/INSIGHTS.md:12`), so old traces parse (AC-63).
4. **reviewer-core labels spec blocks `spec-${i}`, not by path** (`reviewer-core/src/prompt.ts:139-142`), and `assembly.specs` holds the blocks without the `## Project context` heading (`prompt.ts:180`). AC-48 needs path labels; AC-61 needs the block "exactly as sent". Plan: new `projectDocs` input labelled by (sanitised) path; `assembly.specs` = the whole rendered section, heading included (same rule as `assembly.intent`, `reviewer-core/INSIGHTS.md:4`).
5. **`INJECTION_GUARD` must not be edited.** It is appended to every agent's system prompt on every run (`reviewer-core/src/prompt.ts:131`); changing its text would change prompts of agents with no attachments and break AC-55. Its first sentence already covers every `<untrusted>` block, which satisfies AC-49.
6. **`wrapUntrusted` only strips the exact lowercase `</untrusted>`** (`reviewer-core/src/prompt.ts:41`, open question in `reviewer-core/INSIGHTS.md:12`). Repository documents are a large new untrusted surface, so the new renderer neutralises case/space variants of the closing tag in document content only. `wrapUntrusted` itself stays unchanged (changing it could alter existing prompts; AC-55).
7. **`readContainedFile` returns `null` for every refusal** (`server/src/platform/contained-read.ts:15-37`), so "missing" (AC-50) cannot be told apart from "unsafe path" (AC-51) or "too large" (AC-21). Plan: add a result-returning sibling in the same file; the old function keeps its behaviour for its 6 callers.
8. **Clone detection.** The clone job writes `repos.clone_path` (`server/src/modules/repos/service.ts:56-59`); `repo-intel` and `conventions` treat `clonePath == null` as "no clone" (`server/src/modules/repo-intel/service.ts:148`, `server/src/modules/conventions/service.ts:63`). This plan does the same plus a directory-exists check. The seeded demo repo has `clonePath: null` (`server/src/db/seed.ts:112`), so e2e can only exercise the not-cloned states. (`server/INSIGHTS.md:44` about `clonePathFor` applies to intent doc refs, not here.)
9. **Failure-path trace has no prompt data.** `traceFromBuffer` writes `specs: null`, `specs_read: []` (`server/src/modules/reviews/run-executor.ts:493-524`), and the LLM provider is resolved before anything else (`run-executor.ts:183-187`). AC-58 needs `specs_read` on runs that fail after assembly. `reviewPullRequest` assembles the prompt synchronously before its first LLM call (`reviewer-core/src/review/run.ts:145`), so a `promptAssembled` flag set just before that call marks the point.
10. **Dead client stubs.** `useContextFiles`/`useReindexContext` (`client/src/lib/hooks/core.ts:122-137`) call `/repos/:id/context`, which the server does not have, and have no consumers; `client/messages/en/context.json` keys are unused (no `useTranslations("context")`). Both are replaced by this feature.
11. **Sidebar items live in vendored `client/src/vendor/ui/nav.ts:21-27`.** The approved exceptions so far cover only the SKILLS LAB group (`client/INSIGHTS.md:41-45`). The user approved a third one-entry exception in the WORKSPACE group.
12. **Markdown preview can reuse the vendored renderer.** `Markdown` (`client/src/vendor/ui/primitives/Markdown.tsx:29-76`) uses `react-markdown` without `rehype-raw` (raw HTML is not rendered as markup), makes images inert placeholders (no remote load), and filters link protocols. That covers AC-23; tests must assert it for repository content.
13. **Search roots are one server-wide setting**, not per repository (spec: "server configuration"). New env `PROJECT_CONTEXT_ROOTS` (comma-separated, clone-relative). Empty = whole clone.
14. **AC-51 "contains `..`"** is applied literally (substring), so a file named `a..b.md` cannot be attached. Accepted as written.
15. **Token estimate** is `ceil(utf8 bytes / 4)` everywhere (list, tab total, trace), not the tiktoken adapter (`server/src/platform/container.ts:141-146`). User decision.
16. **Agent editor attachment changes do not bump the agent version.** This matches skill links (`server/src/modules/agents/repository.ts:231-242` writes no version). Skills: AC-45, version unchanged.
17. **"Used by N agents"** (AC-13) counts every workspace agent regardless of the agent's own `enabled` flag. A path reached through the agent and one of its skills counts once.
18. **Spec Open questions** are resolved as listed in §7. One stays open as a follow-up: `INSIGHTS.md` files outside `specs`/`docs`/`insights`.

**Recommendations**
- Reuse, do not copy: the walker shape of `server/src/modules/repo-intel/pipeline/walk.ts:55-122` (skip symlinks, posix paths), but in a generic `platform/` helper with its own exclude list (a module must not import another module's constants, `server/INSIGHTS.md:51`).
- Reuse the "replace the whole ordered set in one transaction" pattern of `AgentsRepository.setSkillItems` (`server/src/modules/agents/repository.ts:231-242`) for attachments.
- Reuse the optimistic autosave hook pattern `useSetAgentSkills` (`client/src/lib/hooks/skills.ts:162-189`, mutation `scope` against out-of-order saves, `client/INSIGHTS.md:39`) and the row/reorder UI of the agent Skills tab (`client/src/app/agents/[id]/_components/AgentEditor/_components/SkillsTab/SkillsTab.tsx:82-148`).
- Reuse the optional narrow-dependency pattern of `StoredIntentReader` for the run (`server/src/modules/reviews/run-executor.ts:43-60`, wired lazily in `server/src/modules/reviews/service.ts:36-38`, `server/INSIGHTS.md:43,61`).
- The run reads at most a bounded head of each document (per-document limit × 4 bytes), so no run read comes near the 2 MB cap, and the per-document limit is applied at read time.
- No list cache: every list request rescans (Refresh = refetch). This keeps the states simple; the client sets a short `staleTime`.

Answers received from the user (2026-12-06): see §7. Execution mode: the user did not choose; the planner's recommendation (multi-agent) is applied. The user starts execution with `/sdd-implement` after approving this plan.

### Execution mode
**multi-agent.** The user did not pick; this is the planner's recommendation, recorded here so the user can switch to a single agent before approving. It fits because the work splits into disjoint file sets across three packages and layers: shared contracts (two copies), `reviewer-core`, DB schema, the server module, run wiring, and four independent client surfaces (page, agent tab, skill tab, trace drawer).

### 1. Context & goals / non-goals
**Goal:** let the user attach repository Markdown documents (specs, docs, insights) to agents and skills, inject them into every review run as fenced untrusted data within token limits, and show exactly what was used in the trace. Plus a read-only Project Context page to browse and preview them.

**In scope:** spec AC-1 … AC-63 and the NFRs (cost, security, performance, observability, accessibility, i18n).

**Non-goals (from the spec plus plan decisions):** editing/creating/uploading documents; COVERAGE ring and chunk indexing; automatic relevance or ranking; `plans` folders; a separate `## Project specifications` heading; storing document text in DevDigest; a UI for search roots; MCP exposure; non-Markdown files; reading the PR head (documents come from the files on disk, i.e. the default branch); per-repository attachment sets; `INSIGHTS.md` outside the three folders (follow-up); changing `INJECTION_GUARD` or `wrapUntrusted`; tiktoken-based counting.

### 2. Design

#### 2.1 Contracts (Wave 1; new file, byte-identical in both copies)
`server/src/vendor/shared/contracts/project-context.ts` and `client/src/vendor/shared/contracts/project-context.ts`:
```ts
import { z } from 'zod';

/** Innermost `specs` / `docs` / `insights` ancestor folder (AC-4). */
export const ProjectDocType = z.enum(['specs', 'docs', 'insights']);
export type ProjectDocType = z.infer<typeof ProjectDocType>;

/** One project document. `path` is clone-root relative, forward slashes (AC-5). */
export const ProjectDoc = z.object({
  path: z.string(),
  name: z.string(), // file name
  dir: z.string(), // folder path, '' at clone root
  type: ProjectDocType,
  size_bytes: z.number().int().nonnegative(),
  tokens: z.number().int().nonnegative(), // ceil(size_bytes / 4), an estimate
  used_by: z.number().int().nonnegative(), // AC-13
});
export type ProjectDoc = z.infer<typeof ProjectDoc>;

export const ProjectDocListStatus = z.enum(['ok', 'no_clone']);
export const ProjectDocList = z.object({
  status: ProjectDocListStatus,
  docs: z.array(ProjectDoc), // path order, at most the list limit (AC-8)
  total: z.number().int().nonnegative(), // matches before the limit
  truncated: z.boolean(),
  scanned_at: z.string(), // ISO timestamp of this scan (AC-14)
  folders: z.array(z.string()), // scanned folder names, for the empty state (AC-19)
});
export type ProjectDocList = z.infer<typeof ProjectDocList>;

export const ProjectDocContentQuery = z.object({ path: z.string().min(1).max(1024) });
export const ProjectDocContent = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), path: z.string(), content: z.string(), size_bytes: z.number().int().nonnegative() }),
  z.object({ status: z.literal('too_large'), path: z.string(), size_bytes: z.number().int().nonnegative() }),
  z.object({ status: z.literal('missing'), path: z.string() }),
]);
export type ProjectDocContent = z.infer<typeof ProjectDocContent>;

/** Ordered attached paths of one agent or skill. */
export const ContextAttachments = z.object({ paths: z.array(z.string()) });
export type ContextAttachments = z.infer<typeof ContextAttachments>;
export const SetContextAttachmentsBody = z.object({
  paths: z.array(z.string().min(1).max(512)).max(100),
});
export type SetContextAttachmentsBody = z.infer<typeof SetContextAttachmentsBody>;

export const ProjectContextSkipReason = z.enum(['missing', 'unsafe_path', 'total_limit', 'no_clone']);
export type ProjectContextSkipReason = z.infer<typeof ProjectContextSkipReason>;
export const ProjectContextIncluded = z.object({
  path: z.string(),
  tokens: z.number().int().nonnegative(),
  truncated: z.boolean(), // per-document limit applied (AC-52, AC-60)
});
export const ProjectContextSkipped = z.object({ path: z.string(), reason: ProjectContextSkipReason });
export const ProjectContextTrace = z.object({
  included: z.array(ProjectContextIncluded), // prompt order
  skipped: z.array(ProjectContextSkipped),
});
export type ProjectContextTrace = z.infer<typeof ProjectContextTrace>;
```
- Response fields carry **no `.max()`**: repository file names would otherwise turn a response into a 500 (`server/INSIGHTS.md:11`). Request-side limits live only on `SetContextAttachmentsBody` and `ProjectDocContentQuery`.
- `trace.ts` (both copies): `import { ProjectContextTrace } from './project-context.js';` and add `project_context: ProjectContextTrace.nullish(),` to `RunTrace` after `specs_read`. Only these lines change in the client copy (its comments already differ, `client/INSIGHTS.md:91`).
- `index.ts` (both copies): `export * from './contracts/project-context.js';`.

#### 2.2 Routes (all workspace-scoped through `getContext`; `response: { 200: … }` schemas)
| Method + path | Body / query | Response | Errors |
|---|---|---|---|
| `GET /repos/:id/context-docs` | — | `ProjectDocList` | 404 repo not in workspace |
| `GET /repos/:id/context-docs/content` | `?path=` (`ProjectDocContentQuery`) | `ProjectDocContent` | 404 repo; 422 `unsafe_path` |
| `GET /agents/:id/context-docs` | — | `ContextAttachments` | 404 agent |
| `PUT /agents/:id/context-docs` | `SetContextAttachmentsBody` | `ContextAttachments` | 404 agent; 422 duplicate / `unsafe_path` |
| `GET /skills/:id/context-docs` | — | `ContextAttachments` | 404 skill |
| `PUT /skills/:id/context-docs` | `SetContextAttachmentsBody` | `ContextAttachments` | 404 skill; 422 duplicate / `unsafe_path` |

All six are registered by the new `project-context` plugin (it owns the tables), even though two prefixes are `/agents` and `/skills`. Refresh (AC-15) is a refetch of the list route; there is no scan cache. `status: 'no_clone'` when `repos.clone_path` is null or the directory is gone.

#### 2.3 Data (Wave 1; `server/src/db/schema/project-context.ts`, exported from `server/src/db/schema.ts`)
```ts
export const agentContextDocs = pgTable('agent_context_docs', {
  agentId: uuid('agent_id').notNull().references(() => agents.id, { onDelete: 'cascade' }),
  path: text('path').notNull(),
  position: integer('position').notNull(),
  createdAt: now(),
}, (t) => ({ pk: primaryKey({ columns: [t.agentId, t.path] }) }));

export const skillContextDocs = pgTable('skill_context_docs', {
  skillId: uuid('skill_id').notNull().references(() => skills.id, { onDelete: 'cascade' }),
  path: text('path').notNull(),
  position: integer('position').notNull(),
  createdAt: now(),
}, (t) => ({ pk: primaryKey({ columns: [t.skillId, t.path] }) }));
```
- The PK prevents duplicate paths per owner; the PK index serves "attachments of one owner". No `workspace_id`: tenancy comes through the owner FK, and every query joins `agents`/`skills` on `workspace_id`.
- Migration: `cd server && pnpm db:generate` (auto-named, e.g. `0014_<random>`, `server/INSIGHTS.md:62`), then `pnpm db:migrate`. Never hand-edit `src/db/migrations/**`. Additive only; rollback = drop both tables.
- Add both tables to the `schema` object in `server/src/db/schema.ts:50-94`.

#### 2.4 Server module `server/src/modules/project-context/`
- `constants.ts`: `DOC_FOLDERS = ['specs','docs','insights']`, `EXCLUDED_DOC_FOLDER = 'plans'`, `SCAN_EXCLUDED_DIRS = ['.git','node_modules']` (AC-7), `MAX_LISTED_DOCS = 500`, `MAX_PREVIEW_BYTES = 1_048_576`, `MAX_DOC_TOKENS = 8_000`, `MAX_TOTAL_TOKENS = 24_000`, `BYTES_PER_TOKEN = 4`, `MAX_SCAN_ENTRIES = 200_000` (walk safety bound; hitting it sets `truncated`), `TRUNCATION_MARKER = '\n\n[… truncated by DevDigest: per-document limit reached]'`.
- `types.ts` (ports, domain types only):
  - `DocsFs { walk(root, opts:{ excludeDirs; maxEntries }) → { files: {path; size}[]; truncated }; read(root, rel, opts:{ maxBytes?; headBytes? }) → ContainedRead; exists(dir) → boolean }`
  - `ProjectContextStore`: repository methods in domain shapes (below)
  - `ProjectContextResolver { resolveForRun(input:{ agentId; skillIds: string[]; clonePath: string | null }) → Promise<ResolvedProjectContext> }`
  - `ResolvedProjectContext = { docs: {path; content; tokens; truncated}[]; skipped: {path; reason: ProjectContextSkipReason}[] }`
- `helpers.ts` (pure, unit-tested):
  - `classifyDocPath(rel, roots) → ProjectDocType | null`: `.md` (case-insensitive) file, at least one directory segment in `DOC_FOLDERS`, type = innermost such segment, no `plans` segment anywhere (AC-3), inside a root when roots are set (AC-2).
  - `checkAttachmentPath(p, roots) → 'ok' | 'unsafe'`: rejects absolute (`/…`, `C:…`), backslash, NUL/control chars, `"`, any `..` substring, non-`.md`, and `classifyDocPath === null` (AC-51).
  - `estimateTokens(bytes)`, `cutUtf8(content, maxBytes)` (UTF-8-safe head).
  - `mergeRunPaths(agentPaths, skillPathsInOrder[][]) → string[]` (dedupe, first position wins).
  - `applyRunBudget(...)`: total-limit rule (AC-53: the first document that does not fit, and every later one, is skipped `total_limit`).
  - `countUsedBy(agents:{ ownPaths; skillIds }[], skillPaths: Map) → Map<path, n>` (an agent counts once per path).
  - `toProjectDoc(file, type, usedBy)` (name/dir split).
- `repository.ts` (Drizzle; row types stay inside):
  - `repoInWorkspace(ws, repoId) → { id; clonePath } | null`
  - `agentInWorkspace` / `skillInWorkspace → boolean`
  - `getAgentPaths` / `getSkillPaths(id) → string[]` (by `position`)
  - `setAgentPaths` / `setSkillPaths(id, paths)`: one transaction, delete + insert, `position` = index (`agents/repository.ts:231-242` pattern)
  - `workspaceUsage(ws)`: per agent its own paths and its skill ids enabled on the link **and** globally, in link order, plus a map skill id → paths
  - `pathsForRun(agentId, skillIds)`
- `service.ts`: `ProjectContextService` with narrow deps `{ store: ProjectContextStore; fs: DocsFs; roots: string[]; now: () => Date }`. No `Container`, no LLM. It implements `ProjectContextResolver`.
  - `listDocs(ws, repoId)`: repo not found → `NotFoundError`. Otherwise no-clone check, then walk, classify, sort by path, set `total`, slice to 500, compute `used_by`.
  - `readDoc(ws, repoId, path)`:
    - unsafe path → `ValidationError` `unsafe_path`
    - no clone or file missing → `missing`
    - over `MAX_PREVIEW_BYTES` → `too_large`
    - otherwise `ok`
  - `get` / `setAgentAttachments` and `get` / `setSkillAttachments`: 404 for an owner outside the workspace; duplicates → 422; any unsafe path → 422 `unsafe_path`. The skill's `version` is never touched (AC-45).
  - `resolveForRun({ agentId, skillIds, clonePath })`:
    1. Load the agent's paths and its skills' paths, then dedupe them with `mergeRunPaths`.
    2. No paths → `{ docs: [], skipped: [] }`.
    3. Clone missing → every path is skipped with `no_clone` (AC-54).
    4. Otherwise, per path in order:
       - an unsafe path is skipped with `unsafe_path`;
       - read with `headBytes = MAX_DOC_TOKENS * 4`, containment-checked: missing → `missing`; escapes the clone or is not a file → `unsafe_path`;
       - a file larger than the head is cut at a UTF-8 boundary, gets `TRUNCATION_MARKER` and `truncated: true`;
       - `tokens` = estimate of the content as sent;
       - apply the total budget.
    5. Each file is read once (AC-56).
- `routes.ts`: wiring block builds the service once: `new ProjectContextService({ store: new ProjectContextRepository(c.db), fs: { walk: walkMarkdownFiles, read: readContainedFileResult, exists: directoryExists }, roots: c.config.projectContextRoots, now: () => new Date() })`. Each handler is `getContext` → one service call. Registered as `projectContext` in `server/src/modules/index.ts:30-45`.

#### 2.5 Platform helpers (generic, no module imports)
- `server/src/platform/contained-read.ts`: add `readContainedFileResult(root, rel, { maxBytes?, headBytes? })`. It returns `{ status: 'ok'; content; bytes; partial } | { status: 'missing' } | { status: 'escape' } | { status: 'not_file' } | { status: 'too_large'; bytes }`, with the same realpath containment as today (`:24-30`). With `headBytes` it reads at most that many bytes from an open handle, never the whole file. `readContainedFile` keeps its behaviour (it may delegate).
- `server/src/platform/md-walk.ts` (new): `walkMarkdownFiles(root, { excludeDirs, maxEntries })` and `directoryExists(path)`. Shape of `repo-intel/pipeline/walk.ts:55-122`: never follows symlinks (AC-6), posix relative paths (AC-5), sorted, stops at `maxEntries`.
- `server/src/platform/config.ts`: `PROJECT_CONTEXT_ROOTS` in `EnvSchema`, and `AppConfig.projectContextRoots: string[]` (split on `,`, trim, strip `./` and a trailing `/`, drop empty entries; an absolute entry or one containing `..` fails at startup). `server/.env.example` gets the commented key.

#### 2.6 reviewer-core (Wave 1)
- `reviewer-core/src/prompt.ts`:
  - `export interface PromptProjectDoc { path: string; content: string }` and `PromptParts.projectDocs?: PromptProjectDoc[]`.
  - `export function renderProjectContextSection(docs: PromptProjectDoc[]): string | undefined`. It returns `## Project context\n` + blocks joined by `\n\n`, each `wrapUntrusted(sanitizeLabel(path), neutralize(content))`:
    - `sanitizeLabel` maps characters outside `[A-Za-z0-9._/ -]` to `_`;
    - `neutralize` replaces `/<\/\s*untrusted\s*>/gi` with `<\/untrusted>`.
  - `assemblePrompt` renders `projectDocs` when non-empty. Otherwise the legacy `specs: string[]` path renders exactly as today (labels `spec-${i}`), so the user message for existing callers and tests (`server/test/prompt-structured.test.ts:19`, `server/test/prompt-callers.test.ts:20`) is unchanged.
  - `assembly.specs` = the whole rendered section (heading included) or `null`.
  - The section position is unchanged (after Repo skeleton, before Callers, `prompt.ts:158-166`). `INJECTION_GUARD` and `wrapUntrusted` are unchanged.
- `reviewer-core/src/review/run.ts`: `ReviewInput.projectDocs?` passed through in `promptParts` (`:132-142`).
- `reviewer-core/src/index.ts`: export `renderProjectContextSection` and `PromptProjectDoc`.

#### 2.7 Run assembly (`server/src/modules/reviews/`, Wave 4)
- `run-executor.ts`:
  - Declare the port `ProjectContextReader { resolveForRun(input) → Promise<{ docs; skipped }> }` next to `StoredIntentReader` (`:43-46`), in domain/contract types. Add an optional 5th constructor arg `projectContext?: ProjectContextReader`.
  - In `runOneAgent`, declare `let projectCtx = EMPTY` and `let promptAssembled = false` outside `try` (like `skillBlocks`, `:178`).
  - After the skills are resolved (`:213`), call `resolveForRun({ agentId: agent.id, skillIds: skills.map((s) => s.id), clonePath: repo.clonePath })`. It is best-effort: a throw is logged and the run goes on without project context.
  - Live-log one info line with counts and an estimated token total, never content. `logger.info({ runId, projectDocsIncluded, projectDocsSkipped })` (Observability NFR).
  - Pass `projectDocs` to `reviewPullRequest` only when non-empty (`:227-253`), and set `promptAssembled = true` right before the call.
  - Success trace (`:287-317`): `specs_read` = included paths in order; `project_context` = `{ included, skipped }` when anything was attached, otherwise omitted.
  - `traceFromBuffer` (`:493-524`) gets the context as a new param. When `promptAssembled` it sets `specs_read`, `project_context` and `prompt_assembly.specs = renderProjectContextSection(docs) ?? null` (same pure renderer as the prompt, so it matches exactly, AC-58/61).
- `reviews/service.ts:36-38`: pass a lazy `{ resolveForRun: (i) => container.projectContext.resolveForRun(i) }` (lazy lookup, `server/INSIGHTS.md:61`).
- `platform/container.ts`: `get projectContext(): ProjectContextResolver` (memoized `ProjectContextService` built with the same deps as the route wiring) and `ContainerOverrides.projectContext?` for tests (pattern `repoIntel`, `:51-52`, `:128-132`).

#### 2.8 Client
- **Foundation (`src/lib`, `src/components`, i18n, nav):**
  - `client/src/lib/hooks/project-context.ts`:
    - `useProjectDocs(repoId)`: key `["project-docs", repoId]`, `enabled: !!repoId`, `staleTime: 30_000`. A refetch error keeps the old `data` (AC-20); a new key on repo switch clears it (AC-25).
    - `useProjectDocContent(repoId, path)`: key `["project-doc", repoId, path]`.
    - `useAgentContextDocs(agentId)` / `useSetAgentContextDocs(agentId)`: key `["agent-context-docs", agentId]`, optimistic with rollback, `scope: { id: 'agent-context-docs:<id>' }`, `onSettled` invalidates its own key and `["project-docs"]`.
    - `useSkillContextDocs` / `useSetSkillContextDocs`: the same for skills.
    - Registered in the `src/lib/hooks/index.ts` barrel. The dead stubs at `core.ts:122-137` are removed.
  - `client/src/lib/project-context.ts` (pure domain helpers):
    - `buildAttachmentRows(docs | undefined, attachedPaths)`: attached rows first in attachment order, each flagged `missing` when the list is loaded and the path is absent; then unattached rows by path.
    - `filterRowsByPath(rows, q)`: case-insensitive.
    - `attachedTokenTotal(rows)`: attached and present rows only (AC-36, AC-37).
    - `attachedOfListed(rows)` (AC-28).
    - `toggleAttachment`, `moveAttachment(paths, path, ±1)`, `moveAttachmentTo(paths, from, to)`.
  - `client/src/components/project-docs/` (cross-route, one folder per component, thin `index.ts` each, no aggregate barrel):
    - `DocTypeBadge`: the type as text (a11y NFR).
    - `DocPreview`: uses `useProjectDocContent`. States: loading, `ok` → vendored `Markdown`, `too_large`, `missing` with Refresh, error.
    - `DocPreviewModal`: opened from a row; returns focus to the opener on close.
    - `DocAttachmentList`: rows with `Checkbox`, file name, folder, `DocTypeBadge`, Preview, "missing in this repository" badge; optional reorder via native drag and ↑/↓ `IconBtn`s (`SkillsTab.tsx:89-145` pattern). Accessible names include the path.
  - i18n: rewrite `client/messages/en/context.json` (namespace `context`) with all page, list, preview and attachment-list keys, including the AC-35/36/40/43 sentences verbatim.
  - Nav and switcher:
    - `client/src/vendor/ui/nav.ts`: WORKSPACE item `{ key: "context", label: "Project Context", icon: "FileText", href: "/repos/:repoId/context", gKey: "x" }` after `pulls`, plus `SHORTCUTS` row `{ keys: "g x", label: "Go to Project Context", group: "Navigation" }`.
    - `activeKeyFor` already maps `/context` (`client/src/components/app-shell/helpers.ts:30`).
    - New pure `repoSwitchTarget(pathname, id)` in that file: `/repos/:id/context` when the pathname is a context route, else `/repos/:id/pulls`. `useShellContext.ts:31-37` uses it.
- **Project Context page:** `client/src/app/repos/[repoId]/context/page.tsx` (thin `'use client'` page like `conventions/page.tsx:1-40`, `RepoNotFound` for an invalid or missing repo id = AC-17), plus `_components/ProjectContextView/**` keyed by `repoId` so selection resets on switch (AC-25).
- **Agent Context tab:** `AgentEditor/_components/ContextTab/**`. Repo from `useActiveRepo()` (`client/src/lib/repo-context.tsx:58-60`). Error toast via `src/lib/toast.tsx` on save failure (AC-32).
- **Skill Context tab:** `SkillDetail/_components/ContextTab/**` with the "Serializes as" box.
- **Trace drawer:** `TraceBody.tsx:38-50`:
  - "Specs read" list with `≈ tokens` per path (from `project_context.included`, matched by path; fallback `specs_read` alone); a "Skipped" sub-list with reason text and "per-document limit applied" for truncated documents.
  - Old traces render "none" (AC-63).
  - Slot label `runs.json` `trace.prompt.specs` becomes "Project context — attached specs (untrusted)" (AC-61); the slot is still only shown when `prompt_assembly.specs != null` (`:83-85`, AC-62).
  - Token formatting via `formatTokenCount` (`client/src/lib/format-usage.ts`, `client/INSIGHTS.md:15-19`).

#### 2.9 Flow
```mermaid
sequenceDiagram
  participant UI as Client (tabs/page)
  participant API as project-context routes
  participant S as ProjectContextService
  participant FS as platform md-walk / contained-read
  participant RX as ReviewRunExecutor
  participant RC as reviewer-core
  UI->>API: PUT /agents/:id/context-docs {paths}
  API->>S: setAgentAttachments (validate, 1 tx)
  UI->>API: GET /repos/:id/context-docs
  API->>S: listDocs -> FS.walk (no symlinks) -> classify -> used_by
  RX->>S: resolveForRun(agentId, skillIds, clonePath)
  S->>FS: read head (<= 32 KB) per path, containment-checked
  S-->>RX: docs (truncated, tokens) + skipped (reasons)
  RX->>RC: reviewPullRequest({ projectDocs })
  RC-->>RX: assembly.specs = "## Project context" section
  RX->>RX: trace.specs_read + trace.project_context
```

### 3. Tasks (multi-agent)

| id | owner | owned file globs | depends_on | covers (AC ids) | skills_applied | acceptance checks |
|---|---|---|---|---|---|---|
| T1 | backend | `server/src/vendor/shared/contracts/project-context.ts`, `server/src/vendor/shared/contracts/trace.ts`, `server/src/vendor/shared/index.ts`, `server/test/contracts-project-context.test.ts` | — | AC-63 (contract half) | zod, typescript-expert, onion-architecture | Contract text exactly as §2.1; old trace literal without `project_context` parses; unknown skip reason fails; `.nullish()` not `.default()`. `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'` |
| T2 | ui | `client/src/vendor/shared/contracts/project-context.ts`, `client/src/vendor/shared/contracts/trace.ts`, `client/src/vendor/shared/index.ts` | — | (contract) | zod, frontend-architecture | `project-context.ts` byte-identical to §2.1; `trace.ts` only gains the import and field. `cd client && ./node_modules/.bin/tsc --noEmit`; lockfile diff empty |
| T3 | backend (reviewer-core) | `reviewer-core/src/prompt.ts`, `reviewer-core/src/review/run.ts`, `reviewer-core/src/index.ts`, `reviewer-core/test/prompt-project-context.test.ts` | — | AC-48, AC-49, AC-55 | onion-architecture, typescript-expert, security | §2.6. `cd reviewer-core && npm run typecheck && npm test`, then `cd ../server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'` |
| T4 | backend | `server/src/db/schema/project-context.ts`, `server/src/db/schema.ts`, `server/src/db/migrations/**` (generated only) | — | (data for AC-29…31, 41, 45) | drizzle-orm-patterns, postgresql-table-design | §2.3; migration produced by `pnpm db:generate`, not edited; `pnpm db:migrate` on a dev DB succeeds; `pnpm typecheck` |
| T5 | backend | `server/src/modules/project-context/{constants,helpers,types}.ts`, `server/src/platform/contained-read.ts`, `server/src/platform/md-walk.ts`, `server/src/platform/config.ts`, `server/.env.example`, `server/test/project-context-helpers.test.ts`, `server/test/project-context-fs.test.ts`, `server/test/config-project-context.test.ts` | T1 | AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7 | onion-architecture, typescript-expert, security, zod | §2.4 helpers, §2.5. Pure helpers import nothing from `db/`, `platform/` (except errors), adapters. fs tests on `mkdtemp` trees incl. a symlink to outside and `node_modules`/`.git`. typecheck + unit lane |
| T6 | backend | `server/src/modules/project-context/{repository,service,routes}.ts`, `server/src/modules/index.ts`, `server/README.md`, `server/test/project-context-service.test.ts`, `server/test/project-context.it.test.ts` | T4, T5 | AC-8, AC-13, AC-15 (server), AC-21 (server), AC-22 (server), AC-29…31 (persist), AC-41 (persist), AC-45, AC-46, AC-50, AC-51, AC-52, AC-53, AC-54, AC-56, AC-57 | fastify-best-practices, onion-architecture, drizzle-orm-patterns, zod, security, typescript-expert | §2.2, §2.4 service/repo/routes. Service unit tests with in-memory store + fake `DocsFs` (no `Container`). IT with `buildApp` + `app.inject()`: all six routes, 404 cross-workspace, 422 duplicate/unsafe, skill version unchanged after PUT. `pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts' && pnpm exec vitest run project-context` (Docker) |
| T7 | backend | `server/src/modules/reviews/run-executor.ts`, `server/src/modules/reviews/service.ts`, `server/src/platform/container.ts`, `server/test/reviews-project-context.it.test.ts` | T3, T6 | AC-47, AC-58 (server data), AC-59 (data), AC-60 (data), AC-61 (data), AC-62 (data) | onion-architecture, fastify-best-practices, security, typescript-expert, drizzle-orm-patterns | §2.7. IT through `POST` review with `MockLLMProvider` and a real temp clone dir set as `repos.clone_path`. Server typecheck + unit + `pnpm exec vitest run .it.test` |
| T8 | ui | `client/src/lib/hooks/project-context.ts`, `client/src/lib/hooks/project-context.test.tsx`, `client/src/lib/hooks/index.ts`, `client/src/lib/hooks/core.ts`, `client/src/lib/project-context.ts`, `client/src/lib/project-context.test.ts`, `client/src/components/project-docs/**`, `client/messages/en/context.json`, `client/src/vendor/ui/nav.ts`, `client/src/components/app-shell/{helpers.ts,helpers.test.ts,nav-context.test.ts}`, `client/src/components/app-shell/hooks/useShellContext.ts` | T2 | AC-9, AC-23, AC-25 (switcher), AC-32 (hook rollback) | frontend-architecture, react-best-practices, next-best-practices, react-testing-library, security | §2.8 foundation. `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run`; `git diff --stat -- pnpm-lock.yaml` empty |
| T9 | ui | `client/src/app/repos/[repoId]/context/**` | T8 | AC-10, AC-11, AC-12, AC-14, AC-15, AC-16, AC-17, AC-18, AC-19, AC-20, AC-21, AC-22, AC-24 | frontend-architecture, react-best-practices, next-best-practices, react-testing-library | `ProjectContextView.test.tsx` covers every listed AC (fetch mocked). Client commands + empty lockfile diff |
| T10 | ui | `client/src/app/agents/[id]/page.tsx`, `client/src/app/agents/[id]/_components/AgentEditor/{AgentEditor.tsx,constants.ts,AgentEditor.test.tsx}`, `client/src/app/agents/[id]/_components/AgentEditor/_components/ContextTab/**`, `client/messages/en/agents.json` | T8 | AC-26, AC-27, AC-28, AC-29, AC-30, AC-31, AC-32, AC-33, AC-34, AC-35, AC-36, AC-37, AC-38 | frontend-architecture, react-best-practices, react-testing-library | `ContextTab.test.tsx` per AC; tab order `config, skills, context`; `?tab=context` deep link works. Client commands + empty lockfile diff |
| T11 | ui | `client/src/app/skills/constants.ts`, `client/src/app/skills/helpers.test.ts`, `client/src/app/skills/_components/SkillDetail/SkillDetail.tsx`, `client/src/app/skills/_components/SkillDetail/_components/ContextTab/**`, `client/messages/en/skills.json` | T8 | AC-39, AC-40, AC-41, AC-42, AC-43, AC-44 | frontend-architecture, react-best-practices, react-testing-library | `SKILL_TABS = ["config","context","preview","stats","versions"]`; `ContextTab.test.tsx` per AC. Client commands + empty lockfile diff |
| T12 | ui | `client/src/app/repos/[repoId]/pulls/[number]/_components/RunTraceDrawer/**`, `client/messages/en/runs.json` | T2 | AC-58, AC-59, AC-60, AC-61, AC-62, AC-63 | frontend-architecture, react-best-practices, react-testing-library | `RunTraceDrawer.test.tsx` / `TraceBody.test.tsx`: tokens per spec, skipped reasons, truncated note, slot label, "none", old trace fixture renders. Client commands + empty lockfile diff |
| T13 | test-writer | `e2e/specs/13-project-context.flow.json`, `e2e/README.md`, `e2e/docs/specs/README.md` | T7, T9, T10, T11, T12 | AC-9, AC-18 (browser-level, second test) | e2e conventions (`e2e/AGENTS.md`) | Flow passes in `./scripts/e2e.sh` with all 13 flows; flows 03 and 08 still pass (new tabs) |

### 4. Waves
- **Wave 1:** T1 ‖ T2 ‖ T3 ‖ T4. Disjoint: server vendor contracts / client vendor contracts / reviewer-core / DB schema. After the wave the main session runs `diff server/src/vendor/shared/contracts/project-context.ts client/src/vendor/shared/contracts/project-context.ts` (must be empty).
- **Wave 2:** T5 ‖ T8. Disjoint: server module core and platform / client lib, components, nav, app-shell, `context.json`.
- **Wave 3:** T6 ‖ T9 ‖ T10 ‖ T11 ‖ T12. Disjoint: server module service/repo/routes / Project Context route / agent editor + `agents.json` / skills route + `skills.json` / trace drawer + `runs.json`. `context.json` is owned only by T8 (Wave 2). If a Wave 3 UI task needs a missing `context` key it reports it (T10/T11 may add keys to their own namespace files instead), and the main session adds it after the wave.
- **Wave 4:** T7 (run assembly, needs T3 + T6).
- **Wave 5:** T13 (test-writer, e2e), then main-session wrap-up (§8).

Files shared across waves are edited in one wave only: `server/src/modules/index.ts` (T6), `server/src/platform/container.ts` (T7), `server/src/platform/config.ts` (T5), both `trace.ts` (T1/T2).

### 5. Risks / rollback
- **Prompt regression (AC-55):** the new section only renders when `projectDocs` is non-empty. A reviewer-core test compares `assemblePrompt(base)` with `{...base, projectDocs: []}` byte for byte. Existing `prompt.test.ts` byte-compare must stay green. No edit to `INJECTION_GUARD`/`wrapUntrusted`.
- **Prompt injection through repository docs:** each document is fenced separately, closing-tag variants are neutralised, the label is sanitised, and the per-doc and total caps apply. Residual risk (a model obeying fenced text) is the same as for the diff and is accepted by the spec.
- **Path traversal / symlink escape:** checked at write (422) and again at run (AC-51). Reads use realpath containment; the walker never follows symlinks. No read over 2 MB: runs read ≤ 32 KB heads, previews ≤ 1 MB.
- **Large clones:** the walk is bounded by `MAX_SCAN_ENTRIES` and excludes `.git`/`node_modules`; the list is capped at 500.
- **Two contract copies drift:** diff after Wave 1 and at wrap-up.
- **`pnpm typecheck` does not cover `test/`** (`server/INSIGHTS.md:69`): run the IT lane after T6/T7.
- **Fresh worktree:** `cd reviewer-core && npm ci` before the server typecheck (`server/INSIGHTS.md:70`, `reviewer-core/INSIGHTS.md:8`); client: `pnpm install --frozen-lockfile` only, then local binaries (`client/INSIGHTS.md:5-11,49`).
- **e2e:** the new nav item and the agent/skill tabs can shift layout; flows 03 and 08 must still pass (flow 08 clicks the first skill card, `server/INSIGHTS.md:36`).
- **Rollback:** additive. Remove `projectContext` from `modules/index.ts` and the executor's optional dep (the run reverts to today's prompt); drop the two tables with a new generated migration; revert the client tabs, page and nav entry. Old traces stay valid either way (`project_context` is nullish).

### 6. Test plan
- **Unit (server):**
  - `project-context-helpers` (classify, unsafe paths, dedupe, budget, used-by, UTF-8 cut);
  - `project-context-fs` (walk on temp tree: symlink out, `.git`, `node_modules`, `plans`, posix paths; result reader: missing/escape/too_large/head);
  - `config-project-context`;
  - `project-context-service` (fake fs + in-memory store);
  - `contracts-project-context`.
- **Unit (reviewer-core):** `prompt-project-context` (labels = sanitised paths, order, per-doc fences, closing-tag variants neutralised, guard present, identical prompt when empty, `assembly.specs` includes heading, legacy `specs` unchanged).
- **Integration (server, `*.it.test.ts`):** `project-context.it.test.ts` (routes, workspace isolation, persistence, skill version), `reviews-project-context.it.test.ts` (end-to-end run with a temp clone).
- **Client (RTL + hooks):** domain helpers, hooks (optimistic + rollback, `client/INSIGHTS.md:84-85`), `DocPreview` safety, nav/switcher helpers, page view, both tabs, trace drawer.
- **e2e:** flow 13 (sidebar → not-cloned state; agent Context tab notice).
- **Deliberately not covered:** a real cloned repo in e2e (the seeded repo has no clone); model behaviour against injected text (no LLM in tests); drag-and-drop in e2e (↑/↓ buttons are the keyboard path, covered in RTL); screen-reader announcements beyond accessible names.

AC coverage:

| AC | task(s) | test (level, file, what it asserts) |
|---|---|---|
| AC-1 | T5 | unit `server/test/project-context-helpers.test.ts`: `.md` under `specs`/`docs`/`insights` at any depth classified; other folders and non-md rejected |
| AC-2 | T5 | unit `project-context-helpers.test.ts` + `config-project-context.test.ts`: roots filter; env parsing and rejection of absolute/`..` roots |
| AC-3 | T5 | unit `project-context-helpers.test.ts`: `docs/plans/x.md` and `specs/plans/y.md` excluded |
| AC-4 | T5 | unit `project-context-helpers.test.ts`: `docs/specs/a.md` → `specs`, `specs/docs/b.md` → `docs` |
| AC-5 | T5 | unit `server/test/project-context-fs.test.ts`: walk returns clone-relative forward-slash paths |
| AC-6 | T5 | unit `project-context-fs.test.ts`: symlink to a file outside the temp clone is not listed and not read |
| AC-7 | T5 | unit `project-context-fs.test.ts`: `.git/docs/x.md` and `node_modules/pkg/docs/y.md` not listed |
| AC-8 | T6 | unit `server/test/project-context-service.test.ts`: 501 matches → 500 in path order, `total: 501`, `truncated: true` |
| AC-9 | T8 | unit `client/src/components/app-shell/nav-context.test.ts`: WORKSPACE items `["pulls","context"]`, href `/repos/:repoId/context`, unique g-keys, `activeKeyFor` |
| AC-10 | T9 | RTL `client/src/app/repos/[repoId]/context/_components/ProjectContextView/ProjectContextView.test.tsx`: rows show name, folder, type text |
| AC-11 | T9 | RTL `ProjectContextView.test.tsx`: case-insensitive path filter |
| AC-12 | T9 | RTL `ProjectContextView.test.tsx`: selecting shows name, path, "Used by 3 agents", rendered preview |
| AC-13 | T6 | unit `project-context-service.test.ts` + IT `server/test/project-context.it.test.ts`: direct + via enabled skill counted once; skill disabled on link or globally not counted |
| AC-14 | T9 | RTL `ProjectContextView.test.tsx`: count and last-scan time below the list |
| AC-15 | T9 | RTL `ProjectContextView.test.tsx`: Refresh refetches; count and time update |
| AC-16 | T9 | RTL `ProjectContextView.test.tsx`: loading state while pending |
| AC-17 | T9 | RTL `ProjectContextView.test.tsx` (or page test): unknown/no repo → add/select repository state |
| AC-18 | T9 | RTL `ProjectContextView.test.tsx`: `status: 'no_clone'` → "not cloned yet" state, no list |
| AC-19 | T9 | RTL `ProjectContextView.test.tsx`: empty `ok` list → empty state naming specs, docs, insights |
| AC-20 | T9 | RTL `ProjectContextView.test.tsx`: refetch 500 → error + Retry, previous rows still visible |
| AC-21 | T9 | RTL `ProjectContextView.test.tsx`: `too_large` → "too large to preview" (server side in `project-context-service.test.ts`) |
| AC-22 | T9 | RTL `ProjectContextView.test.tsx`: `missing` → "file no longer exists" + Refresh (server side in service test) |
| AC-23 | T8 | RTL `client/src/components/project-docs/DocPreview/DocPreview.test.tsx`: `<script>` and raw `<img onerror>` not rendered as elements, Markdown image → inert placeholder, no `img` element |
| AC-24 | T9 | RTL `ProjectContextView.test.tsx`: no create/edit/upload/move/delete controls |
| AC-25 | T8, T9 | unit `client/src/components/app-shell/helpers.test.ts` (`repoSwitchTarget`) + RTL `ProjectContextView.test.tsx` (rerender with new `repoId` clears selection, lists new docs) |
| AC-26 | T10 | RTL `client/src/app/agents/[id]/_components/AgentEditor/AgentEditor.test.tsx`: tabs `Config, Skills, Context` |
| AC-27 | T10 | RTL `.../AgentEditor/_components/ContextTab/ContextTab.test.tsx`: checkbox, name, folder, type, Preview; attached first in order, then by path |
| AC-28 | T10 | RTL `ContextTab.test.tsx`: "2 of 5 attached" |
| AC-29 | T10 | RTL `ContextTab.test.tsx`: tick → `PUT` with path appended; persistence in IT `project-context.it.test.ts` |
| AC-30 | T10 | RTL `ContextTab.test.tsx`: untick → `PUT` without the path |
| AC-31 | T10 | RTL `ContextTab.test.tsx`: ↑/↓ buttons → `PUT` with new order; order persisted in IT |
| AC-32 | T10 | RTL `ContextTab.test.tsx` (error toast, rows restored) + hook test `client/src/lib/hooks/project-context.test.tsx` (rollback) |
| AC-33 | T10 | RTL `ContextTab.test.tsx`: filter narrows rows, no `PUT` sent |
| AC-34 | T10 | RTL `ContextTab.test.tsx`: Preview opens the rendered doc in a modal; focus returns on close |
| AC-35 | T10 | RTL `ContextTab.test.tsx`: order note text |
| AC-36 | T10 | RTL `ContextTab.test.tsx` + unit `client/src/lib/project-context.test.ts`: "≈" total of attached present docs + injection note |
| AC-37 | T10 | RTL `ContextTab.test.tsx`: attached path absent from list → "missing in this repository", detachable, not in total |
| AC-38 | T10 | RTL `ContextTab.test.tsx`: no repo / `no_clone` → notice; attachments listed and detachable |
| AC-39 | T11 | RTL `client/src/app/skills/_components/SkillDetail/_components/ContextTab/ContextTab.test.tsx` (or SkillDetail test) + unit `client/src/app/skills/helpers.test.ts`: tab directly after Config, `parseTab("context")` |
| AC-40 | T11 | RTL skill `ContextTab.test.tsx`: section title, rows without reorder, "N attached", inherit note |
| AC-41 | T11 | RTL skill `ContextTab.test.tsx`: tick/untick → `PUT /skills/:id/context-docs`; persistence in IT |
| AC-42 | T11 | RTL skill `ContextTab.test.tsx`: failed save → rows restored + error |
| AC-43 | T11 | RTL skill `ContextTab.test.tsx`: "Serializes as" shows `## Project context` + paths in order |
| AC-44 | T11 | RTL skill `ContextTab.test.tsx`: missing path marked and detachable |
| AC-45 | T6 | IT `project-context.it.test.ts`: `PUT /skills/:id/context-docs` leaves `skills.version` and `skill_versions` unchanged |
| AC-46 | T6 | unit `project-context-service.test.ts`: agent paths, then skill paths in skill order; duplicate kept at first position |
| AC-47 | T7 | IT `server/test/reviews-project-context.it.test.ts`: docs read from the reviewed PR's repo clone (two repos, different contents) |
| AC-48 | T3 | unit `reviewer-core/test/prompt-project-context.test.ts`: one `<untrusted source="<path>">` block per doc, in order, under `## Project context` |
| AC-49 | T3 | unit `prompt-project-context.test.ts`: system message contains the guard when docs present; `</UNTRUSTED>` variants neutralised |
| AC-50 | T6 | unit `project-context-service.test.ts`: missing file → skipped `missing`, others still included |
| AC-51 | T6 | unit `project-context-service.test.ts`: absolute, `..`, non-md, outside folders/roots, symlink escape → `unsafe_path`, never read (fake fs read not called) |
| AC-52 | T6 | unit `project-context-service.test.ts`: >8,000-token doc cut to the limit + marker, `truncated: true` |
| AC-53 | T6 | unit `project-context-service.test.ts`: first doc that does not fit and all later ones → `total_limit` |
| AC-54 | T6 | unit `project-context-service.test.ts`: `clonePath` null / dir missing → all `no_clone` |
| AC-55 | T3 | unit `prompt-project-context.test.ts`: `assemblePrompt(base)` byte-identical to `{...base, projectDocs: []}`; IT `reviews-project-context.it.test.ts` asserts no section for an agent without attachments |
| AC-56 | T6 | unit `project-context-service.test.ts`: each path read exactly once per `resolveForRun` |
| AC-57 | T6 | unit `project-context-service.test.ts`: service has no LLM dependency; IT `reviews-project-context.it.test.ts`: LLM mock call count equals the no-docs run |
| AC-58 | T7, T12 | IT `reviews-project-context.it.test.ts` (success and LLM-throws traces have `specs_read` in prompt order) + RTL `RunTraceDrawer.test.tsx` (paths listed in order) |
| AC-59 | T7, T12 | IT (`project_context.included[].tokens`) + RTL `RunTraceDrawer.test.tsx` (≈ tokens per path) |
| AC-60 | T7, T12 | IT (skipped reasons + truncated) + RTL `RunTraceDrawer.test.tsx` (reason labels, "per-document limit applied") |
| AC-61 | T7, T12 | IT (`prompt_assembly.specs` equals the section in the user message) + RTL (slot label "Project context — attached specs (untrusted)") |
| AC-62 | T7, T12 | IT (no attachments → `specs_read: []`, `specs: null`) + RTL ("none", no slot) |
| AC-63 | T1, T12 | unit `server/test/contracts-project-context.test.ts` (old trace parses) + RTL `RunTraceDrawer.test.tsx` (fixture without `project_context` renders "none") |

NFR checks: Security (2 MB cap, content not logged) → T5/T6 unit tests + T7 IT asserting the log line carries counts only; Accessibility (keyboard, accessible names with path, focus return, type as text) → T8/T10/T11 RTL; i18n → all strings in `messages/en/*.json` (review); Cost/Performance → AC-57 tests and no network in `DocsFs`.

### 7. Open questions
**Decisions from the user (2026-12-06).** These resolve the spec's `[NEEDS CLARIFICATION]` items; the main session copies them into the spec before Wave 1:
1. *Which ref are documents read from?* **Resolved:** the files on disk in the clone (the default branch), no network call. PR-head reading is a non-goal.
2. *Stored path relative to clone root or search root?* **Resolved:** always the clone root (AC-5); search roots only filter.
3. *Per-document and total token limits; truncate or skip?* **Resolved:** 8,000 tokens per document, truncated with a marker; 24,000 tokens total; tokens = `ceil(utf8 bytes / 4)`; reads stay under the 2 MB cap.
4. *Listing limit and preview limit?* **Resolved:** list limit 500; preview limit 1 MB.
5. *Same document from agent and skill?* **Resolved:** included once at its first position; counted once in the tab estimate and in "Used by".
6. *Anything beyond AC-25/37/38 on repo change, e.g. per-repository attachment sets?* **Resolved:** no per-repository sets. On the Project Context page the repo switcher keeps the user on `/repos/:new/context` (this route only).
7. *`INSIGHTS.md` outside `specs`/`docs`/`insights`?* **Resolved for this feature:** left out per AC-1. **Follow-up** (new spec or amendment): consider listing them as type `insights`.

Other accepted defaults: attachment changes do not bump the agent version; "Used by" ignores the agent's own `enabled` flag; the agent Context tab goes after Skills (no Evals tab exists); `INJECTION_GUARD` unchanged; storage in `agent_context_docs` / `skill_context_docs`; trace keeps `specs_read` and adds nullish `project_context`; dead client stubs and `context.json` keys replaced; `nav.ts` WORKSPACE entry approved as a third one-entry vendor/ui exception.

Still open (non-blocking):
- Spec wording to fix when the spec is approved: AC-26 ("between the Skills and Evals tabs" → "after the Skills tab") and the Assumptions line about default branch (now a decision).
- `wrapUntrusted` case-insensitive hardening for all sections stays a separate change (`reviewer-core/INSIGHTS.md:12`).

### 8. Execution manifest

#### T1: Project-context contracts and trace field, server copy   (wave 1, owner: implementer-backend)
- owned globs: `server/src/vendor/shared/contracts/project-context.ts`, `server/src/vendor/shared/contracts/trace.ts`, `server/src/vendor/shared/index.ts`, `server/test/contracts-project-context.test.ts`
- covers: AC-63 (contract half)
- skills_applied: zod, typescript-expert, onion-architecture
- acceptance checks: file content exactly as plan §2.1 (copy it verbatim; T2 writes the same text in the client copy). `RunTrace` gains `project_context: ProjectContextTrace.nullish()` after `specs_read`. Tests: a trace literal without `project_context` parses; one with it parses; an unknown skip reason fails; `ProjectDocContent` discriminates on `status`; `SetContextAttachmentsBody` rejects >100 paths and >512-char paths. `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`
- test files: `server/test/contracts-project-context.test.ts`
- insights refs: `server/INSIGHTS.md:11-12` (no `.max()` on response fields, no `.default()`), `server/INSIGHTS.md:42` (keep copies identical)
- depends on: none
- context: `trace.ts:75-91` (`RunTrace`), `server/src/vendor/shared/index.ts:17-27` (add one `export *` line). No row types, no other files.

#### T2: Project-context contracts and trace field, client copy   (wave 1, owner: implementer-ui)
- owned globs: `client/src/vendor/shared/contracts/project-context.ts`, `client/src/vendor/shared/contracts/trace.ts`, `client/src/vendor/shared/index.ts`
- covers: none directly (contract for T8–T12)
- skills_applied: zod, frontend-architecture
- acceptance checks: `project-context.ts` byte-identical to plan §2.1. In `trace.ts` only add the import and the `project_context` line after `specs_read` (`:88`); leave the rest (comments differ from the server copy). One `export *` line in `index.ts`. `cd client && ./node_modules/.bin/tsc --noEmit` (ignore stale `.next/types` errors, `client/INSIGHTS.md:82`); `git diff --stat -- pnpm-lock.yaml` empty
- test files: none (contract parse is tested in T1)
- insights refs: `client/INSIGHTS.md:5-11` (lockfile), `client/INSIGHTS.md:91` (trace.ts copies)
- depends on: none
- context: the main session diffs both `project-context.ts` copies after Wave 1.

#### T3: reviewer-core renders attached project documents   (wave 1, owner: implementer-backend)
- owned globs: `reviewer-core/src/prompt.ts`, `reviewer-core/src/review/run.ts`, `reviewer-core/src/index.ts`, `reviewer-core/test/prompt-project-context.test.ts`
- covers: AC-48, AC-49, AC-55
- skills_applied: onion-architecture, typescript-expert, security
- acceptance checks:
  - New `PromptProjectDoc { path; content }`, `PromptParts.projectDocs?`, `ReviewInput.projectDocs?` passed through in `promptParts` (`run.ts:132-142`).
  - Exported `renderProjectContextSection(docs)` returns `undefined` for empty input, otherwise `## Project context\n` + per-doc `wrapUntrusted(label, content)` blocks joined by `\n\n`:
    - label = path with characters outside `[A-Za-z0-9._/ -]` replaced by `_`;
    - content has `/<\/\s*untrusted\s*>/gi` replaced by `<\/untrusted>`.
  - `assemblePrompt`: when `projectDocs` is non-empty, push that section at the current `## Project context` position (`prompt.ts:161`). Otherwise keep the legacy `specs` rendering byte-identical (`prompt.ts:139-142,161`).
  - `assembly.specs` = the full section string (heading included) or `null`.
  - Do NOT change `INJECTION_GUARD` (`:24-37`) or `wrapUntrusted` (`:39-43`).
  - Export the new symbols from `src/index.ts`.
  - Tests: order and labels; separate fences; uppercase/spaced closing tag neutralised; malicious label (`a"b>.md`) sanitised; system message ends with the guard; `assemblePrompt(base)` deep-equals `assemblePrompt({...base, projectDocs: []})` (messages and assembly); legacy `specs` user text unchanged; `reviewPullRequest` forwards `projectDocs` (recording LLM stub, see `test/run.test.ts`).
  - `cd reviewer-core && npm run typecheck && npm test`, then `cd ../server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'` (server tests `prompt-structured`/`prompt-callers` must stay green).
- test files: `reviewer-core/test/prompt-project-context.test.ts`; run existing `reviewer-core/test/prompt.test.ts`, `reviewer-core/test/run.test.ts`, `server/test/prompt-structured.test.ts`, `server/test/prompt-callers.test.ts`
- insights refs: `reviewer-core/INSIGHTS.md:4` (section holds heading; byte-identical when absent), `reviewer-core/INSIGHTS.md:8` (`npm ci` in a fresh worktree), `reviewer-core/INSIGHTS.md:12` (closing-tag variants)
- depends on: none
- context: reviewer-core stays pure: no fs, no server imports; truncation and limits are done by the server before calling.

#### T4: Attachment tables and generated migration   (wave 1, owner: implementer-backend)
- owned globs: `server/src/db/schema/project-context.ts`, `server/src/db/schema.ts`, `server/src/db/migrations/**` (generated only)
- covers: data for AC-29…31, AC-41, AC-45
- skills_applied: drizzle-orm-patterns, postgresql-table-design
- acceptance checks: tables exactly as plan §2.3 (`now()` from `./_shared`, FKs to `agents`/`skills` with `onDelete: 'cascade'`, composite PK). `export * from './schema/project-context'` in `schema.ts` and both tables added to the `schema` object (`schema.ts:50-94`). `cd server && pnpm db:generate` creates one new migration plus meta snapshot; review the SQL (two `CREATE TABLE`, FKs, PKs, nothing else); never hand-edit. `pnpm db:migrate` against the dev DB; `pnpm typecheck`
- test files: none (tables are exercised by T6/T7 IT tests)
- insights refs: `server/INSIGHTS.md:62` (auto-named migrations)
- depends on: none
- context: precedent table shape `agent_skills` (`server/src/db/schema/agents.ts:51-64`).

#### T5: Pure core, filesystem helpers and config for project documents   (wave 2, owner: implementer-backend)
- owned globs: `server/src/modules/project-context/{constants,helpers,types}.ts`, `server/src/platform/contained-read.ts`, `server/src/platform/md-walk.ts`, `server/src/platform/config.ts`, `server/.env.example`, `server/test/project-context-helpers.test.ts`, `server/test/project-context-fs.test.ts`, `server/test/config-project-context.test.ts`
- covers: AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7
- skills_applied: onion-architecture, typescript-expert, security, zod
- acceptance checks:
  - `constants.ts`, `types.ts`, `helpers.ts` as plan §2.4 (helpers pure: no fs, no db, no fastify).
  - `readContainedFileResult` and `md-walk.ts` as plan §2.5; existing `readContainedFile` callers unchanged (behaviour and signature).
  - `config.ts`: `PROJECT_CONTEXT_ROOTS` → `AppConfig.projectContextRoots: string[]` (normalisation and startup error per §2.5); `.env.example` gets a commented `PROJECT_CONTEXT_ROOTS=` with a one-line explanation.
  - Tests cover:
    - AC-1…4 classify cases (incl. `docs/specs/a.md` → specs, `docs/plans/x.md` excluded, roots);
    - `checkAttachmentPath` unsafe cases (absolute, `C:\`, backslash, NUL, `"`, `..`, non-md, outside folders/roots);
    - `mergeRunPaths` dedupe first-position;
    - budget;
    - `countUsedBy`;
    - `cutUtf8` on multi-byte text;
    - walk on a `mkdtemp` tree with a symlink to an outside file, `.git/docs/a.md`, `node_modules/x/docs/b.md`, nested folders (posix output, sorted, `maxEntries` truncation);
    - result reader: ok, missing, escape (symlink out), not_file (dir), too_large, `headBytes` partial read.
  - `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`
- test files: `server/test/project-context-helpers.test.ts`, `server/test/project-context-fs.test.ts`, `server/test/config-project-context.test.ts`
- insights refs: `server/INSIGHTS.md:51` (own constants, no cross-module import), `server/INSIGHTS.md:44` (doc path normalisation precedent in `modules/intent/sources.ts`)
- depends on: T1
- context: walker precedent `server/src/modules/repo-intel/pipeline/walk.ts:55-122`; containment precedent `server/src/platform/contained-read.ts:18-37` (`MAX_CHECKOUT_FILE_BYTES` = 2 MB at `:5`); config shape `server/src/platform/config.ts:15-46,80-107`. Limits: 500 listed, 1 MB preview, 8,000 tokens/doc, 24,000 total, 4 bytes/token.

#### T6: Repository, service and routes for project context   (wave 3, owner: implementer-backend)
- owned globs: `server/src/modules/project-context/{repository,service,routes}.ts`, `server/src/modules/index.ts`, `server/README.md`, `server/test/project-context-service.test.ts`, `server/test/project-context.it.test.ts`
- covers: AC-8, AC-13, AC-15 (server), AC-21 (server), AC-22 (server), AC-29, AC-30, AC-31 (persistence), AC-41 (persistence), AC-45, AC-46, AC-50, AC-51, AC-52, AC-53, AC-54, AC-56, AC-57
- skills_applied: fastify-best-practices, onion-architecture, drizzle-orm-patterns, zod, security, typescript-expert
- acceptance checks:
  - Repository methods and service behaviour exactly as plan §2.4 (narrow deps, no `Container`, no LLM; row types stay in the repository).
  - Routes as plan §2.2 with `schema: { params, querystring, body, response: { 200 } }` using T1 contracts.
  - Wiring block builds the service once.
  - Register `projectContext` in `server/src/modules/index.ts:30-45`.
  - `README.md` route list updated.
  - Service unit tests (in-memory store + fake `DocsFs` that counts reads):
    - list limit 500 / total / truncated;
    - used_by;
    - preview ok / too_large / missing / unsafe → `ValidationError`;
    - set attachments: duplicate → 422, unsafe → 422, foreign owner → `NotFoundError`;
    - `resolveForRun`: order (agent, then skills in given order), dedupe, missing, unsafe (read not called), per-doc truncation + marker + `truncated`, total limit (first misfit and all later → `total_limit`), no clone, one read per path.
  - IT (`buildApp` + `app.inject()`, own repo/agent/skill rows, temp clone dir as `repos.clone_path`):
    - all six routes, workspace isolation 404;
    - order persisted after PUT;
    - skill `version` and `skill_versions` unchanged after skill PUT;
    - `no_clone` status for a repo with null `clone_path`.
  - `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts' && pnpm exec vitest run project-context` (Docker).
- test files: `server/test/project-context-service.test.ts`, `server/test/project-context.it.test.ts`
- insights refs: `server/INSIGHTS.md:32` (replace whole set in one transaction; workspace checks), `server/INSIGHTS.md:34` (`isUniqueViolation` wraps `err.cause.code`), `server/INSIGHTS.md:52` (service built once; logger as method arg), `server/INSIGHTS.md:55` (one `repos` row per IT test), `server/INSIGHTS.md:69` (test/ not type-checked, run IT)
- depends on: T4, T5
- context: transaction pattern `server/src/modules/agents/repository.ts:231-242`; skills enabled on link AND globally, in link order: `server/src/modules/skills/repository.ts:247-268`; thin-route + response-schema pattern `server/src/modules/blast/routes.ts`; `getContext` `server/src/modules/_shared/context.ts`, `IdParams` `_shared/schemas.ts`; errors `server/src/platform/errors.ts` (`NotFoundError`, `ValidationError`). `used_by` counts each agent once regardless of `agents.enabled`.

#### T7: Inject attached documents into review runs and the trace   (wave 4, owner: implementer-backend)
- owned globs: `server/src/modules/reviews/run-executor.ts`, `server/src/modules/reviews/service.ts`, `server/src/platform/container.ts`, `server/test/reviews-project-context.it.test.ts`
- covers: AC-47, AC-58 (server data), AC-59 (data), AC-60 (data), AC-61 (data), AC-62 (data)
- skills_applied: onion-architecture, fastify-best-practices, security, typescript-expert, drizzle-orm-patterns
- acceptance checks:
  - Exactly plan §2.7: `ProjectContextReader` port next to `StoredIntentReader` (`run-executor.ts:43-46`), optional 5th constructor arg (`:54-60`).
  - `projectCtx` and `promptAssembled` declared outside `try` (`:178` pattern); resolve after skills (`:213-221`) with `skillIds` from `resolvedForAgent`, best-effort on error.
  - `projectDocs` passed only when non-empty (`:227-253`).
  - Success trace sets `specs_read` + `project_context` (`:287-317`); `traceFromBuffer` (`:493-524`) gets them plus `prompt_assembly.specs = renderProjectContextSection(docs) ?? null` only when `promptAssembled`.
  - Log counts only, never paths' content.
  - Lazy wiring in `reviews/service.ts:36-38`; `Container.projectContext` getter + `ContainerOverrides.projectContext?` (`container.ts:42-56,101-132` patterns).
  - IT with `MockLLMProvider` capturing messages, temp clone dir with `specs/a.md`, `docs/b.md`, a >32 KB doc; agent attachments + a skill attachment (dedupe); a stored `../x.md` row inserted directly (unsafe). Asserts:
    - user message contains one fenced block per included doc in order under `## Project context`;
    - trace `specs_read`, `project_context.included[].tokens`/`truncated`, `skipped` reasons (`missing`, `unsafe_path`, `total_limit` with enough large docs);
    - `prompt_assembly.specs` equals the section text in the user message;
    - a repo with `clone_path` null → all `no_clone`, run succeeds;
    - agent without attachments → no `## Project context`, `specs_read: []`, `prompt_assembly.specs` null;
    - LLM mock throwing → failed run's trace still has `specs_read`;
    - two repos with different file contents → each PR's run reads its own repo (AC-47);
    - LLM call count unchanged versus a run without docs.
  - `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts' && pnpm exec vitest run .it.test`
- test files: `server/test/reviews-project-context.it.test.ts`; re-run `server/test/reviews.it.test.ts`, `server/test/reviews-intent.it.test.ts`
- insights refs: `server/INSIGHTS.md:30` (skills feed prompt from the server; failure-trace variables outside `try`), `server/INSIGHTS.md:43` (optional narrow dep; prompt byte-identical when absent), `server/INSIGHTS.md:61` (lazy container lookup), `server/INSIGHTS.md:60` (LLM override keys), `server/INSIGHTS.md:10` (failed runs keep `costUsd: null`)
- depends on: T3, T6
- context: `run-executor.ts` already takes `Container` (known deviation); don't add new `this.container.x` reads for this feature, use the injected port. Test harness pattern: `server/test/reviews-intent.it.test.ts:1-70` (`startPg`, `buildApp`, own repo/PR rows, `waitForPrRuns`).

#### T8: Client foundation: hooks, domain helpers, shared doc components, i18n, nav, repo switcher   (wave 2, owner: implementer-ui)
- owned globs: `client/src/lib/hooks/project-context.ts`, `client/src/lib/hooks/project-context.test.tsx`, `client/src/lib/hooks/index.ts`, `client/src/lib/hooks/core.ts`, `client/src/lib/project-context.ts`, `client/src/lib/project-context.test.ts`, `client/src/components/project-docs/**`, `client/messages/en/context.json`, `client/src/vendor/ui/nav.ts`, `client/src/components/app-shell/helpers.ts`, `client/src/components/app-shell/helpers.test.ts`, `client/src/components/app-shell/nav-context.test.ts`, `client/src/components/app-shell/hooks/useShellContext.ts`
- covers: AC-9, AC-23, AC-25 (switcher), AC-32 (hook rollback)
- skills_applied: frontend-architecture, react-best-practices, next-best-practices, react-testing-library, security
- acceptance checks:
  - Hooks, query keys, domain helpers, components and nav exactly as plan §2.8 Foundation.
  - Remove the dead `useContextFiles`/`useReindexContext` (`core.ts:122-137`) and imports that become unused.
  - `nav.ts`: only the one WORKSPACE item and one `SHORTCUTS` row (approved exception #3); verify `"FileText"` is in the `IconName` union.
  - `useShellContext.ts:31-37` uses `repoSwitchTarget`.
  - `context.json` replaced with all keys needed by T9/T10/T11, at least:
    - page: title, search placeholder, count + last scan, Refresh, truncated note, loading, not-cloned, empty (folders), error, used-by plural, too-large, missing;
    - shared list strings: attached badge, missing badge, Preview, move up/down labels, type labels;
    - agent tab: "N of M attached", order note (AC-35 verbatim), "≈ {tokens} tokens", injection note (AC-36 verbatim), cannot-list notice;
    - skill tab: "Project context to use", "N attached", inherit note (AC-40 verbatim), "Serializes as".
  - Tests:
    - domain helpers (row order, missing flag, filter, totals, toggle, moves);
    - hooks optimistic update + rollback (`client/INSIGHTS.md:84-85` pattern);
    - `DocPreview` (ok renders Markdown; `<script>alert(1)</script>` and `<img src=x onerror=…>` produce no `script`/`img` elements; `![x](https://evil/x.png)` → `md-image-placeholder`; too_large; missing with Refresh);
    - `DocAttachmentList` (accessible names include the path, ↑/↓ call back, no reorder controls when not reorderable, type shown as text);
    - `nav-context.test.ts` (WORKSPACE `["pulls","context"]`, unique g-keys, `activeKeyFor("/repos/r1/context") === "context"`);
    - `helpers.test.ts` (`repoSwitchTarget`).
  - `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run`; `git diff --stat -- pnpm-lock.yaml` empty.
- test files: `client/src/lib/project-context.test.ts`, `client/src/lib/hooks/project-context.test.tsx`, `client/src/components/project-docs/DocPreview/DocPreview.test.tsx`, `client/src/components/project-docs/DocAttachmentList/DocAttachmentList.test.tsx`, `client/src/components/app-shell/nav-context.test.ts`, `client/src/components/app-shell/helpers.test.ts`; re-run `client/src/components/app-shell/nav-skills.test.ts`
- insights refs: `client/INSIGHTS.md:5-11` (lockfile), `client/INSIGHTS.md:22` (pass every namespace in test messages), `client/INSIGHTS.md:39` (autosave scope + ↑/↓ keyboard path), `client/INSIGHTS.md:41-45` (nav.ts exception shape), `client/INSIGHTS.md:48` (`ErrorState` English Retry, `Chip` is a button), `client/INSIGHTS.md:84-85` (optimistic hook tests)
- depends on: T2
- context: autosave hook template `client/src/lib/hooks/skills.ts:162-189`; reorder UI template `client/src/app/agents/[id]/_components/AgentEditor/_components/SkillsTab/SkillsTab.tsx:82-148`; safe renderer `client/src/vendor/ui/primitives/Markdown.tsx:29-76` (reuse, never edit); active repo `client/src/lib/repo-context.tsx:58-72`; all requests through `client/src/lib/api.ts:67-75`. Endpoints: plan §2.2.

#### T9: Project Context page   (wave 3, owner: implementer-ui)
- owned globs: `client/src/app/repos/[repoId]/context/**`
- covers: AC-10, AC-11, AC-12, AC-14, AC-15, AC-16, AC-17, AC-18, AC-19, AC-20, AC-21, AC-22, AC-24
- skills_applied: frontend-architecture, react-best-practices, next-best-practices, react-testing-library
- acceptance checks:
  - Thin `'use client'` `page.tsx` like `client/src/app/repos/[repoId]/conventions/page.tsx:1-40` (AppShell crumb, `RepoNotFound` when `useRepoNotFound`), rendering `_components/ProjectContextView` with `key={repoId}`.
  - View:
    - search box (case-insensitive path filter);
    - list rows (file name, folder, `DocTypeBadge`);
    - loading skeleton;
    - `no_clone` state; empty state naming `specs`, `docs`, `insights`;
    - error with Retry keeping previous rows (React Query keeps `data`);
    - truncated note;
    - count + last scan time below the list (next-intl formatter);
    - Refresh = `refetch()`.
  - Selection shows name, path, "Used by N agents", `DocPreview` (too_large / missing + Refresh come from T8).
  - No create/edit/upload/move/delete actions.
  - Strings only from the `context` namespace (report missing keys to the main session).
  - `ProjectContextView.test.tsx` covers each listed AC, plus selection cleared on `repoId` change.
  - Client commands + empty lockfile diff.
- test files: `client/src/app/repos/[repoId]/context/_components/ProjectContextView/ProjectContextView.test.tsx`
- insights refs: `client/INSIGHTS.md:22`, `client/INSIGHTS.md:48`, `client/INSIGHTS.md:82` (stale `.next/types` errors for new routes)
- depends on: T8
- context: list response `ProjectDocList` (`status`, `docs`, `total`, `truncated`, `scanned_at`, `folders`); content response `ProjectDocContent`. Folder layout: `_components/<Name>/{<Name>.tsx,index.ts,styles.ts?}`.

#### T10: Agent Context tab   (wave 3, owner: implementer-ui)
- owned globs: `client/src/app/agents/[id]/page.tsx`, `client/src/app/agents/[id]/_components/AgentEditor/{AgentEditor.tsx,constants.ts,AgentEditor.test.tsx}`, `client/src/app/agents/[id]/_components/AgentEditor/_components/ContextTab/**`, `client/messages/en/agents.json`
- covers: AC-26, AC-27, AC-28, AC-29, AC-30, AC-31, AC-32, AC-33, AC-34, AC-35, AC-36, AC-37, AC-38
- skills_applied: frontend-architecture, react-best-practices, react-testing-library
- acceptance checks:
  - Tab wiring:
    - `TABS` gets `{ key: "context", labelKey: "editor.tabs.context", icon: "FileText" }` after skills (`constants.ts:11-14`);
    - `VALID_TABS` gets `"context"` (`page.tsx:15`);
    - `AgentEditor.tsx:24` renders `ContextTab`;
    - `agents.json` gets `editor.tabs.context`.
  - `ContextTab`:
    - repo from `useActiveRepo()`; `useProjectDocs(repoId)`, `useAgentContextDocs`, `useSetAgentContextDocs`;
    - rows via `buildAttachmentRows` and `DocAttachmentList` with reorder;
    - "N of M attached" (M = listed docs);
    - filter that never mutates;
    - Preview via `DocPreviewModal`;
    - order note; ≈ token total (attached and present only, `formatTokenCount`) + injection note;
    - missing rows marked and detachable;
    - no repo / `no_clone` → notice, attachments still listed and detachable;
    - save error → toast (`src/lib/toast.tsx`) and rows back to the last saved state.
  - RTL tests per AC (fetch mocked; messages `{ agents, context }`).
  - Client commands + empty lockfile diff.
- test files: `client/src/app/agents/[id]/_components/AgentEditor/_components/ContextTab/ContextTab.test.tsx`, `client/src/app/agents/[id]/_components/AgentEditor/AgentEditor.test.tsx`
- insights refs: `client/INSIGHTS.md:15-20` (token display), `client/INSIGHTS.md:22`, `client/INSIGHTS.md:39`, `client/INSIGHTS.md:89` (toast)
- depends on: T8
- context: the Skills tab is the closest sibling (`.../_components/SkillsTab/SkillsTab.tsx`); keep the same folder split. Attachment paths are global (not per repo); "missing" is relative to the selected repo's list.

#### T11: Skill Context tab   (wave 3, owner: implementer-ui)
- owned globs: `client/src/app/skills/constants.ts`, `client/src/app/skills/helpers.test.ts`, `client/src/app/skills/_components/SkillDetail/SkillDetail.tsx`, `client/src/app/skills/_components/SkillDetail/_components/ContextTab/**`, `client/messages/en/skills.json`
- covers: AC-39, AC-40, AC-41, AC-42, AC-43, AC-44
- skills_applied: frontend-architecture, react-best-practices, react-testing-library
- acceptance checks:
  - Tab wiring:
    - `SKILL_TABS = ["config","context","preview","stats","versions"]` (`constants.ts:4`);
    - `TAB_ICONS.context` and a render branch in `SkillDetail.tsx:16,64-67`;
    - `skills.json` gets `detail.tabs.context`;
    - `helpers.test.ts` gets `parseTab("context") === "context"`.
  - `ContextTab`:
    - "Project context to use" section with `DocAttachmentList` without reorder, "N attached", inherit note;
    - tick/untick autosave via `useSetSkillContextDocs`, rollback + toast on error;
    - missing rows marked and detachable;
    - "Serializes as" box: `## Project context` then the attached paths in order (plain text).
  - The skill version badge does not change after saving (server guarantees it; the test asserts no version mutation call).
  - RTL tests per AC (messages `{ skills, context }`).
  - Client commands + empty lockfile diff.
- test files: `client/src/app/skills/_components/SkillDetail/_components/ContextTab/ContextTab.test.tsx`, `client/src/app/skills/helpers.test.ts`
- insights refs: `client/INSIGHTS.md:22`, `client/INSIGHTS.md:38` (skills section structure), `client/INSIGHTS.md:89`
- depends on: T8
- context: `SkillDetail.tsx:18-71`; e2e flow 08 clicks the first skill card and asserts counts (`server/INSIGHTS.md:36`). Don't change the list column.

#### T12: Trace drawer: Specs read with tokens, skipped list, Project context slot   (wave 3, owner: implementer-ui)
- owned globs: `client/src/app/repos/[repoId]/pulls/[number]/_components/RunTraceDrawer/**`, `client/messages/en/runs.json`
- covers: AC-58, AC-59, AC-60, AC-61, AC-62, AC-63
- skills_applied: frontend-architecture, react-best-practices, react-testing-library
- acceptance checks:
  - In `TraceBody.tsx:38-50`:
    - "Specs read" lists paths in `specs_read` order, each with `≈ {tokens}` from `trace.project_context?.included` (matched by path), plus "per-document limit applied" when `truncated`;
    - a "Skipped" sub-list with path + reason text for `missing` / `unsafe_path` / `total_limit` / `no_clone`;
    - "none" when `specs_read` is empty and nothing was skipped.
  - `runs.json`: `trace.prompt.specs` → "Project context — attached specs (untrusted)", plus new keys for skipped/reasons/truncated/tokens.
  - The slot still renders only when `prompt_assembly.specs != null` (`TraceBody.tsx:83-85`).
  - Tests: trace with included + skipped + truncated; old fixture without `project_context` (`RunTraceDrawer.test.tsx:15`) renders "none" without errors; slot label.
  - Client commands + empty lockfile diff.
- test files: `client/src/app/repos/[repoId]/pulls/[number]/_components/RunTraceDrawer/RunTraceDrawer.test.tsx` (extend) or a new `.../_components/TraceBody/TraceBody.test.tsx`
- insights refs: `client/INSIGHTS.md:15-20` (`formatTokenCount`), `client/INSIGHTS.md:22` (messages `{ runs }`)
- depends on: T2
- context: `RunTrace.project_context` is optional/nullish (plan §2.1). `VerdictBanner`/`PRRow` tests also import `runs.json`; don't rename keys other than `trace.prompt.specs`.

#### T13: e2e flow for Project Context (not-cloned states)   (wave 5, owner: test-writer)
- owned globs: `e2e/specs/13-project-context.flow.json`, `e2e/README.md`, `e2e/docs/specs/README.md`
- covers: AC-9, AC-18 (browser-level second test; primary coverage is in T8/T9)
- skills_applied: e2e conventions (`e2e/AGENTS.md`), read `e2e/README.md` and `e2e/INSIGHTS.md` first
- acceptance checks: flow:
  1. `open {BASE}/` → networkidle;
  2. `find role link click --name "Project Context"` → `wait --url /context` → networkidle;
  3. `wait --text` the not-cloned message from `context.json` (seeded `acme/payments-api` has `clonePath: null`, `server/src/db/seed.ts:112`).
  Optionally Agents → first agent → Context tab → wait for the cannot-list notice (only if above the fold). No uppercase `SectionLabel` assertions, no LLM. Coverage row in `e2e/README.md`; index line in `e2e/docs/specs/README.md` → `../../../server/specs/2026-12-06-project-context.md`. `cd e2e && npm run typecheck`; `../scripts/e2e.sh` passes all 13 flows (03, 08, 09 included). Afterwards `git status`; revert `client/pnpm-lock.yaml` if the script rewrote it (`client/INSIGHTS.md:7`).
- test files: `e2e/specs/13-project-context.flow.json`
- insights refs: `client/INSIGHTS.md:57` (no uppercase label assertions), `server/INSIGHTS.md:36` (flow 08 card order)
- depends on: T7, T9, T10, T11, T12
- context: pattern `e2e/specs/09-conventions.flow.json:5-9` (sidebar click then `wait --url`).

| wave | tasks | status | check after the wave |
|---|---|---|---|
| 0 (main session) | approve spec (Status → approved; copy §7 decisions into its Open questions; fix AC-26 wording) | pending | spec shows `approved`; index lines in `server/`, `client/`, `reviewer-core/specs/README.md` say `approved` |
| 1 | T1, T2, T3, T4 | pending | `diff server/src/vendor/shared/contracts/project-context.ts client/src/vendor/shared/contracts/project-context.ts` empty; `cd reviewer-core && npm run typecheck && npm test`; `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`; `cd client && ./node_modules/.bin/tsc --noEmit` |
| 2 | T5, T8 | pending | server typecheck + unit; client tsc + vitest; client lockfile diff empty |
| 3 | T6, T9, T10, T11, T12 | pending | server typecheck + unit + `pnpm exec vitest run project-context`; client tsc + vitest; add any missing `context.json` keys reported by T9–T11 |
| 4 | T7 | pending | server typecheck + unit + full IT lane (`pnpm exec vitest run .it.test`) |
| 5 | T13, then wrap-up | pending | `./scripts/e2e.sh` (13 flows) |

Wrap-up (main session, after Wave 5):
1. Re-diff the two `project-context.ts` copies and check that both `trace.ts` copies have the same `RunTrace` fields.
2. Lockfile diffs empty.
3. Full lanes: server, client, reviewer-core, e2e.
4. `plan-verifier`, then `architecture-reviewer`; then `/pr-self-review`.
5. `/engineering-insights` for server, client and reviewer-core. Include the `nav.ts` exception #3 note in `client/INSIGHTS.md`.
6. Spec `Status: implemented` and the README index statuses.
7. Push to `origin`, then `gh pr create --repo MaxDMT16/dev-digest`.

Next step for the executing session: Wave 0 (approve the spec), then Wave 1 (T1, T2, T3, T4)
