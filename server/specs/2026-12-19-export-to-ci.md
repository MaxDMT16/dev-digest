# Spec: Export to CI (GitHub Actions)
Spec ID: SPEC-04
Status: approved
Supersedes: none

Owner spec. The client (agent CI tab, Export to CI wizard, CI Runs page, sidebar entry) and reviewer-core (review engine reused by the exported runner) link here from their Index. Priorities: **P1** = core user flow, **P2** = required quality and safety, **P3** = design extras.

In this spec **"the system"** covers the studio (API and UI) and the **runner**: the self-contained, bundled DevDigest review program that the export commits into the user's repository and that GitHub Actions executes. The bundle is built locally from the DevDigest runner package and is not committed to the DevDigest repository itself. Criteria about the runner say "in the CI job".

**Cross-package impact (for the plan, not requirements):** the runner reuses the review engine, so any change made to the engine for this feature also affects the server review flow; the engine stays free of database, GitHub and file-system access. The studio and the runner share one diff parser. The server and client copies of the shared contracts already differ (the client copy lacks the manifest shape and the "post results as" option); the MCP server mirrors some contracts and is not changed by this spec. The repository already contains unused storage and contract shapes for CI installations and CI runs; this feature extends or replaces them as the plan decides.

## Problem and user

**User:** a DevDigest user (single local user) who has tuned a reviewer agent in the studio (prompt, model, skills, Fail CI on) and wants it to review every pull request of a team repository automatically, without the studio being involved in each run.

**Problem:** today an agent only runs when the user imports a PR into the local studio and starts a review. There is no way to run the same configuration in the repository's CI, block merges on its findings, or see CI results back in the studio. The studio API is local and unauthenticated, so GitHub cannot call it.

**Why now:** agents are versioned, the Fail CI on gate already exists and is computed deterministically from finding severities, the review engine was built to be shared with a CI runner, and the GitHub adapter can already commit files and open pull requests.

## Goals / Non-goals

**Goals**
- From an agent's CI tab the user exports the agent to one GitHub repository in a 4-step wizard (Target, Preview, Configure, Install) and gets either a pull request "Add DevDigest CI review" or a zip with the same files.
- Every generated file is shown before install, scanned for credentials, and the install is blocked while a credential-like value remains.
- The generated workflow runs the committed runner on `pull_request` events with only `contents: read` and `pull-requests: write`, posts the review as chosen, and fails the check according to Fail CI on.
- The studio pulls CI results back from GitHub (no inbound endpoint), validates them, records each as an agent run with source `ci`, and shows them on the CI Runs page and the agent's CI tab.
- Exporting, polling and ingesting never start a model call in the studio.

**Non-goals**
- CircleCI, Jenkins and Generic CLI generators (their cards are visible but disabled, see AC-4); a `devdigest review --pr` CLI.
- Publishing a marketplace action; the `devdigest/review-action@v1` reference shown in the mockup is a placeholder and is never generated.
- `pull_request_target`, a GitHub App, OIDC, or any push channel from GitHub to the studio (webhook or upload endpoint).
- Protection against people who already have write access to the target repository (they can change the workflow, manifest or runner on a branch).
- The sidebar items Memory, Multi-Agent Review and Agent Performance shown in the mockup.
- The multi-run review service and the PR feed.
- Any model call or spend by the studio for this feature.
- Filters on the CI Runs page.
- An "ignore" override for secret-scan findings.
- Redacting credential-like values in result artifacts; such artifacts are rejected (AC-109, AC-144).
- Pre-checking the GitHub token's permissions before install; the system relies on GitHub's answer (AC-50).
- Exporting agents whose provider is not OpenRouter (AC-126, AC-127).
- Reviewing fork PRs (AC-104).
- Showing CI runs that were skipped by the fork guard (AC-112).
- Automatic deletion of ingested CI runs (AC-138).
- Changes to the studio API's authentication model.
- Locales other than English.

## User stories

- As a user, I open the Security Reviewer's CI tab, click "Add to CI", choose GitHub Actions and the repository `acme/payments-api`, review the generated files, drop one memory entry I do not want public, keep the default triggers and "GitHub review", click Install and get a link to the new PR.
- As a user, I raise Fail CI on from `critical` to `warning` on the CI tab, see both installations marked outdated, and click "Update CI config" to open a PR with the new manifest.
- As a user, I open CI Runs and see that PR #412 in `acme/billing-worker` failed the check with 2 critical findings at $0.03, and follow the link to the GitHub job.

## Acceptance criteria (EARS)

### Entry points and CI tab

- **AC-1 (P1):** The system shall show a CI tab in the agent editor after the Evals tab.
- ~~**AC-2 (P1):** The system shall show on the CI tab a "CI deployment" header with a badge "Active in N repos", where N is the number of the agent's installations, plus an "Update CI config" button and a primary "Add to CI" button.~~ Removed 2026-12-19: replaced by AC-139 (the badge counts only active installations).
- **AC-139 (P1):** The system shall show on the CI tab a "CI deployment" header with a badge "Active in N repos", where N is the number of the agent's active installations (pending and "PR closed" installations are not counted), plus an "Update CI config" button and a primary "Add to CI" button.
- ~~**AC-3 (P1):** The system shall list on the CI tab one row per installation of the agent with the repository, the target chip ("GitHub Actions"), the workflow version (manifest version and workflow template version), the status of the latest ingested run with its relative time (or "no runs yet"), and an outdated indicator when AC-71 applies, followed by a dashed "+ Add repository" row.~~ Removed 2026-12-19: replaced by AC-114 (installation state and Remove action added).
- **AC-114 (P1):** The system shall list on the CI tab one row per installation of the agent with the repository, the target chip ("GitHub Actions"), the installation state (pending, active or "PR closed"), the workflow version (manifest version and workflow template version), the status of the latest ingested run with its relative time (or "no runs yet"), an outdated indicator when AC-71 applies and a Remove action, followed by a dashed "+ Add repository" row.
- **AC-4 (P1):** WHEN the user activates "Add to CI" or "+ Add repository", the system shall open the Export to CI modal titled "Export to CI" with the subtitle "Run <agent name> automatically on pull requests" and a 4-step stepper Target → Preview → Configure → Install, starting at Target.
- ~~**AC-5 (P1):** The system shall show on the CI tab the agent's CI run history, newest first, with the same columns as the CI Runs page (AC-80) except the agent.~~ Removed 2026-12-19: replaced by AC-143 (AC-80 was removed).
- **AC-143 (P1):** The system shall show on the CI tab the agent's CI run history, newest first, with the same columns and notices as the CI Runs page (AC-113) except the agent.

