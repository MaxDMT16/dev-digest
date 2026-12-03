# Intent panel on PR Overview

Status: implemented
Date: 2026-11-29

Contracts and behaviour live in the [server spec](../../server/specs/2026-11-29-intent-layer.md). This spec covers only the client.

## Size & risk
Medium: a new data hook, a new panel component, new i18n keys, and a change to the PR page. No shared-contract ownership here; the vendor copies must match the server's.

## Context & problem
The Overview tab shows only the PR description. The derived intent (why the PR exists, scope, risk areas, confidence) is not visible, and nothing triggers its derivation.

## Goals & non-goals
Goals
- Show an Intent panel above the Description on the Overview tab: quoted intent sentence, IN SCOPE / OUT OF SCOPE lists, RISK AREAS chips, a confidence badge, the sources used, and "Not fetched: <hosts>" for unfetched external links.
- Auto-derive once when the PR page opens and no intent exists. Provide a Regenerate button.
- Show low-confidence and stale (`head_sha` differs from the PR head) hints.

Non-goals
- A new Settings section (the `review_intent` row already exists under Feature Models; only the label and default change via the registry).
- Editing the intent by hand; showing intent in the run trace drawer.

## Design
- Hooks in `src/lib/hooks/intent.ts`:
  - `usePrIntent(prId)` with key `['pr-intent', prId]`, calling `GET /pulls/:id/intent`.
  - `useDeriveIntent(prId)` with `mutationKey: ['derive-intent', prId]`, calling `POST /pulls/:id/intent {force}` and seeding the cache with `setQueryData`.
  - `useIsDerivingIntent(prId)` built on `useIsMutating`.
  - `useAutoDeriveIntent(prId, ready)`: fires exactly once per PR, only when `ready` (the PR detail has loaded and is not mid-refetch, so the body and files are fresh; the page passes `!!pr && !isFetching`), the read returned `null`, and a `useRef` guard shows no earlier attempt.
- `page.tsx` calls `useAutoDeriveIntent` before any early return so it works on every tab, and passes `prId` and the head SHA to `OverviewTab`.
- `IntentPanel` (`_components/IntentPanel/`) uses the `@devdigest/ui` primitives. States: loading (skeleton), deriving ("Deriving intent…"), empty (derive button), error (message plus Retry), populated. Errors come from `useDeriveIntentError` (latest derive mutation for the PR, auto or manual); with an intent present, a failed Regenerate shows a small inline alert above the content. Regenerate is disabled while pending.
- i18n: the `intent.*` keys go in `messages/en/brief.json`; the existing `block.intent` key is reused. All strings come from i18n; no ad-hoc `fetch` in components.

## Affected packages & files
`client/src/vendor/shared/contracts/*` (kept identical to the server copies), `client/src/lib/feature-models.ts`, `client/src/lib/hooks/intent.ts`, `client/src/app/repos/[repoId]/pulls/[number]/{page.tsx,_components/OverviewTab/**,_components/IntentPanel/**}`, `client/messages/en/brief.json`.

## Risks & rollback
- Double derivation (React StrictMode, several tabs): the ref guard plus an idempotent server POST.
- Deriving before the body is fresh: gated on the loaded detail.
- Rollback: revert the client change; the server routes are harmless without a caller.

## Test plan
- Component tests (RTL + jsdom, `NextIntlClientProvider` with `messages={{ brief }}`): loading, deriving, populated, low and stale hints, empty, error with retry, auto-derive failure shown through the panel, inline error on failed Regenerate.
- Hook tests (`renderHook` + `QueryClientProvider`): auto-derive fires once, never when not ready or when intent exists; Regenerate sends `{force: true}` and updates the cache.
- Not covered: real model output, clicking Regenerate in e2e.

## Open questions
None.
