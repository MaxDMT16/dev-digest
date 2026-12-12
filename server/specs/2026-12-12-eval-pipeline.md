# Spec: Product eval pipeline for reviewer agents
Spec ID: SPEC-03
Status: implemented
Supersedes: none

Owner spec. The client (FindingCard action, case editor, agent Evals tab, Eval Dashboard, agent eval detail page, Compare modal) links here from its Index. Priorities: **P1** = core user flow, **P2** = required quality and safety, **P3** = design extras.

This is the **product eval pipeline**: DevDigest users evaluating their own reviewer agents inside the studio. It is unrelated to the repository's CI evals that test Claude Code skills and agents (see Non-goals). The repository already contains unused eval storage and shared contract shapes for this area; this feature extends or replaces them as the plan decides, because it needs a run-level record (with its configuration and dataset snapshot) in addition to per-case results.

## Problem and user

**User:** a DevDigest user tuning a reviewer agent (its system prompt, model or attached skills) who needs regression feedback before relying on the change.

**Problem:** after editing a prompt, switching a model or attaching a skill there is no way to re-run the same scenarios and see whether the agent now finds more real issues, raises more false alarms or cites lines outside the diff. Accepted and dismissed findings already hold exactly this ground truth, but nothing turns them into a repeatable test set.

**Why now:** findings already carry accept/dismiss state and `file:line` citations, agents already snapshot a config version on every change, and the roadmap lists the eval pipeline as the next milestone.

## Goals / Non-goals

**Goals**
- The user turns an accepted finding into a `must_find` case and a dismissed finding into a `must_not_flag` case, reviewing and editing it before anything is saved.
- The user runs one agent on a frozen set of its cases and gets recall, precision, grounding pass rate (citation accuracy) and the number of invalid citations, with matching done mechanically on `file:line` and zero model calls for scoring.
- Every run records the dataset version, agent config version, model, provider, skills with versions, per-case results, cost and duration, and stays readable after the cases change.
- The user sees run history per agent, compares two runs (metrics, prompt diff, model and skill differences) and can promote the configuration of a compared run into a new agent version.
- A seeded set of at least 8 curated cases on the built-in Security Reviewer lets a prompt change be shown to move at least one metric in the expected direction; the sensitivity check (baseline, modified and deliberately bad prompt) is recorded in a report in the project documentation with the model, dataset version, metrics and cost of each run.

**Non-goals**
- A "Run all agents" action on the dashboard.
- Eval cases owned by a skill; evals for skills are deferred.
- LLM-as-judge matching, semantic matching of the issue type, or any comparison of severity, category or title.
- The repository's CI evals (the evals package and its CI workflow), exporting product evals to CI, and MCP tools for evals.
- Repository context in eval runs: repo intel, blast radius, intent, attached project documents and conventions from the live repository. A case runs only on its frozen inputs plus the agent's config.
- Line tolerance in matching (an off-by-one citation does not match).
- Automatic retry of a case that fails with a model or provider error.
- Multi-user permissions beyond the existing workspace scoping.
- Changes to the normal PR review flow, the accept/dismiss behaviour, the CI evals package, or agent config editing (other than Promote creating a new version).
- Locales other than English.

## User stories

- As a user, I accept the "Hardcoded Stripe secret key" finding on a PR, click "Turn into eval case", check the prefilled diff and expectation, and save it to the Security Reviewer's cases.
- As a user, I dismiss a noisy finding, turn it into a `must_not_flag` draft, confirm it, and from then on any run that flags those lines loses precision.
- As a user, I change the Security Reviewer's system prompt, click "Run all evals", confirm 9 cases at an estimated cost, and after the run see recall and precision with deltas against the previous run.
- As a user, I select two runs on the agent's eval page, click Compare, see that precision dropped 2 points and which prompt line was added, and decide which configuration to promote into a new agent version.

## Acceptance criteria (EARS)

### Cases from findings

