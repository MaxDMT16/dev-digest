/* hooks/ci.ts — React Query hooks for Export to CI (SPEC-04).
   Keys: ["ci","installations",agentId], ["ci","runs",agentId|"all"], ["ci","preview",agentId,input], ["ci","sync"]. */
"use client";

import { useEffect, useRef } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { CI_SYNC_INTERVAL_MS } from "@devdigest/shared";
import type { CiInstallInput, CiPreviewInput, CiSyncInput } from "@devdigest/shared";
import { api } from "../api";

/** Read by the global QueryCache/MutationCache onError (`providers.tsx`): the UI shows `apiErrorText` inline. */
const INLINE_ERROR = { silent: true } as const;

/** Invalidates every CI query except the auto-sync one (a POST that must not fire on each mutation). */
function invalidateCi(qc: QueryClient) {
  return qc.invalidateQueries({ queryKey: ["ci"], predicate: (q) => q.queryKey[1] !== "sync" });
}

export function useAgentCiInstallations(agentId: string | null | undefined) {
  return useQuery({
    queryKey: ["ci", "installations", agentId],
    queryFn: () => api.getCiInstallations(agentId!),
    enabled: !!agentId,
  });
}

/** Runs, notices and installations of all agents, or of one agent (AC-143). */
export function useCiRuns(agentId?: string | null) {
  return useQuery({
    queryKey: ["ci", "runs", agentId ?? "all"],
    queryFn: () => api.getCiRuns(agentId ? { agent_id: agentId } : {}),
  });
}

/** Read-only preview of the files to export. Re-fetches when the user returns to the wizard (AC-25). */
export function useCiPreview(agentId: string | null | undefined, input: CiPreviewInput | null, enabled: boolean) {
  return useQuery({
    queryKey: ["ci", "preview", agentId, input],
    queryFn: () => api.previewCi(agentId!, input!),
    enabled: enabled && !!agentId && !!input,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: true,
  });
}

export function useInstallCi(agentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CiInstallInput) => api.installCi(agentId, body),
    meta: INLINE_ERROR,
    onSuccess: () => invalidateCi(qc),
  });
}

export function useDownloadCiZip(agentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CiInstallInput) => api.downloadCiZip(agentId, body),
    meta: INLINE_ERROR,
    // The server records a zip installation as active, so the lists change.
    onSuccess: () => invalidateCi(qc),
  });
}

export function useDeleteCiInstallation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteCiInstallation(id),
    meta: INLINE_ERROR,
    onSuccess: () => invalidateCi(qc),
  });
}

/** The Refresh button (AC-70): `{ force: true }` skips the server's 60 s interval. */
export function useCiSync() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body?: CiSyncInput) => api.syncCi(body ?? { force: true }),
    meta: INLINE_ERROR,
    onSuccess: () => invalidateCi(qc),
  });
}

/** Asks the server to check GitHub every 60 s while the browser tab is visible (AC-115, AC-116), and
    refreshes the CI lists when something was ingested, rejected or a repo was checked. */
export function useCiAutoSync() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["ci", "sync"],
    queryFn: () => api.syncCi({}),
    refetchInterval: CI_SYNC_INTERVAL_MS,
    refetchIntervalInBackground: false,
    retry: false,
    meta: INLINE_ERROR, // background poll: a failure must not toast every minute
  });
  const handled = useRef(0);
  useEffect(() => {
    const result = query.data;
    if (!result || query.dataUpdatedAt === handled.current) return;
    handled.current = query.dataUpdatedAt;
    if (result.ingested > 0 || result.rejected > 0) qc.invalidateQueries({ queryKey: ["ci", "runs"] });
    // Installation state (pending → active, PR closed) and check status change without new runs.
    if (result.checked > 0 || result.ingested > 0 || result.rejected > 0) {
      qc.invalidateQueries({ queryKey: ["ci", "installations"] });
    }
  }, [query.data, query.dataUpdatedAt, qc]);
  return query;
}
