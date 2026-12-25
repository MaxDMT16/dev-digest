# Spec: Multi-Agent Review
Spec ID: SPEC-05
Status: approved
Supersedes: none

Owner spec. The client (PR-page agent picker, Multi-Agent Review section with Configure run, results in Columns and Tabs modes, the "Where agents disagree" block, trace drawer additions) and reviewer-core (per-call usage and grounding-gate rejections exposed to the server) link here from their Index. Priorities: **P1** = core user flow, **P2** = required quality and safety, **P3** = design extras.

reviewer-core note: the engine's findings, score and grounding decisions do not change; it only exposes data it already computes (per-call usage, findings rejected by the grounding gate) so the server can store them in the trace. reviewer-core has two consumers: the server (the studio) and the CI runner (`agent-runner`), which bundles the engine and runs a review inside a target repository's CI. Both use reviewer-core as source, so the change reaches both: the server behaviour described in "Run trace additions" depends on it, and the CI runner only gains optional data it may ignore (AC-92).

## Problem and user

**User:** a DevDigest user reviewing a pull request with several reviewer agents (for example Security, Performance, Junior Mentor, Customer-Facing) who wants one combined picture instead of one agent at a time.

**Problem:** today the PR page can start one agent or "all" enabled agents, and the agents of a batch run one after another. Their results are separate reviews with no link between them: the user cannot see them side by side, cannot tell where agents agree or disagree on the same code location, and cannot see how much the whole set cost. The run trace shows totals only, so it does not explain which prompt parts used the tokens, what each model call cost, or which findings the grounding gate rejected and why.

**Why now:** the storage for a grouped multi-agent run and its shared contract shape already exist but are unused; per-run trace, live log and cost data already exist and can be reused; and comparing agents is the base for later per-agent statistics.

## Goals / Non-goals

**Goals**
- The user selects 2 to 5 enabled agents for one PR, sees a time and cost estimate from past runs before starting, and starts them as one multi-agent run whose agents run in parallel.
- Each agent's status, duration and cost is visible and updates while the run is in progress; one agent's failure or cancellation never cancels or hides the others' results.
- The user compares results in two modes (Columns, Tabs + detail) and sees a "Where agents disagree" view that groups findings of different agents on the same code location by a deterministic rule with no model call, while every original finding, its text and its agent stay available.
- The trace of every review run explains prompt-block token counts (estimates), per-model-call tokens, cost and duration, and findings rejected by the grounding gate with reasons.
- A seeded multi-agent run on the demo PR lets the results screens be checked without any model call.

