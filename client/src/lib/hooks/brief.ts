/* hooks/brief.ts — React Query hooks for the PR Brief card
   (spec: server/specs/2026-12-06-pr-brief.md). Query key: ["brief", prId, headSha]. */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { PrBriefResponse } from "@devdigest/shared";

/** Stored brief for a PR (GET only, never generates). Fetches only when `ready` (PR detail not refetching). */
export function usePrBrief(
  prId: string | null | undefined,
  headSha: string | null | undefined,
  ready: boolean,
) {
  return useQuery({
    queryKey: ["brief", prId, headSha],
    queryFn: () => api.getPrBrief(prId as string),
    enabled: !!prId && ready,
  });
}

/** Generates a brief on demand (the only POST); on success it replaces the cached brief. */
export function useGenerateBrief(prId: string | null | undefined, headSha?: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: ["brief-generate", prId],
    mutationFn: () => api.generatePrBrief(prId as string),
    onSuccess: (data) => {
      qc.setQueryData<PrBriefResponse>(["brief", prId, headSha], data);
      qc.invalidateQueries({ queryKey: ["brief", prId] });
    },
  });
}
