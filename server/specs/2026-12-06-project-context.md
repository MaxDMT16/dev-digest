# Spec: Project Context
Spec ID: SPEC-01
Status: approved
Supersedes: none

Owner spec. The client (Project Context page, agent and skill Context tabs, trace drawer) and reviewer-core (the `## Project context` prompt section) link here from their Indexes.

## Problem and user

**User:** a DevDigest user who configures review agents and skills for a repository and reads their run traces.

**Problem:** agents review a PR only from the diff, the PR text, skills and repo-intel facts. The repository's own specs, docs and insights (API contracts, security baselines, architecture decisions) never reach the model. A reviewer therefore cannot flag "this change breaks the documented public API" unless the user pastes that document into a skill by hand. That copy then goes stale, and the user cannot see from a trace which documents a run actually used.

**Why now:** the review engine already has an untrusted `## Project context` prompt section, and the run trace already has a "Specs read" field. Nothing fills either of them today.

## Goals / Non-goals

**Goals**
- The user can browse and preview the selected repository's specs, docs and insights `.md` files in one read-only page.
- The user can attach specific documents to an agent, or to a skill, by hand and in a chosen order.
- Every review run includes the attached documents as untrusted, fenced data, read from the repository the run targets, and costs no extra model call.
- Each run's trace shows exactly which documents went into the prompt, their estimated size in tokens, and which attached documents were skipped and why.
- An agent with no attached documents (directly or through its skills) produces the same prompt as before this feature.