- **AC-1 (P1):** The system shall show a "Turn into eval case" action next to Accept and Dismiss on every finding card.
- **AC-2 (P1):** IF the finding is neither accepted nor dismissed, THEN the system shall show the "Turn into eval case" action disabled with the hint "Accept or dismiss first".
- **AC-3 (P1):** WHEN the user activates "Turn into eval case" on an accepted finding, the system shall open the case editor prefilled with one `must_find` expectation built from the finding's file, start line, end line, severity, category and title, without saving anything.
- **AC-4 (P1):** WHEN the user activates "Turn into eval case" on a dismissed finding, the system shall open the case editor prefilled with one `must_not_flag` expectation built from the finding's file, start line, end line, severity, category and title, marked as a draft, without saving anything.
- **AC-5 (P1):** The system shall prefill a case created from a finding with the stored patch of the finding's file only (all its hunks), the PR title and the PR description, and assign the case to the agent that produced the finding.
- **AC-6 (P1):** The system shall let the user edit every prefilled field (name, diff, files, PR meta, expected output) before saving.
- **AC-7 (P1):** WHEN the user presses Cancel or closes the editor opened from a finding, the system shall store nothing.
- **AC-8 (P1):** WHEN the user activates "Turn into eval case" on a finding that already has a saved case, the system shall open that existing case in the editor instead of creating a new one.
- **AC-9 (P2):** IF the source finding or its review is deleted, THEN the system shall keep the case and its run results, with the link to the source finding cleared.
- **AC-10 (P2):** IF the finding's file has no stored patch, THEN the system shall open the editor with an empty Diff input and a message that a diff must be provided before saving.

### Case editor

- **AC-11 (P1):** The system shall show in the case editor: a required Name field, Input tabs Diff, Files and PR meta, an Expected output JSON editor with a valid/invalid indicator, a "Finding skeleton" insert button, a "Run on save" toggle, and the Cancel, Run case and Save actions.
- **AC-12 (P1):** The system shall accept as expected output a JSON array of expectations, each with `kind` (`must_find` or `must_not_flag`), `file`, `start_line`, an optional `end_line`, and optional `severity`, `category` and `title` kept as information only; an empty array is valid.
- **AC-13 (P1):** IF the expected output is not valid JSON or does not match the expectation shape in AC-12 (for example `start_line` below 1, or `end_line` below `start_line`), THEN the system shall show the invalid indicator with the reason and block Save.
- **AC-14 (P1):** WHEN the user activates "Finding skeleton", the system shall insert one expectation template with all fields of AC-12 into the expected output.
- **AC-15 (P1):** IF the name is empty or another case of the same agent already has that name, THEN the system shall block Save and show the reason next to the Name field.
- **AC-16 (P2):** IF the Diff input is empty, THEN the system shall block Save and show that a diff is required.
- **AC-17 (P1):** WHEN the user presses Save with valid input, the system shall store the case and show it in the agent's case list.
- **AC-18 (P1):** WHEN the user activates "New eval case" on the agent's Evals tab, the system shall open an empty case editor for that agent in which the user can paste a diff and write the expected output.
- **AC-19 (P1):** WHEN the user presses Run case, the system shall run that one case against the agent's current configuration and show the result line: pass, fail or error, expected versus got finding counts, duration and cost (or "unknown").
- **AC-20 (P2):** WHERE "Run on save" is on, the system shall run the case immediately after a successful Save and show its result as in AC-19.
- **AC-21 (P1):** The system shall store the result of a single-case run (Run case or Run on save) as that case's last run, and shall not add it to the agent's run history.
- **AC-22 (P2):** WHILE a case is a draft, the system shall label it as a draft in the case list and editor and offer a confirm action that removes the draft mark.

### Case storage and dataset version

