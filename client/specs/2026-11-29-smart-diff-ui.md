# Smart Diff UI

Status: implemented
Date: 2026-11-29

Owner spec: [server spec](../../server/specs/2026-11-29-smart-diff.md) (contract, rules, route). This spec covers only the client.

## Size & risk
Medium+: new component, diff-viewer API extension, new hooks and query keys, i18n structure change, findings surface.

## Context & problem
Files changed shows GitHub order and no findings. See the server spec.

## Goals & non-goals
Goals
- Smart Diff view by default: 5 group headers (role label + file count), sticky; docs and boilerplate collapsed; empty groups shown with "0 files", not expandable.
- Group header: "N files with findings"; before any review: "Review not run yet" instead of counters.
- Dot on FileCard with open findings; under the finding line a compact FindingCard (severity, title, explanation, Accept/Dismiss, collapsible to one line); coloured stripe + severity label on the line.
- Findings outside the patch: separate block at end of file.
- Finding comments hidden/shown by the same toggle as GitHub comments.
- "Original order" switch restores GitHub order.
- Refresh after Run review / Accept / Dismiss / run deletion with no reload.
- All labels from `messages/en/prReview.json` `smartDiff`.

Non-goals: persisting order/toggle across reloads; split-suggestion UI.

## Design
- Hooks `src/lib/hooks/smart-diff.ts`: `useSmartDiff(prId, headSha, ready)` key `["smart-diff", prId, headSha]`, `enabled: !!prId && ready` (ready = PR detail loaded and not fetching). `useRefreshOnRunsSettled(prId, running)` invalidates `["reviews", prId]` and `["smart-diff", prId]` on true→false. `useFindingAction`, `useDeleteRun`, `useDeleteReview` also invalidate `["smart-diff", prId]`.
- `src/lib/findings.ts`: `latestReviewFindings(reviews)` (latest `kind==='review'` per `agent_id`, null = one agent; keeps accepted/dismissed) and `hasCompletedReview(reviews)`.
- `components/diff-viewer` stays generic (no `app/` imports): `annotations.ts` with `DiffAnnotation`, `DiffAnnotationApi` (render prop for the card), pure `placeAnnotations(lines, anns)` → anchors, stripes, outside. A range is anchored under the last covered add/ctx line; no covered line or null patch → outside. `FileCard` gets an optional `annotations` prop (dot with accessible name, stripes, outside block even with no lines); `CodeLine` gets stripe + annotation nodes; `DiffViewer` keys FileCards by path.
- `FindingCard` gets `compact` (collapsed = one line; unchanged without the prop).
- `_components/SmartDiff/`: `constants.ts` (`ROLE_LABEL_KEY`, `DEFAULT_COLLAPSED_ROLES = ['docs','boilerplate']`), `helpers.ts` (`joinGroups`: server order, join `PrFile` by path, unknown → core, missing dropped; counts), `SmartDiff.tsx` (header `<button aria-expanded>`, sticky below PrDetailHeader via `--pr-detail-header-h`, body is `DiffViewer`).
- `DiffTab`: toolbar, "Original order" `Toggle` wrapped in a label, shared comments toggle (default visible when finding annotations exist; user choice wins after click), `reviewNotRun` hint, skeleton while loading, error → original order + `loadError`.
- `PrDetailHeader`: ResizeObserver writes `--pr-detail-header-h`. `page.tsx`: `useRefreshOnRunsSettled`, passes new props.
- i18n `smartDiff`: add `testsLabel`, `docsLabel`, `filesWithFindings`, `reviewNotRun`, `originalOrder`, `filesChanged`, `showComments`, `hideComments`, `outsideDiffTitle`, `hasFindings`, `loadError`; `filesCount` becomes ICU plural.

## Affected packages & files
`client/src/vendor/shared/contracts/brief.ts` (identical to server), `src/lib/hooks/{smart-diff,reviews,index}.ts`, `src/lib/findings.ts`, `src/components/diff-viewer/**`, `_components/{SmartDiff,DiffTab,FindingCard,PrDetailHeader}/**`, PR `page.tsx`, `messages/en/prReview.json`.

## Risks & rollback
Race with pr_files re-insert (gating + tolerant join); latest-review rule drift (mirrored fixtures); sticky header needs no `overflow:hidden` ancestor. Rollback: revert client commits.

## Test plan
RTL/hook tests (fetch mocked, `messages={{ prReview, shell }}`): `findings`, hooks (invalidation), `placeAnnotations`, `FileCard`, compact `FindingCard`, `SmartDiff` (5 headers in order, collapsed docs/boilerplate, counters vs "Review not run yet", sticky), `DiffTab` (Original order, shared toggle, inline Accept, error fallback). Not covered: real run refresh, sticky visuals.

## Open questions
None.