### Installation state

- **AC-117 (P1):** WHEN the install PR of a pending installation is merged, the system shall mark the installation active and consider only workflow runs created after the merge, so the install PR's own run is never shown.
- **AC-118 (P1):** WHEN the install PR of a pending installation is closed without merging, the system shall mark the installation "PR closed" and stop checking it.
- **AC-119 (P1):** WHEN the user activates Remove on an installation, the system shall delete only the studio's installation record and change nothing in the repository.
- **AC-141 (P2):** WHEN an installation is removed, the system shall keep the runs already ingested for it on the CI Runs page.
- **AC-140 (P1):** WHEN an install by zip succeeds, the system shall mark the installation active immediately and check it for runs as in AC-115, so its runs appear once the files reach the repository's default branch.

### Wizard step 1: Target

- **AC-6 (P1):** The system shall show on the Target step four target cards: GitHub Actions (labelled "recommended", "Runs on pull_request events") selected by default, CircleCI ("config.yml job"), Jenkins ("Pipeline stage") and Generic CLI ("devdigest review --pr").
- **AC-7 (P1):** The system shall show the CircleCI, Jenkins and Generic CLI cards disabled with a "soon" label, shall not let them be selected by pointer or keyboard, and shall generate nothing for them.
- **AC-8 (P1):** IF an export request names a target other than GitHub Actions, THEN the system shall reject it with a validation error and create nothing.
- **AC-9 (P1):** The system shall require the user to choose exactly one target repository among the repositories connected in the studio before Continue on the Target step is enabled.
- **AC-121 (P1):** WHEN the wizard is opened from an installation row or from "Update CI config", the system shall prefill the target repository with that installation's repository.

### Wizard step 2: Preview and generated files

- **AC-10 (P1):** WHEN the user continues from the Target step, the system shall generate the file set and show on the Preview step a "Files to create" list on the left and the selected file's contents on the right.
- ~~**AC-11 (P1):** The system shall generate exactly these files for a GitHub Actions export: the agent manifest `.devdigest/agents/<slug>.yaml`, one `.devdigest/skills/<skill-slug>.md` per skill enabled on the agent, `.devdigest/memory.jsonl`, the workflow `.github/workflows/devdigest-review.yml`, and the bundled runner under `.devdigest/`.~~ Removed 2026-12-19: replaced by AC-99 (one workflow file per agent).
- **AC-99 (P1):** The system shall generate exactly these files for a GitHub Actions export: the agent manifest `.devdigest/agents/<slug>.yaml`, one `.devdigest/skills/<skill-slug>.md` per skill enabled on the agent, `.devdigest/memory.jsonl`, the agent's workflow `.github/workflows/devdigest-review-<slug>.yml`, and the bundled runner under `.devdigest/`.
- **AC-134 (P1):** The system shall derive an agent's slug from its name (lower case, runs of other characters replaced by one hyphen) at its first install in a repository and keep that slug fixed for the installation when the agent is renamed.
- **AC-128 (P1):** The system shall name the generated workflow "DevDigest review: <agent name>" and its job and status check `devdigest-<slug>`.
- **AC-129 (P1):** The system shall allow several agents to be installed in one repository, each with its own manifest and workflow file, all sharing one runner and one `.devdigest/memory.jsonl`.
- **AC-131 (P1):** WHEN the user installs an agent in a repository where that agent is already installed, the system shall treat it as an update of the existing installation and create no second installation.
- **AC-132 (P1):** IF a different agent already installed in the same repository uses the same slug, THEN the system shall refuse the install, name that agent, and ask the user to rename one of them.
- **AC-142 (P1):** IF another agent installed in the same repository exports the same skill file path with a different skill version, THEN the system shall refuse the install and name that agent and the skill.
- **AC-135 (P1):** IF the bundled runner has not been built when the studio generates the files, THEN the system shall fail the export with an error naming the build step and create nothing.
- **AC-126 (P1):** IF the agent's provider is not OpenRouter, THEN the system shall show an error on the Preview step that only OpenRouter agents can be exported and disable Install.
- **AC-127 (P1):** IF an export, install or update request is for an agent whose provider is not OpenRouter, THEN the system shall reject it with a validation error and create nothing.
- **AC-12 (P1):** The system shall write into the manifest the agent's name, provider, model, system prompt, review strategy, Fail CI on value, the ordered list of enabled skill slugs, the manifest version (the agent configuration version it was generated from) and the versions of the exported skills.
- **AC-13 (P1):** The system shall validate the generated manifest against the shared manifest schema before showing the Preview, and the runner shall validate the manifest it reads in the CI job against the same schema.
- **AC-14 (P1):** The system shall write into `.devdigest/memory.jsonl` only memory entries whose scope is the target repository, one JSON object per line with kind, content and confidence, without embeddings or any other field.
- **AC-15 (P1):** The system shall let the user remove or edit individual memory entries on the Preview step before install.
- **AC-16 (P1):** The system shall show on the Preview step, while the memory file is selected and whenever it is not empty, a warning that its content will be committed to the repository and may be public.
- **AC-101 (P2):** WHILE other agents are installed in the target repository, the system shall warn on the Preview step that memory edits change the memory file shared by all agents of that repository.
- ~~**AC-17 (P2):** IF the repository-scoped memory exceeds 500 entries or 256 KB, THEN the system shall export at most 500 entries and at most 256 KB and show on the Preview step how many entries were left out.~~ Removed 2026-12-19: replaced by AC-122 (which entries are kept).
- **AC-122 (P2):** IF the repository-scoped memory exceeds 500 entries or 256 KB, THEN the system shall export the highest-confidence entries up to 500 entries and 256 KB and show on the Preview step how many entries were left out.
- ~~**AC-18 (P1):** The system shall mark only the workflow file with an "editable" badge, let the user edit its text, and show every other file read-only (memory entries are changed only as in AC-15).~~ Removed 2026-12-19: replaced by AC-100 (per-agent workflow file).
- **AC-100 (P1):** The system shall mark only this agent's workflow file with an "editable" badge, let the user edit its text, and show every other file read-only (memory entries are changed only as in AC-15).
- **AC-19 (P1):** The system shall keep the user's workflow edits when the user moves between Preview, Configure and Install.
- **AC-20 (P2):** IF the user has edited the workflow and then changes a Configure option, THEN the system shall warn that regenerating the workflow discards the manual edits and regenerate it only after the user confirms.
- **AC-21 (P2):** IF the edited workflow is not valid YAML, THEN the system shall show the parse error with its line on the Preview step and disable Continue and Install.
- **AC-124 (P1):** IF the edited workflow breaks a security rule (a `pull_request_target` trigger, permissions wider than `contents: read` and `pull-requests: write`, a third-party action or an action not pinned by a full commit SHA, an event-field expression inside a `run:` command, or a removed fork guard), THEN the system shall report each violation with its line on the Preview step and disable Install.
- **AC-22 (P1):** The system shall never write the studio's stored model-provider key or GitHub token into any generated file.