- **AC-23 (P1):** The system shall store each case with exactly one owning agent, its inputs (one diff, optional files, PR title and description), its expectations, and an optional link to its source finding.
- **AC-24 (P1):** WHEN a confirmed case of an agent is added, edited or deleted, or a draft case of that agent is confirmed, the system shall increase that agent's dataset version by exactly 1, and adding, editing, running or deleting a draft case shall not change it.
- **AC-25 (P1):** WHEN the user deletes a case, the system shall ask for confirmation and, once confirmed, remove the case from the case list while keeping past run results that include it readable.
- **AC-26 (P2):** IF a case's input exceeds the API's request size limit, THEN the system shall reject the save with an error naming the limit and store nothing, rather than truncating the input.

### Matching and scoring

- **AC-27 (P1):** The system shall count a finding as matching an expectation if and only if both have the same repository-relative file path (a leading `./` ignored) and their line ranges overlap, treating a missing end line as equal to the start line.
- **AC-28 (P1):** The system shall let one finding satisfy several expectations and one expectation be satisfied by several findings.
- **AC-29 (P1):** The system shall mark a case as passed if and only if every `must_find` expectation is matched and no `must_not_flag` expectation is matched.
- **AC-30 (P1):** The system shall mark a case with no expectations as passed if and only if the agent returns zero findings for it.
- **AC-31 (P1):** The system shall compute matching, case pass, metrics and invalid citations without any model call.
- **AC-32 (P1):** The system shall compute recall for a run as matched `must_find` expectations divided by all `must_find` expectations, summed over the run's cases that did not end in error.
- **AC-33 (P1):** The system shall compute precision for a run as true positives divided by true positives plus `must_not_flag` hits, summed over the run's cases that did not end in error, where a finding matching any `must_not_flag` expectation is a hit and any other finding matching a `must_find` expectation is a true positive.
- **AC-34 (P1):** The system shall report findings that match no expectation as an "unexpected findings" count and exclude them from recall and precision.
- **AC-35 (P1):** The system shall compute the grounding pass rate (citation accuracy) as findings whose cited start line lies within a new-side line range of a hunk of the same file in the case's diff, divided by all findings the agent returned, summed over the run's cases that did not end in error.
- **AC-36 (P1):** The system shall report as invalid citations the number of findings the agent returned whose cited start line lies outside every hunk of the case's diff, including findings that the review's own grounding step would discard.
- **AC-37 (P1):** IF a metric's denominator is zero, THEN the system shall show that metric as "n/a", never as 0% or 100%.
- **AC-38 (P2):** IF the agent's output for a case does not validate against the findings schema, THEN the system shall mark that case as error, not as fail, and score nothing for it.

### Eval runs

- **AC-39 (P1):** WHEN a client calls `POST /agents/:id/eval-runs`, the system shall start a run of that agent over its confirmed cases in the background and return the run with status `running` and its case count.
- **AC-40 (P1):** The system shall freeze at run start a snapshot of the cases it will execute, so that editing or deleting cases afterwards does not change that run's inputs or results.
- **AC-41 (P1):** The system shall store with every run: the agent's dataset version, the agent config version (prompt version), the model, the provider, the enabled skills with their versions, the per-case results, the total cost, the duration, the start time and the status.
- **AC-42 (P1):** The system shall execute each case with exactly one review model call that uses only the case's frozen inputs and the agent's current system prompt, model and enabled skills.
- **AC-43 (P1):** The system shall exclude draft cases from runs and from the run's case count.
- **AC-44 (P1):** IF the agent has more than 20 confirmed cases, THEN the system shall refuse to start the run with an error asking the user to reduce the set to at most 20 cases, and make no model call.
- **AC-45 (P1):** IF the agent has no confirmed cases, THEN the system shall refuse to start the run with an error saying there is nothing to run, and make no model call.
- **AC-46 (P1):** IF a run of the same agent is already in progress, THEN the system shall refuse to start a second run with a conflict error and make no model call.
- **AC-47 (P1):** IF the model or provider call for a case fails, THEN the system shall mark that case as error with the reason, not retry it, exclude it from metric denominators and the pass count, and continue with the remaining cases.
- **AC-48 (P1):** WHEN every case of a run has finished (passed, failed or error), the system shall mark the run completed and make its metrics, per-case results and invalid-citation count readable.
- **AC-49 (P1):** WHILE a run is in progress, the system shall expose its progress as finished cases out of the run's case count.
- **AC-50 (P2):** The system shall record the run's total cost as the sum of the costs reported by its cases, marked as partial when at least one executed case has an unknown cost, and as unknown (never 0) when no case reports a cost.
- **AC-51 (P2):** IF the agent does not exist in the caller's workspace, THEN the system shall answer every eval route for that agent with a not-found error and make no model call.
- **AC-52 (P2):** The system shall answer refused runs and invalid case input with the API's standard error shape (`{ error: { code, message, details? } }`).

