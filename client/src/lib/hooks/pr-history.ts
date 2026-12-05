/* hooks/pr-history.ts — React Query hook for the "Prior PRs touching these files" block.
   Query key: ["pr-history", prId, headSha]. */
"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "../api";

/** Prior PRs for a PR. `ready` = PR loaded and its detail is not refetching. */
export function usePrHistory(
  prId: string | null | undefined,
  headSha: string | null | undefined,
  ready: boolean,
) {
  return useQuery({
    queryKey: ["pr-history", prId, headSha],
    queryFn: () => api.getPrHistory(prId as string),
    enabled: ready && !!prId,
  });
}
