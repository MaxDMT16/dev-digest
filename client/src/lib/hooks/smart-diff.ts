/* hooks/smart-diff.ts — React Query hooks for the Smart Diff view
   (spec: client/specs/2026-11-29-smart-diff-ui.md). Query key: ["smart-diff", prId, headSha]. */
"use client";

import React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";

/** Smart Diff for a PR. Fetches only when `ready` (PR loaded, head sha known). */
export function useSmartDiff(
  prId: string | null | undefined,
  headSha: string | null | undefined,
  ready: boolean,
) {
  return useQuery({
    queryKey: ["smart-diff", prId, headSha],
    queryFn: () => api.getSmartDiff(prId as string),
    enabled: ready && !!prId,
  });
}

/** When runs settle (`running` goes true -> false), refetch reviews and smart diff. */
export function useRefreshOnRunsSettled(prId: string | null | undefined, running: boolean) {
  const qc = useQueryClient();
  const prev = React.useRef(running);
  React.useEffect(() => {
    if (prev.current && !running && prId) {
      qc.invalidateQueries({ queryKey: ["reviews", prId] });
      qc.invalidateQueries({ queryKey: ["smart-diff", prId] });
    }
    prev.current = running;
  }, [running, prId, qc]);
}