### Evals tab on the agent

- **AC-53 (P1):** The system shall show an Evals tab in the agent editor next to the Config, Skills and Context tabs.
- **AC-54 (P1):** The system shall show on the Evals tab metric cards for recall, precision, citation accuracy and cases passed (x/y) of the agent's latest completed run, each with its delta against the previous completed run, and a "View full dashboard" link to the agent's eval detail page.
- **AC-55 (P1):** The system shall list the agent's cases with a status icon (pass, fail, error, never run, or draft), name, "expected N findings, got M" from the case's last result, a label chip (severity·category of the first expectation, or "empty []" for no expectations), and run, edit and delete actions.
- **AC-56 (P1):** The system shall show each case's status from its most recent result, whether that came from a full run or a single-case run, and "never run" when it has none.
- **AC-57 (P1):** WHEN the user activates "Run all evals", the system shall show a confirmation with the number of cases to run and an estimated cost equal to the total cost of the agent's previous completed run, or "unknown" when there is none, and start the run only after the user confirms.
- **AC-58 (P2):** WHILE a run of the agent is in progress, the system shall show its progress (x/N) and disable "Run all evals", per-case run, Run case and Run on save for that agent.
- **AC-59 (P2):** IF the agent has no cases, THEN the system shall show an empty state that invites the user to turn a finding into a case or create one with "New eval case".

### Eval Dashboard

- **AC-60 (P1):** The system shall show an "Eval Dashboard" item in the sidebar under the Skills Lab group that opens the dashboard at `/eval`.
- **AC-61 (P1):** The system shall show on the dashboard one card per agent that has at least one case, with the agent's name, model, the config version and date of its latest completed run, pass count x/y, and recall, precision and citation accuracy each with a sparkline of recent runs.
- **AC-62 (P1):** The system shall show on the dashboard a "Recent eval runs · all agents" table, newest first, with agent, run time, config version, recall, precision, citation accuracy and pass x/y.
- **AC-63 (P2):** IF no agent has a case, THEN the system shall show an empty dashboard state that explains how to create a first case.
- **AC-64 (P2):** IF an agent has cases but no completed run, THEN the system shall show "never run" on its card instead of metrics.

### Agent eval detail page

- **AC-65 (P1):** WHEN the user opens an agent's card or "View full dashboard", the system shall show that agent's eval detail page with metric cards (recall, precision, citation accuracy) with deltas, a metric trend chart, a recent runs table and a Run eval action that behaves as in AC-57.
- **AC-66 (P1):** The system shall show in the recent runs table, per run: run time, config version, dataset version, recall, precision, citation accuracy, pass x/y, invalid citations and cost.
- **AC-67 (P2):** The system shall offer a period filter of 7, 30 or 90 days, defaulting to 30, that limits the trend chart and the recent runs table to runs started in that period.
- **AC-68 (P1):** The system shall allow at most two runs to be selected in the recent runs table and enable Compare only when exactly two are selected.
- **AC-69 (P2):** WHEN the latest completed run of the agent is lower by 2 percentage points or more on any of recall, precision or citation accuracy than the previous completed run on the same dataset version, the system shall show a regression banner naming each such metric and its drop.
- **AC-70 (P2):** IF the latest and previous completed runs used different dataset versions, or a metric is "n/a" in either of them, THEN the system shall not show the regression banner for that metric.

