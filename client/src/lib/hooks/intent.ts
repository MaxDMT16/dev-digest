/* hooks/intent.ts — React Query hooks for the PR Intent panel
   (spec: client/specs/2026-11-29-intent-panel-ui.md). Query key: ["pr-intent", prId]. */
"use client";

import React from "react";
import { useQuery, useMutation, useQueryClient, useIsMutating, useMutationState } from "@tanstack/react-query";
import { api } from "../api";
import type { DeriveIntentBody, PrIntentRecord, PrIntentResponse } from "@devdigest/shared";

export function usePrIntent(prId: string | null | undefined) {
  return useQuery({
    queryKey: ["pr-intent", prId],
    queryFn: () => api.get<PrIntentResponse>(`/pulls/${prId}/intent`),
    enabled: !!prId,
  });
}

/** Derives (or re-derives with `force: true`) the intent and seeds the read cache. */
export function useDeriveIntent(prId: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: ["derive-intent", prId],
    mutationFn: ({ force }: DeriveIntentBody = {}) =>
      api.post<PrIntentRecord>(`/pulls/${prId}/intent`, { force }),
    onSuccess: (data) => {
      qc.setQueryData<PrIntentResponse>(["pr-intent", prId], { intent: data });
    },
  });
}

/** True while any derive mutation for this PR is in flight (any component). */
export function useIsDerivingIntent(prId: string | null | undefined): boolean {
  return useIsMutating({ mutationKey: ["derive-intent", prId] }) > 0;
}

/** Error of the most recent derive mutation for this PR (auto or manual, any component),
 *  or null when there is none or the latest attempt is pending/succeeded. */
export function useDeriveIntentError(prId: string | null | undefined): Error | null {
  const states = useMutationState({
    filters: { mutationKey: ["derive-intent", prId] },
    select: (m) => ({ status: m.state.status, error: m.state.error, at: m.state.submittedAt }),
  });
  if (states.length === 0) return null;
  const latest = states.reduce((a, b) => (b.at >= a.at ? b : a));
  return latest.status === "error" ? ((latest.error as Error | null) ?? new Error("derive failed")) : null;
}

/** Derives the intent once per PR when the page opens and none exists yet.
 *  Fires only when `ready` (PR detail loaded), the read finished with
 *  `intent === null` and nothing is deriving. The ref makes it StrictMode-safe
 *  and means a failed attempt is never retried automatically (the panel offers Retry). */
export function useAutoDeriveIntent(prId: string | null | undefined, ready: boolean): void {
  const { data, isSuccess } = usePrIntent(prId);
  const deriving = useIsDerivingIntent(prId);
  const { mutate } = useDeriveIntent(prId);
  const attempted = React.useRef<string | null>(null);

  const needsDerive = isSuccess && data?.intent === null;

  React.useEffect(() => {
    if (!prId || !ready || !needsDerive || deriving) return;
    if (attempted.current === prId) return;
    attempted.current = prId;
    mutate({ force: false });
  }, [prId, ready, needsDerive, deriving, mutate]);
}
