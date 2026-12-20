<skill name="deprecation-policy" type="security" version="1">
Description: Use when retiring outdated docs, specs, code, or API fields — mark them obsolete in place with date, reason, and replacement instead of silently deleting. Not for typo fixes or explicitly requested permanent deletions.

# Mark Obsolete, Don't Silently Remove

## Overview

When content stops being valid, **mark it obsolete in place** instead of deleting or overwriting it. A reader must always be able to tell what was retired, when, why, and what replaces it. Silent removal destroys context, breaks links, and leaves readers following guidance that has quietly changed.

This applies to docs, specs, ADRs, README sections, code, config, tests, and API fields.

## When to use

- A change makes part of a document, spec, API, or config wrong or superseded.
- You are about to delete or rewrite a section "because it's outdated".
- The user says: deprecate, supersede, replace the old approach, clean up old docs.

## When NOT to use

- Typo or formatting fixes.
- Pure additions.
- The user explicitly asked for permanent deletion.
- The content was never valid and has no history value (broken duplicate, accidental paste).

## Rules

1. **Mark, don't erase.** Keep outdated content and label it. Deletion is a separate, explicit step.
2. **Every marker has four fields:**
   - Status: Obsolete / Deprecated / Superseded
   - Date: `YYYY-MM-DD`
   - Reason: one line
   - Replacement: link or pointer, or "none"
3. **Demote visibly.** Old content stays readable but must not look current: strikethrough or an admonition for prose, `@deprecated` for code, `deprecated: true` for schemas.
4. **Link both ways.** The obsolete part points to the replacement. The replacement says "Supersedes: …".
5. **Use the format's native convention.** Don't invent a tag if one exists (JSDoc `@deprecated`, OpenAPI `deprecated: true`, ADR status, changelog "Deprecated" entry).
6. **Mark the smallest unit that is wrong.** One sentence, not the whole file, if only one sentence is invalid.
7. **Check references first.** Search for usages and links to the old part. Update them or flag them.
8. **Delete only when:**
   - the user asks, or
   - the content is trivially wrong with no history value, or
   - a stated retirement window has passed and nothing references it.

   Say what was removed in the summary or commit message.

## Procedure

1. Locate the exact outdated unit (sentence, section, function, field).
2. Search for references (`grep` for the name, anchor, or path).
3. Pick the native marker for the file type.
4. Write the marker with all four fields.
5. Add or confirm the replacement and link it back.
6. Update or flag the references found in step 2.
7. Report: what was marked, what replaces it, what (if anything) was deleted and why.

## Marker templates

**Markdown prose**
```md
> **Obsolete (YYYY-MM-DD):** ~~old text~~ <reason>. See [replacement](#anchor).
```

**Code (TS/JS)**
```ts
/** @deprecated since YYYY-MM-DD: <reason>. Use {@link newFn}. Remove after <version/date>. */
```

**OpenAPI / JSON schema**
```yaml
oldField:
  deprecated: true
  description: "DEPRECATED YYYY-MM-DD: <reason>. Use `newField`."
```

**ADR**
```md
Status: Superseded by ADR-014 (YYYY-MM-DD)
```
New ADR: `Supersedes: ADR-009`

**Config / env example**
```sh
# DEPRECATED YYYY-MM-DD: <reason>. Use NEW_VAR instead.
OLD_VAR=
```

## Good examples

**1. Doc step retired, with context kept**
```md
> **Obsolete (2026-11-29):** ~~Run `./scripts/seed.sh` before `dev.sh`.~~
> `dev.sh` now seeds automatically. See [Local setup](#local-setup).
```
Why it works: all four fields are present, the old step is still readable, and the replacement is linked.

**2. Code deprecation**
```ts
/** @deprecated since 2026-11-29: returns unverified rules. Use {@link extractConventions}. Remove after v2.0. */
export function extractRules(diff: string) { … }
```
Why it works: editors and linters surface it, and the removal condition is stated.

**3. ADR supersession**
```md
# ADR-009: Store conventions in JSON files
Status: Superseded by ADR-014 (2026-11-29)
```
```md
# ADR-014: Store conventions in Postgres
Supersedes: ADR-009
```
Why it works: the history is preserved and the link runs both ways.

**4. Partial retirement**
Only the invalid sentence is struck through and annotated. The rest of the section is untouched.
Why it works: the marker is scoped to what is actually wrong.

**5. API field**
```yaml
reviewerId:
  deprecated: true
  description: "DEPRECATED 2026-11-29: use `agentId`. Removed in v2."
```
Why it works: the field stays during the migration window and clients are told where to go.

## Bad examples

**1. Silent rewrite**
Delete the old paragraph and write a new one with no trace.
Why it fails: readers of the old guidance can't tell it changed or why.

**2. Vague marker**
```md
(outdated)
```
Why it fails: no date, reason, or replacement.

**3. Contradictory content, both looking current**
```md
Run `seed.sh` first.
... (later) ...
`dev.sh` seeds automatically.
```
Why it fails: two conflicting instructions, no signal which one is valid.

**4. Marked but orphaned**
`> Obsolete: this approach is old.` with no link to the replacement.
Why it fails: the reader knows it's dead but not what to do instead.

**5. Commented-out code as "deprecation"**
```ts
// function extractRules() { … }
```
Why it fails: no reason, date, or replacement, and it becomes permanent dead weight.

**6. Hard removal of a public field**
Delete `reviewerId` from the response in one release.
Why it fails: it breaks consumers with no migration window.

**7. Custom tag when a standard exists**
```ts
// [OLD!!] don't use
```
Why it fails: tooling can't see it. Use `@deprecated`.

**8. Over-marking**
Mark an entire file obsolete when one section is.
Why it fails: valid content gets distrusted and the real change is buried.

## Common rationalizations

| Thought | Reality |
|---|---|
| "Git history has it" | Readers of the current file don't read history. |
| "It's a small doc, just delete it" | Small docs get linked too. Check references. |
| "Nobody reads that section" | Then the marker costs nothing. Someone will hit it eventually. |
| "I'll clean it up later" | Later never comes. Mark it now, delete on a stated schedule. |
</skill>