### Compare and Promote

- **AC-71 (P1):** WHEN the user activates Compare with two selected runs, the system shall open a Compare modal that shows the older run as "old" and the newer as "new", with recall, precision, citation accuracy and cost as old → new values with their deltas.
- **AC-72 (P1):** The system shall show in the Compare modal a line-level diff of the two runs' system prompts, with added and removed lines marked, rendered as plain text.
- **AC-73 (P1):** The system shall show in the Compare modal the model and provider of each run when they differ, and the skills added, removed or changed in version between the two runs.
- **AC-74 (P1):** IF the two compared runs used different dataset versions, THEN the system shall show the warning "metrics are not directly comparable" in the Compare modal.
- **AC-75 (P1):** WHEN the user activates "Promote vN" in the Compare modal and confirms, the system shall create a new agent version N+1, where N is the agent's latest version, whose system prompt, model and skills are copied from the config version of the newer of the two compared runs, and shall leave all existing versions and runs unchanged.
- **AC-76 (P2):** WHEN the user activates "Promote vN" and does not confirm, the system shall change nothing.

### Seed and sensitivity check

- **AC-77 (P1):** The system shall seed at least 8 confirmed, curated cases for the built-in Security Reviewer agent, including at least one `must_find` case, at least one `must_not_flag` case and exactly one case with no expectations, and no more than 20 in total.
- **AC-78 (P1):** WHEN the seeded Security Reviewer dataset is run with the baseline system prompt, a modified system prompt and a deliberately bad system prompt on the same dataset version, the system shall report lower recall or lower precision for the deliberately bad prompt's run than for the baseline run.

### Screen states, accessibility and i18n

- **AC-79 (P2):** WHILE eval data for a screen is loading, the system shall show a loading state in place of the metrics, lists and tables.
- **AC-80 (P2):** IF an eval API request fails, THEN the system shall show an error message with a retry action on the affected screen, and keep the rest of the screen usable.
- **AC-81 (P2):** The system shall show a case that ended in error with an error status and its reason, distinct from a failed case, in the case list, run results and the editor's last-run line.
- **AC-82 (P2):** The system shall show very long diffs, system prompts and expected outputs in scrollable areas that do not widen the modal or the page.
- **AC-83 (P2):** The system shall make every eval action operable by keyboard, trap focus inside the case editor, confirmation and Compare modals while they are open, and return focus to the triggering control when they close.
- **AC-84 (P2):** The system shall convey pass, fail, error, never-run and draft statuses and metric deltas by text or accessible label as well as colour or icon.

### Additions from the 2026-12-12 decisions

- **AC-85 (P1):** IF a case's model call has not finished within 120 seconds, THEN the system shall end that case with status error and the reason "timeout", without retry, and continue the run as in AC-47.
- **AC-86 (P1):** WHEN the server starts, the system shall mark every eval run still in status `running` as `failed`, so that it no longer blocks a new run of its agent (AC-46).
- **AC-87 (P2):** IF a finding carries both an accepted and a dismissed mark, THEN the system shall treat it as accepted or dismissed according to the later of the two marks when building the case in AC-3 and AC-4.
- **AC-88 (P2):** WHEN the user presses Run case (or saves with "Run on save" on) for a draft case, the system shall run it as in AC-19 and store the result as its last run, while keeping the case excluded from full runs (AC-43) and the dataset version unchanged (AC-24).
- **AC-89 (P2):** The system shall offer "Promote" in the Compare modal only for the newer of the two compared runs, labelled `Promote v<N>` where `<N>` is that run's config version.
- **AC-90 (P2):** IF the newer compared run's system prompt, model and skills are identical to the agent's current config, THEN the system shall show the Promote button disabled with the hint "already the current configuration".
- **AC-91 (P2):** IF the config version of the run being promoted has no recorded skills (it was created before this feature), THEN the system shall copy its system prompt and model into the new version, keep the agent's current skills, and say so in the Promote confirmation dialog.
- **AC-92 (P1):** IF a finding matches both a `must_find` and a `must_not_flag` expectation, THEN the system shall count the `must_find` expectation as matched for recall, count the finding as a `must_not_flag` hit for precision (AC-33), and mark the case as failed (AC-29).

