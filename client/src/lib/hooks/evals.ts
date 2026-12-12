/* hooks/evals.ts — React Query hooks for the eval pipeline (SPEC-03).
   Keys: ["eval-cases", agentId], ["eval-summary", agentId, days], ["eval-dashboard"],
   ["eval-run", agentId, runId], ["eval-compare", agentId, a, b], ["eval-case-draft", findingId]. */
"use client";

import { useEffect, useRef } from "react";
import { useQuery, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { EvalCaseCreateBody, EvalCaseUpdateBody } from "@devdigest/shared";

export type EvalPeriodDays = 7 | 30 | 90;

export function useEvalCases(agentId: string | null | undefined) {
  return useQuery({
    queryKey: ["eval-cases", agentId],
    queryFn: () => api.listEvalCases(agentId!),
    enabled: !!agentId,
  });
}

export function useEvalCase(agentId: string | null | undefined, caseId: string | null | undefined) {
  return useQuery({
    queryKey: ["eval-case", agentId, caseId],
    queryFn: () => api.getEvalCase(agentId!, caseId!),
    enabled: !!agentId && !!caseId,
  });
}

/** Polls every 2 s while a run is active; when it finishes, refreshes the case list and the dashboard. */
export function useEvalSummary(agentId: string | null | undefined, days: EvalPeriodDays = 30) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["eval-summary", agentId, days],
    queryFn: () => api.getEvalSummary(agentId!, days),
    enabled: !!agentId,
    refetchInterval: (q) => (q.state.data?.active_run ? 2000 : false),
  });
  const active = query.data ? !!query.data.active_run : undefined;
  const prev = useRef<boolean | undefined>(undefined);
  useEffect(() => {
    if (active === undefined) return;
    if (prev.current === true && active === false) {
      qc.invalidateQueries({ queryKey: ["eval-cases", agentId] });
      qc.invalidateQueries({ queryKey: ["eval-dashboard"] });
    }
    prev.current = active;
  }, [active, agentId, qc]);
  return query;
}

export function useEvalDashboard() {
  return useQuery({ queryKey: ["eval-dashboard"], queryFn: () => api.getEvalDashboard() });
}

export function useEvalRun(agentId: string | null | undefined, runId: string | null | undefined) {
  return useQuery({
    queryKey: ["eval-run", agentId, runId],
    queryFn: () => api.getEvalRun(agentId!, runId!),
    enabled: !!agentId && !!runId,
  });
}

export function useEvalCompare(
  agentId: string | null | undefined,
  a: string | null | undefined,
  b: string | null | undefined,
) {
  return useQuery({
    queryKey: ["eval-compare", agentId, a, b],
    queryFn: () => api.compareEvalRuns(agentId!, a!, b!),
    enabled: !!agentId && !!a && !!b,
  });
}

/** Draft from a finding; always refetched so it reflects the latest case state. */
export function useEvalCaseDraft(findingId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: ["eval-case-draft", findingId],
    queryFn: () => api.getEvalCaseDraft(findingId!),
    enabled: !!findingId && enabled,
    staleTime: 0,
    gcTime: 0,
  });
}

function invalidateCaseData(qc: QueryClient, agentId: string) {
  qc.invalidateQueries({ queryKey: ["eval-cases", agentId] });
  qc.invalidateQueries({ queryKey: ["eval-case", agentId] });
  qc.invalidateQueries({ queryKey: ["eval-summary", agentId] });
  qc.invalidateQueries({ queryKey: ["eval-dashboard"] });
  qc.invalidateQueries({ queryKey: ["eval-case-draft"] });
}

export function useCreateEvalCase(agentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: EvalCaseCreateBody) => api.createEvalCase(agentId, body),
    onSuccess: () => invalidateCaseData(qc, agentId),
  });
}

export function useUpdateEvalCase(agentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { caseId: string; body: EvalCaseUpdateBody }) => api.updateEvalCase(agentId, v.caseId, v.body),
    onSuccess: () => invalidateCaseData(qc, agentId),
  });
}

export function useDeleteEvalCase(agentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (caseId: string) => api.deleteEvalCase(agentId, caseId),
    onSuccess: () => invalidateCaseData(qc, agentId),
  });
}

export function useConfirmEvalCase(agentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (caseId: string) => api.confirmEvalCase(agentId, caseId),
    onSuccess: () => invalidateCaseData(qc, agentId),
  });
}

/** Runs one case (one model call). The result is stored as the case's last_result, so the case data refreshes. */
export function useRunEvalCase(agentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (caseId: string) => api.runEvalCase(agentId, caseId),
    onSuccess: () => invalidateCaseData(qc, agentId),
  });
}

export function useStartEvalRun(agentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.startEvalRun(agentId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["eval-summary", agentId] }),
  });
}

export function usePromoteEvalRun(agentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) => api.promoteEvalRun(agentId, runId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["agents"] });
      qc.invalidateQueries({ queryKey: ["agent", agentId] });
      qc.invalidateQueries({ queryKey: ["eval-summary", agentId] });
      qc.invalidateQueries({ queryKey: ["eval-dashboard"] });
    },
  });
}