### Secret scanning

- **AC-23 (P1):** WHEN the Preview step opens and after every edit, the system shall scan the manifest, skill files, memory file and workflow for credential-like content: API keys and tokens, private keys (PEM blocks), known prefixes such as `sk-`, `ghp_`, `github_pat_` and `AKIA`, and high-entropy values assigned to secret-like names.
- **AC-123 (P2):** The system shall scan the bundled runner only for known credential prefixes and PEM blocks, and handle a match as in AC-24 and AC-26.
- **AC-24 (P1):** IF the scan finds credential-like content, THEN the system shall show each finding with its file and line and the kind of credential, without displaying the matched value, and disable Install.
- **AC-25 (P1):** IF a scan finding is in a file the user cannot edit in the wizard (manifest or skill), THEN the system shall say where to fix it (the agent's configuration or the named skill) and regenerate and rescan the files when the user returns to the wizard.
- **AC-26 (P1):** WHEN the studio receives an install or update request, the system shall run the same scan on the files it is about to commit or zip, independently of the client's result, and refuse the request with the file and line of each finding if any remain.
- **AC-125 (P1):** WHEN the studio receives an install or update request, the system shall re-check the workflow against the rules of AC-124, independently of the client's result, and refuse the request naming each violation.
- **AC-27 (P1):** The system shall never write a matched credential value to logs, error messages, traces or API responses.

### Wizard step 3: Configure

- **AC-28 (P1):** The system shall show on the Configure step trigger chips `pull_request: opened` and `pull_request: synchronize` checked by default and `pull_request: reopened` unchecked by default.
- **AC-29 (P2):** IF no trigger is checked, THEN the system shall disable Continue and say that at least one trigger is required.
- **AC-30 (P1):** The system shall show on the Configure step a "Secrets expected" list with `OPENROUTER_API_KEY` (hint: your OpenRouter key, the same bring-your-own key the studio uses) and `GITHUB_TOKEN` ("auto-provided by Actions"), and the note "Add these to your repo's Actions secrets before the workflow runs."
- **AC-31 (P1):** IF the studio cannot determine whether `OPENROUTER_API_KEY` exists in the repository's Actions secrets, THEN the system shall show its status as "unknown" and never as "ready".
- **AC-32 (P1):** The system shall show on the Configure step the "Post results as" options GitHub review (recommended, selected by default), PR comment, and None (exit code only).
- **AC-33 (P1):** The system shall show on the Configure step an info box saying that merges are blocked by setting Fail CI on and adding a required status check in branch protection, and that no GitHub App is needed.
- **AC-34 (P1):** WHEN the user changes a trigger or the "Post results as" option, the system shall regenerate the workflow (subject to AC-20) and rescan it (AC-23).

### Generated workflow security

- **AC-35 (P1):** The system shall generate a workflow triggered only by `pull_request` with the activity types chosen on the Configure step, and never by `pull_request_target`.
- **AC-36 (P1):** The system shall generate a workflow whose permissions grant only `contents: read` and `pull-requests: write`, leaving every other scope at none.
- **AC-37 (P1):** The system shall generate a workflow that reads `OPENROUTER_API_KEY` only from the repository's Actions secrets and exposes it only to the runner step, never placing a key value in the workflow, manifest, artifact, log or trace.
- **AC-38 (P1):** The system shall generate a workflow that uses no third-party action, uses only the first-party checkout and upload-artifact actions each pinned by a full commit SHA, and runs the runner committed in the repository.
- **AC-39 (P1):** The system shall generate a workflow that passes PR title, body, branch names and other event fields to the runner only through environment variables or the GitHub API, never by expression interpolation inside a shell command.
- **AC-40 (P1):** The system shall generate a workflow that loads the runner, manifest, skills and memory from the PR's base revision and never executes code or scripts from the PR's head revision.
- **AC-41 (P1):** The system shall generate a workflow whose checkout does not leave the GitHub token stored in the checked-out repository.
- **AC-104 (P1):** The system shall generate a workflow whose review job is skipped when the PR's head repository differs from its base repository (a fork PR), so that no secret is accessed, no model call is made and nothing is posted for fork PRs.
- **AC-102 (P1):** IF the PR's base revision lacks the runner or this agent's manifest (for example on the install PR itself), THEN the system shall, in the CI job, skip the review step, log "DevDigest is not installed on the base branch yet", and end the job with exit 0.

### Wizard step 4: Install

- **AC-42 (P1):** The system shall show on the Install step two options, "Open a PR with these files" (recommended, selected by default) stating the repository, the PR title "Add DevDigest CI review" and the number of files, and "Copy files as a zip — add them manually", plus a "GitHub Action setup docs" link, Back and a primary Install button.
- **AC-43 (P1):** WHEN the user installs with "Open a PR with these files", the system shall create a new branch, commit all generated files (including workflow edits and memory changes) in one commit, open a PR titled "Add DevDigest CI review" against the repository's default branch, and show the PR link.
- **AC-44 (P1):** The system shall never commit to the repository's default branch and never force-push or overwrite an existing branch.
- **AC-45 (P1):** IF the branch `devdigest/ci` already exists, THEN the system shall use the first free name of `devdigest/ci-2`, `devdigest/ci-3` and so on.
- **AC-46 (P2):** IF an open DevDigest CI PR already exists for the same agent and repository, THEN the system shall show its link and offer to open it instead of creating a second PR, and create a new one only if the user chooses to.
- **AC-47 (P1):** The system shall write into the PR description the list of committed files and the instruction to add `OPENROUTER_API_KEY` to the repository's Actions secrets.
- **AC-48 (P1):** WHEN the user installs with "Copy files as a zip", the system shall download a zip with the same files at the same paths, and this shall work without any GitHub write access.
- **AC-49 (P1):** WHEN an install by PR or zip succeeds, the system shall record an installation of the agent in that repository with the target, triggers, "Post results as" option, manifest version, workflow template version, the repository's GitHub id, the install time and the PR link (if any).
- **AC-50 (P1):** IF GitHub refuses the branch, commit or PR creation for lack of permission, THEN the system shall name the missing permission as far as GitHub's answer allows, keep the wizard state, and offer the zip option.
- **AC-97 (P3):** The system shall show on the Install step an informational hint listing the GitHub token permissions a PR install is likely to need, without checking the token against them.
- **AC-51 (P2):** IF the branch and commit were created but opening the PR fails, THEN the system shall show the branch name and the error so the user can open the PR manually, and record no installation.
- **AC-52 (P1):** IF no GitHub token is configured, THEN the system shall disable "Open a PR with these files" with a hint to configure a token and keep the zip option available.
- **AC-53 (P2):** IF the file set has more than 20 files, THEN the system shall disable "Open a PR with these files" with the reason and keep the zip option available.

### Runner in the CI job

- **AC-54 (P1):** WHEN the workflow runs, the system shall, in the CI job, read the manifest, skills and memory from the base revision and validate the manifest against the shared manifest schema before any model call.
- **AC-130 (P1):** The system shall, in the CI job, read only the manifest of the agent named in the workflow that started the job.
- **AC-133 (P1):** The system shall, in the CI job, accept every manifest version that any earlier runner version accepted, so updating the shared runner for one agent never breaks another agent installed in the same repository.
- ~~**AC-55 (P1):** IF the manifest is missing on the base revision, THEN the system shall, in the CI job, make no model call, post nothing, log that DevDigest is not installed on the base branch yet, and exit 0.~~ Removed 2026-12-19: replaced by AC-102 (the check lives in the workflow, because the runner itself is absent on the base revision).
- ~~**AC-56 (P1):** IF the manifest fails validation or a listed skill file is missing, THEN the system shall, in the CI job, make no model call, log the validation error, write a result artifact with status failed and the reason, and exit non-zero.~~ Removed 2026-12-19: replaced by AC-103 (hard failures write no artifact).
- ~~**AC-57 (P1):** IF `OPENROUTER_API_KEY` is unavailable (a fork PR or a secret that is not set), THEN the system shall, in the CI job, make no model call, post nothing, log that the review was skipped because the key is unavailable, write a result artifact with status skipped, and exit 0.~~ Removed 2026-12-19: replaced by AC-104 (fork guard in the workflow), AC-105 and AC-103 (an empty key on a same-repo PR is a hard failure).
- **AC-105 (P1):** The system shall, in the CI job, check that `OPENROUTER_API_KEY` is not empty before any model call.
- **AC-103 (P1):** IF a hard failure occurs in the CI job (the manifest fails validation, a listed skill file is missing, `OPENROUTER_API_KEY` is empty on a same-repository PR, the model or provider call fails, the PR diff cannot be fetched, or the PR context cannot be resolved), THEN the system shall log a clear reason, post nothing, write no result artifact, and exit 1, whatever the Fail CI on value (including `never`).
- **AC-58 (P1):** The system shall, in the CI job, run one review of the PR's diff with the manifest's model, system prompt, strategy and skills, passing PR title, PR description (capped at 4000 characters), diff and memory to the model only as fenced untrusted data.
- **AC-59 (P1):** The system shall, in the CI job, never execute, follow or grant permissions based on text from the diff, PR title, PR body, branch names or PR comments.
- **AC-60 (P1):** The system shall, in the CI job, keep only findings that validate against the findings schema and cite lines in the PR diff.
- ~~**AC-61 (P1):** Apart from the failure cases in AC-56, AC-67 and AC-68, the system shall, in the CI job, exit non-zero if and only if at least one kept finding has a severity at or above the Fail CI on threshold (`critical`: CRITICAL; `warning`: WARNING or CRITICAL; `any`: any severity; `never`: no finding fails the job), independent of the model's verdict.~~ Removed 2026-12-19: replaced by AC-106 (exit codes 0 and 1 of the existing runner; failures covered by AC-103, AC-107 and AC-109).
- **AC-106 (P1):** WHEN a review completes in the CI job, the system shall exit 1 if at least one kept finding has a severity at or above the Fail CI on threshold (`critical`: CRITICAL; `warning`: WARNING or CRITICAL; `any`: any severity; `never`: never reached) and exit 0 otherwise, independent of the model's verdict.
- **AC-62 (P1):** WHERE "Post results as" is GitHub review, the system shall, in the CI job, post one PR review with the findings, using "request changes" when the Fail CI on threshold is reached and "comment" otherwise.
- **AC-63 (P1):** WHERE "Post results as" is PR comment, the system shall, in the CI job, post one PR comment with the findings.
- **AC-64 (P1):** WHERE "Post results as" is None, the system shall, in the CI job, post nothing to the PR and report the result only through the exit code and the artifact.
- ~~**AC-65 (P2):** IF posting the review or comment fails, THEN the system shall, in the CI job, log the error, still write and upload the result artifact (subject to AC-67), and keep the exit code defined by AC-61.~~ Removed 2026-12-19: replaced by AC-107 (a posting failure ends the job with exit 1).
- **AC-107 (P2):** IF posting the review or comment fails after the result artifact was written, THEN the system shall, in the CI job, log the error, still upload the written artifact, and exit 1.
- ~~**AC-66 (P1):** The system shall, in the CI job, write `devdigest-result.json` with: status (succeeded, failed or skipped), reason when not succeeded, agent slug, manifest version, workflow template version, runner version, model, skill slugs with versions, repository id, PR number, head commit SHA, workflow run id and attempt, verdict, findings count per severity, cost in USD (null when unknown, never 0) and duration, and upload it as a workflow artifact.~~ Removed 2026-12-19: replaced by AC-108 (artifact only for a completed review, no status or reason fields, individual findings added).
- **AC-108 (P1):** WHEN a review completes in the CI job, the system shall write `devdigest-result.json` with the agent slug, manifest version, workflow template version, runner version, model, skill slugs with versions, repository id, PR number, head commit SHA, workflow run id and attempt, verdict, findings count per severity, the individual findings (file, start and end line, severity, title, category), cost in USD (null when unknown, never 0) and duration, and upload it as a workflow artifact.
- **AC-136 (P1):** The system shall record as the runner version, in the result artifact and in the trace, the runner package version plus a hash of the bundle content.
- ~~**AC-67 (P1):** IF the scan of `devdigest-result.json` before upload finds a credential-like value, THEN the system shall, in the CI job, not upload the artifact, log the file and field location of each match without echoing the value, and end the job with status failed and a non-zero exit.~~ Removed 2026-12-19: replaced by AC-109 (nothing is posted either; exit 1).
- **AC-109 (P1):** IF the scan of the written `devdigest-result.json` finds a credential-like value, THEN the system shall, in the CI job, post nothing, upload no artifact, log the field location of each match without echoing the value, and exit 1.
- **AC-96 (P1):** The system shall, in the CI job, make every finding, summary and posted review refer to the file and line of a credential found in the diff and never reproduce the credential value itself.
- **AC-98 (P1):** The system shall, in the CI job, validate `devdigest-result.json` against the shared result schema before upload.
- ~~**AC-68 (P2):** IF the model or provider call fails in the CI job, THEN the system shall log the error, write a result artifact with status failed and the reason, and exit non-zero.~~ Removed 2026-12-19: replaced by AC-103 (hard failures write no artifact).

### Ingest of CI results (pull)

- ~~**AC-69 (P1):** WHILE the studio is open and at least one installation exists, the system shall check each installed repository for completed runs of the installed workflow at most once every 60 seconds per repository, using the studio's stored GitHub token.~~ Removed 2026-12-19: replaced by AC-115 (polling only while a studio browser tab is open, active installations only).
- **AC-115 (P1):** WHILE at least one studio browser tab is open and at least one active installation exists, the system shall check each repository with an active installation for completed runs of its installations' workflows at most once every 60 seconds per repository, using the studio's stored GitHub token.
- **AC-116 (P1):** WHILE an installation is pending, the system shall check only the state of its install PR, at most once every 60 seconds and only while a studio browser tab is open, and shall not check for runs of its workflow.
- **AC-70 (P1):** WHEN the user activates Refresh on the CI Runs page or the CI tab, the system shall check all installed repositories immediately, subject to AC-77.
- **AC-71 (P1):** WHEN the agent's exported configuration (provider, model, system prompt, strategy, Fail CI on, or enabled skills and their versions) differs from the configuration last installed in a repository, the system shall mark that installation "outdated: repository manifest differs from the studio".
- ~~**AC-72 (P1):** WHEN a completed workflow run with a result artifact is found, the system shall accept it only if the artifact is at most 5 MB, validates against the shared result schema, comes from a run of the installed workflow file, has the repository id of the installation, has the head commit SHA of that run's PR, and names the installation's agent.~~ Removed 2026-12-19: replaced by AC-110 (the run must come from this installation's own workflow file).
- **AC-110 (P1):** WHEN a completed workflow run with a result artifact is found, the system shall accept it only if the artifact is at most 5 MB, validates against the shared result schema, comes from a run of this installation's workflow file `.github/workflows/devdigest-review-<slug>.yml`, has the repository id of the installation, has the head commit SHA of that run's PR, and names the installation's agent.
- **AC-73 (P1):** WHEN an artifact is accepted, the system shall record one agent run with source `ci` whose trace holds the manifest version, model, skill versions, runner version, workflow template version and commit SHA, and link it to the installation, repository and PR number.
- **AC-74 (P1):** The system shall never create a second record for the same repository, workflow run id and run attempt, however many times it is checked or refreshed.
- ~~**AC-75 (P1):** IF an artifact is rejected or a completed run has no artifact, THEN the system shall record no agent run for it and show on the CI Runs page a notice with the repository, the GitHub run link and the reason (missing, too large, schema, repository, commit or agent mismatch, credential-like content).~~ Removed 2026-12-19: replaced by AC-111 (notice adds the PR and the GitHub run conclusion).
- **AC-111 (P1):** IF a completed run of an active installation's workflow has no artifact or its artifact is rejected (AC-110, AC-144), THEN the system shall record no agent run for it and show on the CI Runs page a notice with the repository, the PR number, the GitHub run conclusion (for example failed or cancelled), the run link and the reason (no artifact, too large, schema, repository, commit, workflow or agent mismatch, credential-like content).
- **AC-112 (P2):** The system shall show no notice for a run whose review job was skipped by the fork guard (AC-104).
- ~~**AC-76 (P1):** IF the studio's rescan of an artifact finds a credential-like value, THEN the system shall reject the whole artifact, record no agent run for it, and show the rejection reason without the value on the CI Runs page as in AC-75.~~ Removed 2026-12-19: replaced by AC-144 (AC-75 was removed).
- **AC-144 (P1):** IF the studio's rescan of an artifact finds a credential-like value, THEN the system shall reject the whole artifact, record no agent run for it, and show the rejection reason without the value on the CI Runs page as a notice of AC-111.
- **AC-77 (P2):** IF GitHub is unreachable or answers with a rate-limit error, THEN the system shall keep the already ingested runs visible, show "GitHub unavailable" or "rate limited, next check at <time>" with the time of the last successful check, and make no further request to that host before the rate limit resets or the next interval.
- **AC-78 (P2):** IF the stored GitHub token is missing or lacks read access to an installed repository, THEN the system shall show that reason for the repository on the CI tab and the CI Runs page and skip checking it.
- **AC-79 (P1):** The system shall make no model call and spend no money when generating files, installing, polling or ingesting.
- **AC-138 (P2):** The system shall not delete ingested CI runs automatically.

### CI Runs page and sidebar

- ~~**AC-80 (P1):** The system shall show on the CI Runs page (`/ci-runs`) all ingested CI runs, newest first, with repository, PR, agent, status (succeeded, failed or skipped), verdict, findings count, cost, duration and a link to the GitHub job.~~ Removed 2026-12-19: replaced by AC-113 (status values follow the runner's exit semantics; runs without an accepted artifact appear as notices).
- **AC-113 (P1):** The system shall show on the CI Runs page (`/ci-runs`), newest first, every accepted CI run with repository, PR, agent, status ("succeeded" when the Fail CI on threshold was not reached, "gate failed" when it was reached), verdict, findings count, cost, duration and a link to the GitHub job, together with the notices of AC-111 labelled with their GitHub run conclusion.
- **AC-137 (P2):** The system shall show every attempt of a re-run workflow run as its own entry on the CI Runs page and the CI tab, labelled with its attempt number.
- **AC-81 (P1):** The system shall show a run for a PR that is not imported into the studio with its PR number linking to the PR on GitHub, and link the PR to the studio's PR page when it is imported.
- **AC-82 (P1):** The system shall show unknown cost as "unknown" and never as $0.00.
- **AC-83 (P1):** The system shall show a "Global" sidebar group with one item "CI Runs" that opens `/ci-runs`, with a keyboard shortcut listed in the shortcuts list.
- **AC-84 (P2):** IF there are no installations, THEN the system shall show on the CI Runs page an empty state that explains how to export an agent from its CI tab.
- **AC-95 (P2):** IF installations exist but no run was ingested, THEN the system shall show "No CI runs yet" on the CI Runs page.
- **AC-85 (P2):** IF the agent has no installations, THEN the system shall show on the CI tab an empty state with the "Add to CI" action.

### Fail CI on and Update CI config

- **AC-86 (P1):** The system shall show a Fail CI on control (never, critical, warning, any) on the CI tab that edits the same agent setting as the Config tab, so a change in one place shows in the other.
- **AC-87 (P1):** WHEN the user activates "Update CI config", the system shall open the wizard for the outdated installation (or let the user choose one when several are outdated) at the Preview step with the regenerated files and the installation's triggers and "Post results as" option, and install it as in AC-43 to AC-53 through a new PR.
- **AC-120 (P2):** WHEN "Update CI config" regenerates the workflow of an installation, the system shall warn on the Preview step that manual workflow edits made in a previous install are lost.
- **AC-88 (P2):** IF no installation of the agent is outdated, THEN the system shall show "Update CI config" disabled with the hint that all installations are up to date.

### Wizard behaviour, screen states, accessibility and i18n

- **AC-89 (P1):** WHEN the user closes the wizard (close button, Esc or Cancel), the system shall discard the wizard state, create nothing, and ask for confirmation first if the workflow or memory entries were edited.
- **AC-90 (P2):** The system shall trap focus inside the wizard modal while it is open, return focus to the triggering control when it closes, make every card, chip, file and button operable by keyboard, and expose the current step of the stepper to assistive technology.
- **AC-91 (P2):** WHILE files are being generated, an install is running or CI data is loading, the system shall show a loading state on the affected step, tab or page and disable Install while an install is running.
- **AC-92 (P2):** IF a CI API request fails, THEN the system shall show an error message with a retry action on the affected step, tab or page and keep the rest of the screen usable.
- **AC-93 (P2):** The system shall convey run status, installation status, outdated state, secret status and disabled targets by text or accessible label as well as colour.
- **AC-94 (P2):** The system shall take every label, button, hint, warning, empty, loading and error text of the CI tab, wizard and CI Runs page from the studio's English message catalogs.

## Edge cases

| Case | Covered by |
|------|------------|
| User picks CircleCI, Jenkins or Generic CLI; API called with another target | AC-7, AC-8 |
| No repository chosen | AC-9 |
| Agent whose provider is not OpenRouter | AC-126, AC-127 |
| Agent has no skills; no repository memory | AC-99 (no skill files, empty memory file) |
| Memory over 500 entries or 256 KB | AC-122 |
| Several agents in one repository; memory edits affect all of them | AC-129, AC-101 |
| Same agent installed again in the same repository | AC-131 |
| Another agent in the repository already uses the slug | AC-132 |
| Agent renamed after install | AC-134 |
| Shared runner updated by one agent's install while older manifests exist | AC-133 |
| Runner bundle not built | AC-135 |
| Credential in system prompt, skill, memory or edited workflow | AC-23 to AC-27 |
| Credential-like string in the runner bundle | AC-123 |
| Client scan or rule check bypassed | AC-26, AC-125 |
| Workflow edit breaks a security rule | AC-124, AC-125 |
| Workflow edited, then Configure changed | AC-20 |
| Invalid YAML after editing | AC-21 |
| No trigger checked | AC-29 |
| Studio cannot read Actions secrets | AC-31 |
| Branch `devdigest/ci` exists | AC-45 |
| Open DevDigest CI PR already exists | AC-46 |
| GitHub refuses the install for lack of token permission | AC-50, AC-97 |
| No GitHub token at all | AC-52, AC-78 |
| Branch pushed but PR creation fails | AC-51 |
| More than 20 files | AC-53 |
| Install PR not merged yet; closed without merge | AC-116, AC-117, AC-118 |
| Install PR itself runs the workflow (base has no runner or manifest) | AC-102, AC-117 |
| Installation removed in the studio; its past runs | AC-119, AC-141 |
| Install by zip (no PR to watch) | AC-140 |
| Two agents in one repository export the same skill at different versions | AC-142 |
| Fork PR | AC-104, AC-112 |
| `OPENROUTER_API_KEY` not set on a same-repository PR | AC-105, AC-103 |
| Manifest invalid or skill file missing in repository | AC-103 |
| Model or provider failure, diff fetch failure, PR context unresolvable in CI (also with Fail CI on `never`) | AC-103 |
| Posting the review fails | AC-107 |
| Model quotes a secret from the diff in a finding (known consequence: the artifact is not uploaded or is rejected, so the run is not recorded) | AC-96, AC-109, AC-144 |
| PR text or comment contains instructions | AC-39, AC-58, AC-59 |
| PR author edits runner or manifest in the PR | AC-40 |
| Completed run without artifact (hard failure, cancelled) | AC-111 |
| Artifact oversized, invalid, from another repo, wrong commit, wrong agent, wrong workflow | AC-110, AC-111 |
| Same run fetched twice; workflow re-run (new attempt) | AC-74, AC-137 |
| GitHub down or rate-limited | AC-77 |
| Run on a PR not imported in the studio | AC-81 |
| Cost unknown | AC-108, AC-82 |
| Agent changed after export; memory changed after export (not outdated) | AC-71, AC-87, AC-120 |
| Nothing outdated | AC-88 |
| No installations; no runs yet | AC-84, AC-85, AC-95 |
| Wizard closed with edits | AC-89 |
| Someone with write access changes the workflow or runner on a branch | Non-goal |

## Non-functional requirements

- **Cost:** the studio makes no model call for this feature (AC-79): not on page load, export, install, polling, refresh or ingest. Each CI workflow run attempt performs at most one review (AC-58) and spends the user's own OpenRouter key inside GitHub Actions; no model call happens for fork PRs (AC-104), when the runner or manifest is missing on the base revision (AC-102), when the key is empty (AC-105) or the manifest is invalid (AC-103). Cost is reported per run, null when unknown, never 0.
- **Rate limits (proposed defaults):** at most one check per repository per 60 seconds, only while a studio browser tab is open (AC-115, AC-116); artifacts larger than 5 MB are rejected (AC-110); memory export capped at 500 entries and 256 KB (AC-122); at most 20 files per install PR (AC-53). After a GitHub rate-limit answer, no request to GitHub before the reset time (AC-77).
- **Security:** workflow permissions limited to `contents: read` and `pull-requests: write` (AC-36); no `pull_request_target`; no third-party actions and first-party actions pinned by full SHA (AC-38); fork PRs skipped before any secret is used (AC-104); no execution of PR-head code (AC-40); user edits that break these rules block the install on the client and the server (AC-124, AC-125); no credential in any generated file, artifact, log, trace or response (AC-22, AC-27, AC-37); secret scan at Preview, at install on the server, in the runner and at ingest; authenticity of results comes from GitHub's API plus the checks in AC-110, so no studio secret exists in the repository and the studio exposes no inbound endpoint.
- **Reproducibility:** the same manifest, skills and memory guarantee the same configuration of the review (model, prompt, strategy, skills, gate), not byte-identical model output. The trace of every ingested run records what is needed to tell which configuration produced it (AC-73), including the runner version as package version plus bundle hash (AC-136).
- **Determinism:** for a completed review, the CI exit code and the review event depend only on kept finding severities and Fail CI on (AC-106, AC-62); every hard failure exits 1 (AC-103, AC-107, AC-109).
- **Observability:** the workflow and runner log why they skipped or failed (AC-102, AC-103, AC-107, AC-109); runs without an accepted artifact are visible with the GitHub conclusion and a reason (AC-111); the time of the last successful GitHub check is visible (AC-77).
- **Accessibility:** AC-90 and AC-93.
- **i18n:** AC-94.

## Inputs and provenance

| Input | Source / owner |
|-------|----------------|
| Agent name, provider, model, system prompt, strategy, Fail CI on, enabled skills and versions | agent configuration in the studio (user) |
| Skill text | user-written or imported skills |
| Memory entries (kind, content, confidence) | studio memory scoped to the target repository |
| Target repository, triggers, "Post results as", workflow edits, memory edits | user, in the wizard |
| Bundled runner | built locally from the DevDigest runner package |
| Repository id, default branch, existing branches and PRs, install PR state, permission errors | GitHub API (studio token) |
| Manifest, skills, memory, runner read in the CI job | repository base revision (people with write access) |
| PR diff, title, description, branch names, comments, head and base repository | PR author, through the GitHub event and API |
| `OPENROUTER_API_KEY` | repository Actions secrets (user) |
| `GITHUB_TOKEN` | GitHub Actions |
| Findings, verdict, summary | model output in the CI job |
| Cost | provider-reported usage in the CI job |
| Workflow runs, run attempts, run conclusions, head SHA, artifacts | GitHub API (studio token) |
| `devdigest-result.json` | runner output, fetched from GitHub by the studio |

## Untrusted inputs

- **PR title, description, comments and diff; branch names:** fenced as untrusted data in the model input, description capped at 4000 characters, never interpolated into shell commands, never followed as instructions or turned into commands or permissions (AC-39, AC-58, AC-59).
- **Repository files:** the runner reads only its own agent's manifest, the skills, memory and runner from the base revision (AC-40, AC-130); the manifest is schema-validated (AC-54, AC-103). Skills and the manifest prompt are treated as the agent's configuration, as in a studio review, because only people with write access can change the base branch.
- **Memory entries:** fed to the model only as fenced untrusted data (AC-58); scanned for credentials before export (AC-23).
- **Model output:** kept only after schema validation and grounding in the diff (AC-60); refers to a credential by file and line, never by value (AC-96); rendered as text in posted reviews and in the studio; scanned for credentials before upload and at ingest, where a match blocks the upload or rejects the artifact (AC-109, AC-144).
- **GitHub token:** user-provided; its permissions are not pre-checked, and a refusal is handled as in AC-50.
- **Result artifact fetched from GitHub:** size-limited, schema-validated, rejected whole when it contains a credential-like value (AC-144), and cross-checked against repository id, commit SHA, this installation's workflow file and agent before it is stored (AC-110); rendered as plain text.
- **GitHub API responses:** validated before use; errors and rate limits degrade as in AC-50, AC-77, AC-78.
- **User-edited workflow and memory:** YAML-validated, checked against the workflow security rules and secret-scanned (AC-21, AC-124, AC-23), re-checked on the server (AC-26, AC-125).
- **Text inside the mockup screenshots:** layout reference only. The mockup's `openai-key` input and `devdigest/review-action@v1` step are not generated; the workflow uses `OPENROUTER_API_KEY` and the committed runner (AC-37, AC-38).

## Assumptions

- A GitHub token is configured in the studio for PR install and for ingest; without it only the zip install works (AC-52, AC-78).
- The target repository is connected in the studio, so its repository-scoped memory and GitHub id are known.
- GitHub-hosted `ubuntu-latest` runners provide a Node runtime able to run the bundled runner.
- On fork `pull_request` runs GitHub withholds secrets other than `GITHUB_TOKEN` and makes `GITHUB_TOKEN` read-only; the fork guard (AC-104) skips the job before that matters, and GitHub reports a skipped job as successful, so a required status check does not block fork PRs.
- GitHub keeps workflow artifacts long enough for a check every 60 seconds while a studio tab is open; runs whose artifacts expired before a check are not ingested.
- The limits in "Rate limits" are proposed defaults chosen during the interview and may be tuned.
- Choosing to show disabled CircleCI, Jenkins and Generic CLI cards is the user's explicit decision, knowingly differing from the original wording that targets should appear only if their generators exist.
- The sidebar "Global" group requires a user-approved exception to the rule against editing the vendored UI navigation, with the navigation test and shortcut list updated.
- A PR install is expected to need the GitHub token permissions contents write, pull requests write, and workflows write for files under `.github/workflows/`; to be confirmed during testing. This list is informational only (AC-97) and is not a pre-check.
- The runner bundle is built by the local dev and e2e scripts and in CI before the studio generates files (AC-135 covers the case where it is not).

## Decisions

Answered by the user on 2026-12-19; the ACs above already reflect them.

- **Credential-like values in the result artifact (AC-109, AC-144, AC-96):** reject, do not redact. The runner does not upload such an artifact and fails the job; the studio rejects such an artifact whole and records no run. Known consequence: a finding that quotes a leaked key from the diff gets the run rejected, so the runner's output must refer to the file and line of a credential and never reproduce its value.
- **GitHub token permissions (AC-50, AC-97):** not fixed in the spec and not blocking implementation. The token is user-provided input; the system does not pre-check its permissions and relies on GitHub's answer at install time. The expected permission set is an assumption to be confirmed during testing.
- **E1, runner exit semantics (AC-103, AC-105, AC-106, AC-107, AC-108, AC-109):** follow the already merged runner package. A completed review exits 0 below the Fail CI on threshold and 1 at or above it. Every hard failure (invalid manifest, missing skill file, empty key on a same-repository PR, model or provider failure, diff fetch failure, unresolvable PR context, credential-like value in the artifact) exits 1, posts nothing and writes no artifact, also when Fail CI on is `never`; the earlier recommendation to exit 0 for `never` is withdrawn. The key is checked before any model call. A posting failure after the artifact was written exits 1 and still uploads that artifact, because the review itself is valid. The artifact exists only for a completed review and has no status or reason fields.
- **E2, workflow guards (AC-104, AC-102):** the job is skipped for fork PRs (head repository differs from base repository) with no secret access, no model call and nothing posted; GitHub reports the skipped job as successful. The review step is skipped with exit 0 and the log line "DevDigest is not installed on the base branch yet" when the base revision lacks the runner or this agent's manifest. This check lives in the workflow because the runner itself is absent on such a base revision.
- **E3, studio view of failures (AC-111, AC-112, AC-113):** a completed run without an accepted artifact appears on CI Runs as a notice with repository, PR, GitHub run conclusion and run link, and records no agent run. Run statuses are "succeeded" and "gate failed"; skipped fork runs are not shown.
- **E4, runner bundle (AC-135, AC-136):** the bundle is not committed to the DevDigest repository; it is built locally by the dev and e2e scripts and in CI. Export fails with an error naming the build step when it is missing. The runner version is the package version plus a hash of the bundle content.
- **E5, shared diff parser:** the studio and the runner use one diff parser. Visible effect: grounding no longer counts a phantom line past the end of a diff.
- **A1, OpenRouter only (AC-126, AC-127):** only agents whose provider is OpenRouter can be exported.
- **A2, one workflow per agent (AC-99, AC-100, AC-101, AC-110, AC-128 to AC-133):** each agent gets `.github/workflows/devdigest-review-<slug>.yml`, named "DevDigest review: <agent name>", with job and check `devdigest-<slug>`. Several agents can be installed in one repository; the runner and the memory file are shared, manifests are per agent, and the runner reads only the manifest of the agent named in its workflow. Installing the same agent again is the update path; a slug used by a different agent is refused. The shared runner keeps accepting every manifest version it accepted before.
- **D9, workflow edit rules (AC-124, AC-125):** edits that break a security rule are reported on Preview, block Install and are re-checked by the server.
- **D12, installation state (AC-114, AC-116 to AC-119):** an installation is pending until its install PR is merged and "PR closed" when it is closed without merging; a pending installation is checked only for its PR state, so the install PR's own run is never shown. Remove deletes only the studio's record.
- **Slug (AC-134):** derived from the agent name and fixed in the installation.
- **Re-runs (AC-74, AC-137):** every attempt is stored and shown.
- **Retention (AC-138):** no retention limit.
- **Polling (AC-115, AC-116):** only while a studio browser tab is open.
- **Target repository (AC-9, AC-121):** picked on the Target step from repositories connected in the studio, prefilled from an installation row or Update CI config.
- **Memory cap (AC-122):** the highest-confidence entries are kept.
- **Artifact content (AC-108):** the artifact carries the individual findings (file, lines, severity, title, category).
- **Runner bundle scan (AC-123):** only known prefixes and PEM blocks.
- **Outdated and Update (AC-71, AC-120):** memory changes do not mark installations outdated; Update regenerates the workflow and warns that manual edits are lost.
- **Action SHAs (AC-38):** the full commit SHAs of the first-party actions are verified at implementation time.
- **Badge count (AC-139):** "Active in N repos" counts only active installations.
- **Zip install state (AC-140):** a zip install has no PR, so its installation is active immediately; its runs appear once the files reach the default branch.
- **Runs of a removed installation (AC-141):** stay on CI Runs.
- **Shared skill files (AC-142):** if two agents in one repository would export the same skill path with different skill versions, the install is refused naming the other agent and the skill.
- **References to removed criteria (AC-143, AC-144):** AC-5 and AC-76 are replaced so that they refer to AC-113 and AC-111 instead of the removed AC-80 and AC-75.

## Open questions

- [NEEDS CLARIFICATION] How do the existing CI installation and CI run storage relate to agent runs with source `ci`? The spec fixes only the behaviour; the plan decides storage.

## Changelog

- 2026-12-19: Amended after the merged runner package and the user's decisions E1 to E5, A1, A2, D9, D12 and the closed open questions: runner exit semantics, workflow fork and base guards, failure notices and run statuses, runner bundle build and version, OpenRouter-only export, one workflow per agent with shared runner and memory, workflow edit rules, installation states and Remove, polling scope, memory cap order, artifact findings, re-run attempts and retention (AC-99 to AC-138 added; AC-3, AC-11, AC-17, AC-18, AC-55, AC-56, AC-57, AC-61, AC-65, AC-66, AC-67, AC-68, AC-69, AC-72, AC-75, AC-80 removed).
- 2026-12-19: Accepted recommendations for the remaining open questions: badge counts only active installations, zip installs are active immediately, runs of a removed installation are kept, conflicting shared skill versions refuse the install; replaced criteria that referred to removed ones (AC-139 to AC-144 added; AC-2, AC-5, AC-76 removed). AC-111, added in the previous unapproved amendment, now cites AC-144 instead of AC-76.