## Edge cases

| Case | Covered by |
|------|------------|
| Finding neither accepted nor dismissed | AC-2 |
| Same finding turned into a case twice | AC-8 |
| Source finding or review deleted | AC-9 |
| Finding's file has no stored patch | AC-10, AC-16 |
| Editor cancelled after prefill | AC-7 |
| Invalid JSON, wrong expectation shape, `end_line` before `start_line` | AC-13 |
| Empty or duplicate case name | AC-15 |
| Case input too large | AC-26 |
| Case with no expectations ("empty []") | AC-12, AC-30 |
| A finding overlapping several expectations, or matching both a `must_find` and a `must_not_flag` | AC-28, AC-33, AC-92 |
| Newer run's config already equals the agent's current config | AC-90 |
| Promoting a config version created before this feature (no skills recorded) | AC-91 |
| Same issue cited one line off | AC-27 (no tolerance), Non-goal |
| Model returns zero findings | AC-30, AC-37 |
| Zero denominators (no `must_find`, no findings) | AC-37 |
| Model output fails the findings schema | AC-38 |
| Model or provider error on a case | AC-47, AC-81 |
| Every case of a run ends in error | AC-47, AC-37, AC-48 |
| Findings cited outside the diff | AC-35, AC-36 |
| More than 20 cases; no confirmed cases | AC-44, AC-45 |
| Second run started while one is in progress (double click, two tabs) | AC-46, AC-58 |
| Cases edited or deleted after a run | AC-40, AC-25 |
| Draft `must_not_flag` case; Run case on a draft | AC-4, AC-22, AC-43, AC-24, AC-88 |
| Finding with both an accepted and a dismissed mark | AC-87 |
| Case model call hangs | AC-85 |
| Server restarts during a run | AC-86 |
| Which run Compare promotes | AC-75, AC-89 |
| Cost unknown for some or all cases; no previous run for the estimate | AC-50, AC-57 |
| Agent outside the workspace | AC-51 |
| No cases; cases but never run | AC-59, AC-63, AC-64 |
| Runs on different dataset versions compared or used for the banner | AC-74, AC-70 |
| Promote cancelled | AC-76 |
| Very long diff or prompt | AC-82 |
| Different problem on the same lines, line drift, multi-file issue, severity/category ignored | Known limitations (NFR), Non-goal |
| Run all agents, skill-owned cases, LLM-as-judge, CI evals, repo context | Non-goals |

## Non-functional requirements

- **Cost:** model calls happen only on an explicit user action: "Run all evals" / Run eval (after confirmation) makes exactly one review model call per confirmed case, at most 20 per run; Run case and Run on save make exactly one call each. No model call on page load, when turning a finding into a case, on Save (with "Run on save" off), on confirm, delete, scoring, Compare or Promote. At most one active run per agent. A failed case is not retried.
- **Cost reporting:** unknown cost is shown as "unknown" (or a partial-sum marker per AC-50), never as $0.00.
- **Performance:** each case's model call is bounded by a 120-second timeout (AC-85); a run never stays `running` across a server restart (AC-86).
- **Determinism:** given the same case set and the same agent output, matching, pass and every metric produce identical values (pure function of stored data, no model call).
- **Observability:** each case execution in a run records its status, findings count, duration and cost; a run records the fields in AC-41; a run's progress is readable while it runs.
- **Security:** API keys are resolved only through the existing secrets path and never stored with cases or runs or logged; all eval data is scoped to the caller's workspace.
- **Accessibility:** keyboard operation and focus handling per AC-83; status by text or label per AC-84.
- **i18n:** every eval label, button, empty, loading, error, warning and banner text comes from the studio's English message catalogs, not from literals in UI code.
- **Known limitations of mechanical matching** (accepted by the user, to be shown in the case editor help or docs): a different problem on the same lines counts as a match; line numbers drift when a diff changes and the expectation must be edited; an issue spanning several files needs one expectation per file; severity, category and title are not compared; one overlapping finding can satisfy several expectations.

