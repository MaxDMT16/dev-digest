/* hooks/blast.ts — React Query hooks for the Blast radius panel.
   Query key: ["blast", prId, headSha]. Resync combines the repo-intel hooks:
   POST /repos/:id/resync, then poll index-state until it advances (or times out). */
"use client";

import React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useRepoIntelStatus, useResyncRepoIntel, type RepoIntelState } from "./repo-intel";

/** Give up waiting for the index to advance (a repo without a clone never will). */
export const BLAST_RESYNC_TIMEOUT_MS = 30_000;

/** Blast radius for a PR. `ready` = PR loaded and its detail is not refetching
    (pr_files is rewritten non-transactionally during a refetch). */
export function useBlastRadius(
  prId: string | null | undefined,
  headSha: string | null | undefined,
  ready: boolean,
) {
  return useQuery({
    queryKey: ["blast", prId, headSha],
    queryFn: () => api.getBlastRadius(prId as string),
    enabled: ready && !!prId,
  });
}

function advanced(a: RepoIntelState | null, b: RepoIntelState | undefined): boolean {
  return !!a && !!b && (a.updatedAt !== b.updatedAt || a.lastIndexedSha !== b.lastIndexedSha);
}

/** Resync the repo index, wait for it to finish (or time out), then refetch blast radius. */
export function useResyncBlast(
  repoId: string | null | undefined,
  prId: string | null | undefined,
  timeoutMs: number = BLAST_RESYNC_TIMEOUT_MS,
) {
  const qc = useQueryClient();
  const resync = useResyncRepoIntel(repoId);
  const [waiting, setWaiting] = React.useState(false);
  const baseline = React.useRef<RepoIntelState | null>(null);
  const status = useRepoIntelStatus(repoId, waiting);

  const finish = React.useCallback(() => {
    setWaiting(false);
    baseline.current = null;
    qc.invalidateQueries({ queryKey: ["blast", prId] });
  }, [qc, prId]);

  React.useEffect(() => {
    if (waiting && advanced(baseline.current, status.data)) finish();
  }, [waiting, status.data, finish]);

  React.useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(finish, timeoutMs);
    return () => clearTimeout(timer);
  }, [waiting, timeoutMs, finish]);

  const start = React.useCallback(async () => {
    baseline.current =
      status.data ?? (await api.get<RepoIntelState>(`/repos/${repoId}/index-state`).catch(() => null));
    await resync.mutateAsync();
    setWaiting(true);
  }, [status.data, repoId, resync]);

  return {
    resync: () => start().catch(() => undefined),
    isPending: resync.isPending || waiting,
    isError: resync.isError,
  };
}