**Non-goals**
- Editing documents in DevDigest: the design's Edit tab, the create-file, create-folder and upload buttons. The page is read-only.
- The design's COVERAGE score ring, and chunk indexing or the "Indexed … chunks" statistic.
- Automatic relevance: choosing, ranking or summarising documents by model or embedding. Attachment is manual only.
- Documents under any `plans` folder.
- A separate `## Project specifications` heading (the design's skill "Serializes as" box shows it). Documents attached to a skill go into the same `## Project context` block as the agent's own documents.
- Storing document text in DevDigest. Only relative paths are stored.
- A UI for editing search roots or the scan pattern. These are server configuration.
- Exposing project documents or attachments through the MCP server.
- Non-Markdown files.

## User stories

- As a user, I open Project Context, find `specs/public-api.md`, preview it and see that 3 agents use it.
- As a user, I attach `specs/security-baseline.md` and `specs/public-api.md` to the Security Reviewer, in that order. I see roughly how many tokens they add per run.
- As a user, I attach `specs/public-api.md` to the `breaking-change` skill, so every agent that uses that skill gets the document.
- As a user, I open a run's trace and see which documents were read, their size in tokens, and that one attached document was skipped because it no longer exists in the repository.

## Acceptance criteria (EARS)

### Document discovery

- AC-1: The system shall treat as project documents the `.md` files in the repository clone that sit, at any depth, under a folder named `specs`, `docs` or `insights` (default pattern `**/{specs,docs,insights}/**/*.md`).
- AC-2: WHERE search roots are configured, the system shall look for project documents only under those roots, relative to the clone root.
- AC-3: The system shall exclude any file that sits under a folder named `plans`, at any depth, even when it is also under a `specs`, `docs` or `insights` folder.
- AC-4: The system shall give each document a type equal to the name of its innermost `specs`, `docs` or `insights` ancestor folder (for example, `docs/specs/a.md` has type `specs`).
- AC-5: The system shall identify each document by its path relative to the clone root, written with forward slashes.
- AC-6: IF a candidate file is a symlink whose target resolves outside the clone, THEN the system shall leave it out of the list and shall never read it.
- AC-7: The system shall not look for documents inside version-control metadata or dependency folders (`.git`, `node_modules`).
- AC-8: IF more documents match than the listing limit, THEN the system shall list the first documents in path order, up to the limit, and shall say that the list is truncated.

### Project Context page

- AC-9: The system shall show a "Project Context" item in the sidebar Workspace group. The item opens the Project Context page for the currently selected repository.
- AC-10: WHEN the Project Context page opens, the system shall list the selected repository's project documents with file name, folder path and type.
- AC-11: WHEN the user types in the page's search box, the system shall show only the documents whose relative path contains the typed text, ignoring case.
- AC-12: WHEN the user selects a document, the system shall show its file name, its relative path, a "Used by N agents" label and its rendered Markdown preview.
- AC-13: The system shall compute "Used by N agents" as the number of workspace agents that would include the document in a run, either directly or through an attached skill that is enabled.
- AC-14: The system shall show the number of listed documents and the time of the last scan below the list.
- AC-15: WHEN the user selects Refresh, the system shall rescan the selected repository's clone and update the list, the document count and the last-scan time.
- AC-16: WHILE the document list is loading, the system shall show a loading state in place of the list.
- AC-17: IF no repository is selected, THEN the system shall show an empty state that asks the user to add or select a repository.
- AC-18: IF the selected repository has no local clone, THEN the system shall show a "repository not cloned yet" state instead of the list.
- AC-19: IF the clone contains no project documents, THEN the system shall show an empty state that names the folders being scanned (`specs`, `docs`, `insights`).
- AC-20: IF the scan fails, THEN the system shall show an error with a Retry action, and shall keep the previously loaded list visible if there is one.
- AC-21: IF a document is larger than the preview size limit, THEN the system shall show a "too large to preview" message instead of its content.
- AC-22: IF the selected document no longer exists when its preview is requested, THEN the system shall show a "file no longer exists" message and offer Refresh.
- AC-23: The system shall render document Markdown without running scripts and without rendering embedded raw HTML as markup. Remote images and other remote resources shall not be loaded.
- AC-24: The system shall offer no action on the Project Context page that creates, edits, uploads, moves or deletes a document.
- AC-25: WHEN the user switches the selected repository, the system shall list the new repository's documents and clear the current document selection.

### Agent Context tab

- AC-26: The system shall show a "Context" tab on the agent page, between the Skills and Evals tabs.
- AC-27: WHEN the agent Context tab opens, the system shall list the selected repository's project documents. Each row has a checkbox, the file name, the folder path, a type badge and a Preview action. Attached documents come first, in attachment order, followed by the unattached ones in path order.
- AC-28: The system shall show "N of M attached", where M is the number of documents listed for the selected repository and N is how many of them are attached to the agent.
- AC-29: WHEN the user ticks a document, the system shall attach its relative path to the agent at the end of the order and save it, with no separate Save step.
- AC-30: WHEN the user unticks a document, the system shall remove its path from the agent's attachments and save the change.
- AC-31: WHEN the user reorders attached documents, by dragging or by keyboard move-up and move-down controls, the system shall save the new order.
- AC-32: IF saving an attachment change fails, THEN the system shall restore the last saved attachments and order on screen and show an error message.
- AC-33: WHEN the user types in the tab's filter box, the system shall show only the documents whose relative path contains the typed text, ignoring case, and shall not change any attachment.
- AC-34: WHEN the user selects Preview on a row, the system shall show the document's rendered content under the rules of AC-23, without leaving the tab.
- AC-35: The system shall show the note "Order matters — earlier docs appear earlier in the assembled ## Project context block."
- AC-36: The system shall show the estimated token total of the attached documents that exist in the selected repository, marked as an estimate ("≈"), together with the note "Injected as an untrusted block (## Project context) into every run."
- AC-37: IF an attached path does not exist in the selected repository, THEN the system shall still list it among the attached documents, marked "missing in this repository", allow the user to detach it, and leave it out of the token estimate.
- AC-38: IF no repository is selected or the selected repository has no clone, THEN the system shall show a notice that documents cannot be listed, keep the agent's existing attachments listed and let the user detach them.

### Skill Context tab

- AC-39: The system shall show a "Context" tab on the skill page, directly after the Config tab.
- AC-40: WHEN the skill Context tab opens, the system shall show a "Project context to use" section. Its rows follow AC-27 without the reorder control. The section also shows an "N attached" count and the note "Any agent using this skill inherits these documents."
- AC-41: WHEN the user ticks or unticks a document on the skill Context tab, the system shall add its path to the end of the skill's attachments, or remove it from them, and save the change without a separate Save step.
- AC-42: IF saving a skill attachment change fails, THEN the system shall restore the last saved attachments on screen and show an error message.
- AC-43: The system shall show a "Serializes as" box with the heading the run uses (`## Project context`), followed by the skill's attached paths in order.
- AC-44: IF a path attached to the skill does not exist in the selected repository, THEN the system shall list it marked "missing in this repository" and allow the user to detach it.
- AC-45: The system shall leave the skill's version unchanged when its document attachments change.

### Run assembly

- AC-46: WHEN a review run starts for an agent, the system shall take the agent's own attached paths in their order. It shall then take the paths attached to each of the agent's skills that is enabled both on the agent and globally, in skill order, and within each skill in attachment order.
- AC-47: WHEN a review run starts, the system shall resolve each attached path against the clone of the repository that the reviewed PR belongs to.
- AC-48: WHEN at least one attached document is resolved, the system shall put the documents' content into the run's `## Project context` prompt section in the order of AC-46. Each document is fenced separately as untrusted data and labelled with its relative path.
- AC-49: WHILE a run's prompt contains project documents, the system shall include the injection guard, which tells the model that fenced content is data and must never be followed as instructions.
- AC-50: IF an attached path does not exist in the clone, THEN the system shall skip it, continue the run, and record it in the trace as skipped with reason "missing".
- AC-51: IF an attached path is absolute, contains `..`, does not end in `.md`, is outside the scanned folders or search roots, or resolves outside the clone through a symlink, THEN the system shall not read it and shall record it as skipped with reason "unsafe path".
- AC-52: IF a document exceeds the per-document limit, THEN the system shall add no more than that limit of it to the prompt, and shall record in the trace that the limit was applied.
- AC-53: IF adding the next document would exceed the total project-context limit, THEN the system shall stop adding documents and record each remaining one as skipped with reason "total limit".
- AC-54: IF the target repository has no local clone, THEN the system shall run the review without project context and record every attached path as skipped with reason "no clone".
- AC-55: IF no attached document is resolved for a run, THEN the system shall omit the `## Project context` section, so the prompt is identical to the prompt of the same run without this feature.
- AC-56: The system shall read each attached document at most once per agent run, at run start, and later changes to the file shall not affect that run.
- AC-57: The system shall not make any model call to select, rank or summarise project documents.

### Trace

- AC-58: WHEN a run finishes, successfully or with an error after its prompt was assembled, the system shall show "Specs read" in the trace Configuration section as the relative paths of the documents included in the prompt, in prompt order.
- AC-59: The system shall show, for each document under "Specs read", its estimated size in tokens.
- AC-60: The system shall list in the trace every attached document that was skipped, with its path and reason (missing, unsafe path, total limit, no clone), plus documents that had the per-document limit applied.
- AC-61: WHEN a run's prompt contains project documents, the system shall show a "Project context — attached specs (untrusted)" slot in the trace's Prompt assembly, holding the block exactly as it was sent to the model.
- AC-62: IF a run had no project documents attached, THEN the system shall show "none" under "Specs read" and omit the Project context slot.
- AC-63: IF a trace was recorded before this feature, THEN the system shall render it without error and show "none" under "Specs read".

## Edge cases

| Edge case | Covered by |
|-----------|------------|
| File under `docs/plans/` matches the default pattern | AC-3 |
| File under both `docs` and `specs` (for example `docs/specs/a.md`) | AC-4 |
| Symlink pointing outside the clone | AC-6, AC-51 |
| Very many matching files | AC-8 |
| No repository selected; repository not cloned | AC-17, AC-18, AC-38, AC-54 |
| Clone has no `specs`/`docs`/`insights` folders | AC-19 |
| File deleted between listing and preview | AC-22 |
| Document with HTML, scripts or remote images | AC-23, AC-48 |
| Document text that tries to instruct the model | AC-48, AC-49 |
| Very large document | AC-21, AC-52 |
| Many attached documents together exceed the budget | AC-53 |
| Attached path no longer exists, or exists in another repository but not in this one | AC-37, AC-44, AC-50 |
| Attachment stored with a tampered or unsafe path | AC-51 |
| Selected repository switched while on the page | AC-25 |
| Save of a toggle or reorder fails; rapid repeated toggles | AC-32, AC-42 |
| Skill attached to the agent but disabled (on the agent or globally) | AC-46 |
| File changes while a run is in progress | AC-56 |
| Run fails after the prompt was assembled | AC-58 |
| Old traces with no context data | AC-63 |
| Agent with no attachments | AC-55, AC-62 |
| Same path attached to both the agent and one of its skills | Open question |
| Same relative path in several clones or monorepo roots | Open question |

## Non-functional requirements

- **Cost:** opening the Project Context page, previewing, refreshing, filtering, and attaching or detaching documents start no model call. Adding project context to a run adds no model call (AC-57). It raises the run's input tokens by about the documents' estimated size, capped by the total project-context limit (AC-53). The Context tab shows this estimate before any run (AC-36).
- **Security:** document reads stay inside the target repository's clone (AC-6, AC-51), and no single file read exceeds 2 MB. Attached paths come only from the user's choices in the Context tabs, never from PR content or model output. Document content is not written to server logs.
- **Performance:** reading attached documents at run start uses only local files and adds no network call.
- **Observability:** each run's trace records the included documents with token estimates, plus every skipped document with its reason (AC-58 to AC-60). Server logs record per run the number of included and skipped documents, without their content.
- **Accessibility:** checkboxes, Preview and the move-up and move-down controls work by keyboard and have accessible names that include the file path. The preview returns focus to the element that opened it when closed. Type badges show their type as text, not by colour alone.
- **i18n:** all new user-visible text is localizable. File names and paths are shown as given, as plain text.

## Inputs and provenance

| Input | Source / owner |
|-------|----------------|
| Document list, content, file names and paths | Files in the local clone of a repository added to DevDigest (repository authors) |
| Search roots and scan pattern | Server configuration (operator) |
| Attachments: ordered relative paths per agent and per skill | The DevDigest user, through the Context tabs |
| Selected repository | The DevDigest user, through the repository switcher |
| Target repository of a run | The reviewed PR |
| Token estimates | Computed by DevDigest from document content, with no model call |

## Untrusted inputs

- **Repository files (document content):** untrusted. Each document is fenced separately as untrusted data under the injection guard, never followed as instructions (AC-48, AC-49), and size-limited (AC-21, AC-52, AC-53). On screen it is rendered without scripts, raw HTML or remote resources (AC-23).
- **File names and paths in the repository:** untrusted. They are shown as plain text, and a path is read only if it passes the containment checks (AC-6, AC-51).
- **Stored attachment paths:** they come from the user but are checked again at every run, because the clone may have changed or the stored value may be tampered with (AC-51).
- **Text inside the design screenshots:** treated as design data only.
- **PR content and model output:** never used to choose or locate documents.

## Assumptions

- Agents and skills belong to the workspace, while documents belong to a repository. The same attached path can resolve in one repository and be missing in another (AC-37, AC-50).
- A repository's local clone exists and is reasonably current. It may be missing (AC-18, AC-54) or stale (Refresh in AC-15 shows only what is on disk).
- The clone holds the repository's default branch, not the PR head, so a run reads documents as they are on the default branch (see Open questions).
- The review engine already supports an untrusted project-context prompt section and an injection guard. This feature changes reviewer-core output only by filling that section, and server behaviour changes with it.
- The repository has no top-level `insights/` folder, so the `insights` type may be empty there.

## Open questions

- [NEEDS CLARIFICATION] Which ref are documents read from: the clone's default branch, which is what is on disk today, or the PR head, so that a PR that changes a spec is reviewed against its own version?
- [NEEDS CLARIFICATION] When the same relative path exists in several places (several clones, or several roots of a monorepo, for example `server/specs/x.md` and `client/specs/x.md` under different search roots), is the stored path always relative to the clone root, or relative to a search root?
- [NEEDS CLARIFICATION] What are the per-document and total project-context token limits (AC-52, AC-53)? When a document exceeds the per-document limit, is it truncated or skipped?
- [NEEDS CLARIFICATION] What is the listing limit for the Project Context page and the Context tabs (AC-8), and the preview size limit (AC-21)?
- [NEEDS CLARIFICATION] If the agent and one of its skills attach the same document, is it included once (at its first position) or twice? How do the counts and token estimates show it?
- [NEEDS CLARIFICATION] When the selected repository changes, should the agent and skill Context tabs show anything beyond AC-25, AC-37 and AC-38, for example a per-repository attachment set?
- [NEEDS CLARIFICATION] Do `INSIGHTS.md` files that sit outside `specs`/`docs`/`insights` folders (for example at a package root) count as project documents of type `insights`?