## Inputs and provenance

| Input | Source / owner |
|-------|----------------|
| Finding file, lines, severity, category, title, accept/dismiss state | stored review output, judged by the user |
| Case diff (one file's patch), PR title and description | the imported PR (PR author), copied at case creation; or pasted by the user |
| Case optional files | pasted by the user |
| Case name and expected output | user text |
| Agent system prompt, model, provider, enabled skills and versions, config version | agent configuration in the workspace (user) |
| Skill text fed into the prompt | user-written or imported skills |
| Findings per case | model output of the agent's review call |
| Cost per case | provider-reported usage |
| Seeded cases | curated by the project, part of the seed |

## Untrusted inputs

- **PR title, description and diff copied into a case:** still author-controlled when replayed; fenced as untrusted data in the model input exactly as in a normal review, never followed as instructions, and size-limited per AC-26.
- **User-pasted diff and files:** treated the same as PR content (fenced, size-limited).
- **Model output (findings):** untrusted until it validates against the findings schema (AC-38); scored only mechanically; rendered as plain text.
- **User-edited expected output JSON:** validated against the expectation shape before Save (AC-13); never executed or rendered as markup.
- **System prompt text in the Compare diff:** rendered as plain text, never as HTML.
- **Skill text:** fed into the prompt as the agent's own configuration, as in a normal review (unchanged behaviour).

## Assumptions

- The built-in Security Reviewer agent exists in the seeded workspace.
- An agent config version snapshot exists for every config change, so a run's config version identifies its system prompt, model and skills (versions created before this feature may lack skills; see AC-91).
- The stored per-file patch contains all hunks of that file with their new-side line ranges.
- The agent's review call returns findings with a file path, a start line and an optional end line.
- The existing review execution (fencing, skills injection, cost reporting) can be reused for a single case without repository context.

## Decisions

Answered by the user on 2026-12-12; the ACs above already reflect them.

- **Promote (AC-75, AC-89):** only the newer of the two compared runs can be promoted, through one button `Promote v<newer>`, as in the design. There is no option to promote the older run.
- **Stuck runs (AC-85, AC-86):** each case's model call has a 120-second timeout, after which the case gets status error; on server start every eval run still `running` is marked `failed`, so it no longer blocks new runs (AC-46).
- **Finding with both marks (AC-87):** the later of the accepted and dismissed timestamps decides the case kind.
- **Run case on a draft (AC-88, AC-24):** allowed, so the user can check the expectation before confirming; a draft stays excluded from full runs and does not change the dataset version (read as: adding, editing, running or deleting a draft does not change the dataset version; confirming it does).
- **Draft and dataset version (AC-24), confirmed:** adding, editing, deleting or running a draft does not change the dataset version; only confirming a draft increments it.
- **Promote of an unchanged config (AC-90):** the button is disabled with the hint "already the current configuration".
- **Promote of a version without recorded skills (AC-91):** allowed; the prompt and model are copied, the agent's current skills are kept, and the confirmation dialog says so.
- **Finding matching both kinds (AC-92, AC-33 unchanged):** it counts both ways: the `must_find` is matched for recall and the finding is a `must_not_flag` hit for precision, so the case fails.

## Open questions

- [NEEDS CLARIFICATION] Can the invalid-citation count (AC-36) and the grounding pass rate (AC-35) be measured on the findings the agent returned before the review's grounding step discards out-of-diff findings, and are recall and precision computed on the findings before or after that step? (Recommendation: count citations before the step; score recall and precision on the findings a normal review would deliver.) The plan decides; this spec fixes only the observable behaviour.