**Non-goals**
- An LLM-generated explanation of why an agent did not flag something (the design's "Not a security concern" text); the view shows only "did not flag".
- LLM-based or semantic clustering of findings beyond the deterministic rule in AC-85.
- Reply to author; implementing Learn or Memory (Learn is shown disabled, AC-55).
- The Compose Review drawer (curating findings before publishing).
- An MCP tool for multi-agent runs.
- Any change to directories or components named `ci/` or `agent-runner/`.
- A group-level "cancel all" action; per-agent cancel through the existing run cancel is the only cancel.
- Storing an icon or colour on agents; an agent's visual identity is derived (AC-31).
- Per-Agent Stats screens (the data keeps attribution for them, AC-14).
- A new per-agent time limit for model calls.
- Locales other than English.

## User stories

- As a user on PR #482, I open "Run Review", tick Security Reviewer and Performance Reviewer (each showing about 6 s), press "Run multi-agent review (2)" and land on the results page where both columns show "running" and then their scores.
- As a user, I open Multi-Agent Review in the sidebar, pick PR #482, see each agent's last summary with "8.2s · $0.06", select four agents, check "≈ 8.2s · $0.20 · parallel fan-out" and start the run.
- As a user, I switch on "Show only conflicts" and see that Security flagged a magic number as a WARNING, Performance flagged it as a SUGGESTION and Junior Mentor did not flag it.
- As a user, I open "View trace" for the Security column and see that the diff block took most of the estimated tokens, that the second model call cost $0.03, and that two findings were rejected because their lines were outside the diff.

## Acceptance criteria (EARS)

### Starting a multi-agent run (API boundary)

- **AC-1 (P1):** WHEN a client asks to start a multi-agent run for a PR with a list of 2 to 5 distinct agent ids, the system shall create one multi-agent run for that PR, start one review run per listed agent, and respond immediately with the multi-agent run id and, per agent, its run id, agent id and agent name.
- **AC-2 (P1):** The system shall start all agent runs of one multi-agent run concurrently, so that no agent waits for another agent of the same multi-agent run to finish.
- **AC-3 (P1):** IF the list has fewer than 2 or more than 5 agent ids, THEN the system shall reject the request with a validation error naming the allowed range, create nothing and make no model call.
- **AC-4 (P1):** IF the list contains an unknown id, an id of an agent outside the caller's workspace, a duplicate id or the id of a disabled agent, THEN the system shall reject the request with a validation error naming the offending ids, create nothing and make no model call.
- **AC-5 (P1):** IF the PR does not exist in the caller's workspace, THEN the system shall answer with a not-found error and make no model call.
- **AC-6 (P1):** IF a multi-agent run of the same PR is active, THEN the system shall refuse to start another one with a conflict error that explains the reason and carries the id of the active multi-agent run, create nothing and make no model call.
- **AC-7 (P2):** IF two start requests for the same PR arrive at the same time, THEN the system shall accept at most one of them and refuse the other as in AC-6.
- **AC-8 (P2):** The system shall apply the existing rate limit on starting reviews to multi-agent run start requests.
- **AC-9 (P2):** The system shall answer rejected and refused start requests with the API's standard error shape (`{ error: { code, message, details? } }`).
- **AC-10 (P1):** The system shall keep the existing single-agent and all-agents review start requests working with their current request and response shapes.

### Multi-agent run lifecycle and data

- **AC-11 (P1):** The system shall treat a multi-agent run as active while at least one of its agent runs has status `running`, and as finished once every one of its agent runs has ended (`done`, `failed` or `cancelled`).
- **AC-12 (P1):** The system shall link every agent run started by a multi-agent run to exactly that one multi-agent run, and shall link no single-agent run to any multi-agent run.
- **AC-13 (P1):** IF one agent run of a multi-agent run fails or is cancelled, THEN the system shall let the other agent runs continue and keep their status, findings, score, duration and cost.
- **AC-14 (P1):** The system shall keep every finding of a multi-agent run attributable to its agent and its agent run, with its original title, rationale, severity, category, file, lines, confidence and suggested fix unchanged by grouping.
- **AC-15 (P1):** IF the PR diff cannot be loaded when the multi-agent run starts, THEN the system shall mark every agent run of that multi-agent run as `failed` with the reason, so the multi-agent run becomes finished.
- **AC-16 (P1):** WHEN the server starts, the system shall treat every multi-agent run whose agent runs were still `running` as finished, once those agent runs are marked `failed` by the existing startup rule, so it no longer blocks a new start (AC-6).
- **AC-17 (P2):** WHEN the user cancels an agent run of a multi-agent run through the existing per-run cancel, the system shall mark only that agent run `cancelled` and leave the other agent runs running.
- **AC-18 (P1):** The system shall make readable, for a multi-agent run: its PR (number and title), start time, its agents with per-agent run id, status, error reason when failed, duration, cost, score, findings count and review summary, and the totals of AC-19 and AC-20.
- **AC-19 (P1):** The system shall compute a finished multi-agent run's total time as the wall-clock time from its start until its last agent run ended, and while it is active shall expose the elapsed time marked as in progress.
- **AC-20 (P1):** The system shall compute a multi-agent run's total cost as the sum of its agent runs' known costs, marked as partial when at least one agent run's cost is unknown, and as unknown (never 0) when no agent run has a known cost.
- **AC-21 (P1):** The system shall list the 10 most recent multi-agent runs of the workspace, newest first, each with its PR, agents, status, total time and total cost.
- **AC-22 (P1):** The system shall expose, per PR, its latest multi-agent run, or none when the PR has never had one.
- **AC-23 (P2):** IF a requested multi-agent run does not exist in the caller's workspace, THEN the system shall answer with a not-found error.

### Pre-run estimate

- ~~**AC-24 (P1):** The system shall estimate each agent's duration and cost for a PR as the duration and cost of that agent's latest `done` run on that PR, and shall show that run's review summary under the agent name.~~ Removed 2026-12-19: the estimate uses studio runs only, not CI runs; replaced by AC-93.
- **AC-93 (P1):** The system shall estimate each agent's duration and cost for a PR as the duration and cost of that agent's latest `done` run started from the studio (not from CI) on that PR, and shall show that run's review summary under the agent name.
- ~~**AC-25 (P1):** IF an agent has no `done` run on the PR, THEN the system shall show "—" for its duration and cost and the agent's description instead of a summary.~~ Removed 2026-12-19: the estimate uses studio runs only, not CI runs; replaced by AC-94.
- **AC-94 (P1):** IF an agent has no `done` studio run on the PR, THEN the system shall show "—" for its duration and cost and the agent's description instead of a summary.
- **AC-26 (P1):** The system shall estimate the total of a selection as time = the largest known per-agent duration and cost = the sum of known per-agent costs, shown as "≈ <time> · <cost> · parallel fan-out".
- **AC-27 (P1):** IF at least one selected agent has no known duration or no known cost, THEN the system shall mark the corresponding total as partial, and show "—" for a total with no known value at all.
- **AC-28 (P1):** The system shall compute every estimate from stored run data only, without any model call.

### PR-page agent picker

- ~~**AC-29 (P1):** WHEN the user opens "Run Review" on a PR page, the system shall show a "Pick agents to run" list with one checkbox row per enabled agent (name and duration estimate from AC-24 or "—"), a Clear action, a "Run multi-agent review (N)" button where N is the number selected, and a "Configure agents…" action.~~ Removed 2026-12-19: the picker offers two configure destinations; replaced by AC-82.
- **AC-82 (P1):** WHEN the user opens "Run Review" on a PR page, the system shall show a "Pick agents to run" list with one checkbox row per enabled agent (name and duration estimate from AC-93 or "—"), a Clear action, a "Run multi-agent review (N)" button where N is the number selected, an action that opens the Agents page, and an action that opens the Configure run page with this PR already selected.
- **AC-83 (P1):** WHEN the PR-page picker opens, the system shall show no agent selected.
- **AC-30 (P1):** IF no agent or more than 5 agents are selected in the PR-page picker, THEN the system shall disable the run button and, for more than 5, show the hint that at most 5 agents can run together.
- **AC-31 (P3):** The system shall give each agent a visual identity (colour and icon) derived deterministically from the agent, identical on every multi-agent screen and across reloads, without storing it on the agent.
- **AC-32 (P1):** WHEN the user starts a run with exactly 1 agent selected in the PR-page picker, the system shall start a single-agent review as today, stay on the PR page and show the Agent runs tab.
- **AC-33 (P1):** WHEN the user starts a run with 2 to 5 agents selected in the PR-page picker, the system shall start a multi-agent run with those agents and open its results page.
- **AC-34 (P1):** IF the start is refused because a multi-agent run of the PR is active, THEN the system shall show the explanation with a link to the active multi-agent run, in both the PR-page picker and Configure run.
- **AC-35 (P2):** IF the start fails for any other reason (validation, rate limit, network), THEN the system shall show the error message and keep the user's selection.
- **AC-36 (P2):** WHERE the PR has at least one multi-agent run, the system shall show on the PR page a link to its latest multi-agent run.
- **AC-37 (P2):** IF the workspace has no enabled agent, THEN the system shall show in the picker and in Configure run an empty state with a link to the Agents page instead of the agent list.

### Grouping findings across agents

- ~~**AC-38 (P1):** The system shall put two findings of different agents of the same multi-agent run into one location group if and only if they cite the same file (normalized repository-relative path, a leading `./` ignored), their line ranges overlap (a missing end line equals the start line), and the similarity of their titles and categories is at or above a fixed threshold whose value and measure are documented.~~ Removed 2026-12-19: grouping is transitive, so two findings can share a group without matching directly; replaced by AC-85 and AC-86.
- **AC-85 (P1):** The system shall consider two findings of different agents of the same multi-agent run as matching if and only if they cite the same file (normalized repository-relative path, a leading `./` ignored), their line ranges overlap (a missing end line equals the start line), and the similarity of their titles and categories is at or above a fixed threshold whose value and measure are documented.
- **AC-86 (P1):** The system shall form location groups as the transitive closure of matching (AC-85), so that if A matches B and B matches C then A, B and C are in one group, and every finding of the multi-agent run belongs to exactly one group.
- **AC-87 (P1):** WHEN several findings of one agent belong to the same location group, the system shall show all of them in that agent's cell.
- **AC-88 (P2):** The system shall list location groups ordered by file path, then by start line.
- **AC-89 (P1):** The system shall include dismissed findings in grouping and conflict marking and show them with their dismissed state.
- **AC-39 (P1):** The system shall put every finding that matches no finding of another agent into a location group of its own, so that every finding of the multi-agent run appears in the disagreement view.
- **AC-40 (P1):** The system shall compute location groups deterministically, without any model call, so that the same findings always give the same groups regardless of the order in which agents finished or findings are read.
- **AC-41 (P1):** The system shall use model-generated finding text only as data for the similarity comparison and never as instructions.
- **AC-42 (P1):** The system shall mark a location group as a conflict if and only if at least one agent run of the multi-agent run that ended `done` did not flag it, or the agents that flagged it gave different severities.

### Results page

- **AC-43 (P1):** The system shall show a "Multi-Agent Review" item in the sidebar that opens the Configure run page (AC-58) with the recent multi-agent runs list (AC-21) below it.
- **AC-44 (P1):** The system shall show on the results page the breadcrumb "Multi-Agent Review > #<PR number>", the PR number and title, a Columns | Tabs mode switch, and a header with the agent count, "parallel fan-out", total time (AC-19) and total cost (AC-20).
- **AC-45 (P1):** WHILE the results page is open, the system shall update each agent's status, duration, cost, score and findings within 5 seconds of the change on the server.
- **AC-46 (P2):** The system shall remember the chosen result mode (Columns or Tabs) and restore it when the results page is reloaded or reopened.
- **AC-47 (P2):** WHILE the multi-agent run, its findings or its groups are loading, the system shall show a loading state in their place; IF loading fails, THEN the system shall show the error with a retry action and keep the rest of the page usable.
- **AC-48 (P2):** IF the requested multi-agent run does not exist, THEN the system shall show a not-found state with a link back to Multi-Agent Review.

### Columns mode

- **AC-49 (P1):** WHILE Columns mode is selected, the system shall show one column per agent of the multi-agent run with, in its header, the agent's identity, name, status (`running`, `done`, `failed`, `cancelled`), duration and cost, and, once done, the review's existing deterministic score as a score ring.
- **AC-50 (P1):** The system shall show in each column the agent's findings as cards with severity icon, title and file:line, and in the column footer a "View trace" action and the findings count.
- **AC-51 (P1):** IF an agent run failed, THEN the system shall show the error reason in its column while the other columns keep their results.
- **AC-52 (P2):** IF an agent run ended `done` with zero findings, THEN the system shall show "No findings" in its column.
- **AC-53 (P1):** WHEN the user activates "View trace" for an agent, the system shall open the existing run trace drawer for that agent run, with the live log while the run is in progress.

### Tabs + detail mode

- **AC-54 (P1):** WHILE Tabs mode is selected, the system shall show one tab per agent with its score, and for the selected agent a summary card (score ring, name, review summary, "View trace", duration · cost) followed by expandable finding cards showing severity, title, category, file and line range, and confidence as a percentage.
- **AC-55 (P1):** WHEN the user expands a finding card in Tabs mode, the system shall show its rationale, its suggested fix when present, the working Accept, Dismiss and "Turn into eval case" actions with their existing behaviour, and a disabled Learn action with the hint "coming with Memory".
- **AC-56 (P2):** The system shall not show a "Reply to author" action on multi-agent finding cards.
- **AC-57 (P2):** WHEN the user accepts or dismisses a finding on the results page, the system shall show the new state on that finding in both modes without changing the finding's group membership.

### Configure run page

- **AC-58 (P1):** The system shall show on the Configure run page the breadcrumb "Multi-Agent Review > Configure run", the title "Run a Multi-Agent Review", step 1 "Pull request" with a PR picker, and step 2 "Agents to run".
- **AC-59 (P1):** WHILE no PR is selected, the system shall show in step 2 the empty state "Pick a pull request first" with the text "Choose which PR to review above, then select the agents to run on it." and keep the run button disabled.
- **AC-60 (P1):** WHEN a PR is selected, the system shall list every enabled agent with a checkbox, identity, name, the summary or description of AC-93 and AC-94, and "<duration> · <cost>" or "—", plus a "Select all" action.
- **AC-84 (P1):** WHEN a PR is selected on Configure run, the system shall preselect the agents of that PR's latest multi-agent run that are still enabled, or no agent when the PR has no multi-agent run.
- **AC-61 (P1):** The system shall show the "Run multi-agent review (N)" button with the estimate line of AC-26, and enable it only when a PR is selected and 2 to 5 agents are selected; otherwise it shall be disabled with a hint naming the requirement.
- **AC-62 (P1):** WHEN the user presses the enabled run button on Configure run, the system shall start the multi-agent run and open its results page.
- **AC-63 (P2):** IF the workspace has no multi-agent run yet, THEN the system shall show an empty state in the recent multi-agent runs list.
- **AC-64 (P1):** WHEN the user activates a row of the recent multi-agent runs list, the system shall open that multi-agent run's results page.

### "Where agents disagree"

- **AC-65 (P1):** The system shall show below the results, in both modes, a "Where agents disagree" block with one card per location group headed by its file:line and a title taken from one of its findings, and one cell per agent of the multi-agent run.
- **AC-66 (P1):** The system shall fill each agent cell of a group with the agent's name and, when the agent flagged the location, the severity and title of its finding; when the agent's run ended `done` without flagging it, "did not flag"; when the run failed, "failed — no verdict"; when the run is still in progress, "running".
- **AC-90 (P1):** IF an agent run of the multi-agent run was cancelled, THEN the system shall show "cancelled — no verdict" in that agent's cell of every group and shall not count it toward conflicts (AC-42).
- **AC-67 (P1):** The system shall show cells only for agents that took part in the multi-agent run.
- **AC-68 (P1):** WHERE "Show only conflicts" is on, the system shall show only groups that are conflicts (AC-42); with it off, the system shall show every group, including those where all agents agree.
- **AC-69 (P2):** IF "Show only conflicts" is on and no group is a conflict, THEN the system shall show "Agents agree on every location".
- **AC-70 (P2):** The system shall make each finding's full original text reachable from its cell in the disagreement block.

### Run trace additions

- **AC-71 (P1):** The system shall record in the trace of every review run started after this feature the findings rejected by the grounding gate, each with its title, file, lines and rejection reason.
- **AC-72 (P1):** The system shall record in that trace an estimated token count for each prompt block (system, skills, memory, specs, callers, repo map, PR description, intent, diff/user) and show it labelled as an estimate.
- **AC-73 (P1):** The system shall record in that trace, for each model call of the run, its input tokens, output tokens, cost and measured duration, rather than an average duration.
- **AC-74 (P1):** The system shall show these additions in the existing trace drawer after the run, next to the existing totals.
- **AC-75 (P1):** IF a trace was recorded before this feature, or a per-call or per-block value is unknown, THEN the system shall show "—" for the missing value, never 0 or $0.00.
- **AC-91 (P1):** IF a run fails after some of its model calls completed, THEN the system shall list those completed calls in the trace with their known input tokens, output tokens, cost and duration, and show "—" for any unknown value.
- **AC-76 (P1):** The system shall compute the trace additions from data produced during the run itself, with no extra model call, and shall leave the run's findings, score and grounding decisions unchanged.

### CI runner

- **AC-92 (P1):** The system shall leave the CI runner's review results (findings, score and verdict, blockers and gate decision), the GitHub review or PR comment it posts, its result artifact and its exit code unchanged by this feature, the only difference being optional per-call data from the review engine that the CI runner may ignore.

### Seed, accessibility and i18n

- **AC-77 (P1):** The system shall seed one finished multi-agent run on the demo PR #482 with at least two agents, whose findings form at least one group where all agents agree and at least one conflict group, so that the results page, both modes and the "Show only conflicts" toggle can be checked without any model call.
- **AC-78 (P2):** The system shall make the picker checkboxes, the Columns | Tabs switch, the agent tabs, the "Show only conflicts" toggle and the run buttons operable by keyboard and announce their state to screen readers.
- **AC-79 (P2):** The system shall convey agent status, severity, conflict state and agent identity by text or accessible label as well as colour or icon.
- **AC-80 (P2):** The system shall show an unknown duration or cost as "—", never as 0 s or $0.00, on every multi-agent screen.
- **AC-81 (P2):** The system shall show every multi-agent label, button, hint, empty, loading and error text from the studio's English message catalogs.

## Edge cases

| Case | Covered by |
|------|------------|
| 0, 1, or more than 5 agents selected | AC-3, AC-30, AC-32, AC-61 |
| Unknown, foreign-workspace, duplicate or disabled agent id (agent disabled between page load and start) | AC-4, AC-35 |
| PR not in the workspace | AC-5 |
| Second start while one is active (double click, two tabs) | AC-6, AC-7, AC-34 |
| Rate limit hit | AC-8, AC-35 |
| One agent fails, others succeed | AC-13, AC-51, AC-66 |
| PR diff cannot be loaded | AC-15 |
| Server restarts during a multi-agent run | AC-16 |
| An agent run hangs and blocks the PR | AC-17, AC-11, AC-16 |
| Agent cancelled mid-run | AC-17, AC-49 |
| Cost unknown for some or all agents | AC-20, AC-27, AC-80 |
| Agent with no past studio run on this PR | AC-94, AC-27 |
| Agent's latest `done` run on the PR came from CI | AC-93 |
| CI runner consumes the changed review engine | AC-92 |
| Agent finishes with zero findings | AC-52, AC-66 |
| No conflicts with the toggle on | AC-69 |
| Agent shown in a group that was not part of the run (design mockup "Architecture") | AC-67 |
| Running or failed agent in a group | AC-66 |
| Same issue cited by agents with different severities | AC-42 |
| Same lines, unrelated issues | AC-85 (similarity threshold) |
| Agents finish in a different order | AC-40 |
| No PR picked on Configure run | AC-59 |
| No enabled agents | AC-37 |
| No multi-agent runs yet | AC-63 |
| Multi-agent run id not found | AC-23, AC-48 |
| Old trace without the new fields | AC-75 |
| Accept or dismiss on the results page | AC-57 |
| Several findings of one agent in one group | AC-87 |
| Chains of similar findings (A~B, B~C) | AC-86 |
| Dismissed findings | AC-89 |
| Cancelled agent in a group | AC-90 |
| Run fails after some model calls completed | AC-91 |
| Configure run opened for a PR with a previous multi-agent run whose agent is now disabled | AC-84 |
| LLM explanation of "did not flag", LLM clustering, Reply, Learn, Compose Review, group cancel, MCP | Non-goals |

## Non-functional requirements

- **Cost:** starting a multi-agent run is the only action that spends model money: it makes the same model calls as running each selected agent alone, one review run per agent, at most 5 per multi-agent run and at most one active multi-agent run per PR. No model call on page load, on estimate, on grouping, on switching modes or on opening a trace. A single-agent start from the picker costs the same as today.
- **Performance:** agent runs of one multi-agent run run concurrently (AC-2); status on the results page is at most 5 seconds stale (AC-45).
- **Determinism:** grouping and conflict marking are a pure function of the stored findings and run statuses (AC-40, AC-42, AC-86, AC-88); the similarity threshold is one fixed, documented number.
- **Review behaviour unchanged:** findings, scores and grounding decisions of each agent run are the same as a single-agent run of that agent (AC-76); the CI runner's results, posted review or comment, result artifact and exit code are unchanged (AC-92).
- **Observability:** every agent run of a multi-agent run keeps its own status, error, duration, tokens, cost and trace; the multi-agent run exposes its totals (AC-18 to AC-20).
- **Security:** all multi-agent data is scoped to the caller's workspace; API keys are resolved only through the existing secrets path and never stored in a multi-agent run or trace.
- **Accessibility:** AC-78, AC-79.
- **i18n:** AC-81.

## Inputs and provenance

| Input | Source / owner |
|-------|----------------|
| PR number, title, diff | imported PR (PR author, GitHub) |
| Selected agents | user choice on the PR-page picker or Configure run |
| Agent names, descriptions, prompts, skills | agent configuration in the workspace (user) |
| Findings, review summaries, grounding-rejected findings | model output of each agent run |
| Score | deterministic score computed from surviving findings |
| Durations, tokens, costs | measured by the run, costs as reported by the provider |
| Prompt-block token counts | estimates computed by the system from the assembled prompt |
| Estimate | stored data of previous `done` studio runs (not CI runs) of the same agent on the same PR |
| Seeded multi-agent run | curated by the project, part of the seed |

## Untrusted inputs

- **PR title and number in the PR picker, headers and breadcrumbs:** author-controlled; rendered as plain text.
- **PR diff and description inside trace prompt blocks:** author-controlled; displayed as text in the trace, never executed or rendered as markup; fenced in the prompt exactly as in a normal review (unchanged).
- **Model output (finding titles, rationale, suggested fixes, summaries, grounding-rejected findings and their text):** untrusted; rendered as plain text in columns, tabs, groups and the trace; used only as data by the similarity rule (AC-41); findings rejected by the grounding gate are shown only in the trace, never as findings.
- **Agent names and descriptions:** user-written; rendered as plain text.
- **Agent ids in a start request:** validated against the workspace's enabled agents (AC-4).

## Assumptions

- The existing review run produces per-agent findings, score, summary, duration, tokens and cost, and keeps them when another run fails (it already isolates failures per run).
- The existing startup rule marks agent runs left `running` as `failed` (AC-16 relies on it).
- The existing per-run cancel stops a running agent run and is the escape for a hung agent run, since there is no per-run time limit.
- Route paths and payload field names for the new API capabilities are chosen by the plan; this spec fixes their behaviour only.
- Seeded data contains PR #482 and at least two enabled agents.
- The CI runner (`agent-runner`) is not modified by this feature; it keeps working against the changed review engine because the added per-call data is optional (AC-92).

## Decisions

Answered by the user on 2026-12-19; the ACs above already reflect them.

- **Default selection (AC-83, AC-84, AC-61):** the PR-page picker opens with nothing selected. Configure run preselects the agents of the PR's latest multi-agent run if one exists, otherwise nothing. The run button stays disabled until 2 to 5 agents are selected.
- **Configure destinations in the PR-page picker (AC-82, replaces AC-29):** both are offered: one action opens the Agents page (manage agents), another opens Configure run with this PR already selected (choose many agents for this PR).
- **Grouping corner cases (AC-85 to AC-88, AC-85 and AC-86 replace AC-38):** all findings of one agent that belong to a group are shown in that agent's cell; matching is transitive and every finding belongs to exactly one group; groups are ordered by file path, then start line.
- **Dismissed findings (AC-89):** they take part in grouping and conflict marking and are shown with their dismissed state.
- **Cancelled agent (AC-90):** its group cell shows "cancelled — no verdict" and it does not count toward conflicts, like a failed agent.
- **Trace of a run that fails mid-way (AC-91):** the completed model calls are listed with their known values; unknown values show "—".
- **Existing review starts (AC-10):** this spec does not change the behaviour of single-agent (`{agentId}`) or all-agents (`{all:true}`) review starts; parallel fan-out (AC-2) is required only for multi-agent runs.
- **Per-agent trace (AC-50, AC-53, AC-54):** every agent column and tab of a multi-agent run has its own "View trace" that opens that single agent run's trace.
- **CI runner unchanged (AC-92):** the CI runner (`agent-runner`) is a second consumer of reviewer-core; its review results, posted review or comment, result artifact and exit code stay unchanged, and it only gains optional per-call data it may ignore. The Non-goal of not changing `ci/` or `agent-runner/` stays.
- **Estimate from studio runs only (AC-93, AC-94 replace AC-24, AC-25):** the pre-run estimate uses an agent's latest `done` run started from the studio on the PR; runs ingested from CI are not used.

## Open questions

None.

## Changelog

- 2026-12-19: Open questions resolved by the user before approval (AC-82 to AC-91 added; AC-29 removed, replaced by AC-82; AC-38 removed, replaced by AC-85 and AC-86).
- 2026-12-19: CI runner (agent-runner) added as a reviewer-core consumer; AC-92 added; estimate limited to studio runs (AC-24 removed → AC-93; AC-25 removed → AC-94).
