/* hooks/multi-agent.ts — React Query hooks for Multi-Agent Review (SPEC-04).
   Keys: ["multi-agent-run", id], ["multi-agent-runs"], ["multi-agent-run-latest", prId],
   ["agent-estimates", prId]. Estimates and lists never call a model. */
"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  AgentEstimates,
  LatestMultiAgentRun,
  MultiAgentRunDetail,
  MultiAgentRunList,
  StartMultiAgentRunBody,
  StartMultiAgentRunResponse,
} from "@devdigest/shared";
import { api } from "../api";
import { MULTI_AGENT_POLL_MS } from "../multi-agent";

/** One multi-agent run with its columns and groups. Polls every 3 s while running (AC-45). */
export function useMultiAgentRun(id: string | null | undefined) {
  return useQuery({
    queryKey: ["multi-agent-run", id],
    queryFn: () => api.get<MultiAgentRunDetail>(`/multi-agent-runs/${id}`),
    enabled: !!id,
    refetchInterval: (q) => (q.state.data?.status === "running" ? MULTI_AGENT_POLL_MS : false),
  });
}

/** The 10 newest multi-agent runs; polls while any of them is running. */
export function useRecentMultiAgentRuns() {
  return useQuery({
    queryKey: ["multi-agent-runs"],
    queryFn: () => api.get<MultiAgentRunList>("/multi-agent-runs"),
    refetchInterval: (q) =>
      q.state.data?.items.some((r) => r.status === "running") ? MULTI_AGENT_POLL_MS : false,
  });
}

/** The latest multi-agent run of a PR, or `{ run: null }`. */
export function useLatestMultiAgentRun(prId: string | null | undefined) {
  return useQuery({
    queryKey: ["multi-agent-run-latest", prId],
    queryFn: () => api.get<LatestMultiAgentRun>(`/pulls/${prId}/multi-agent-runs/latest`),
    enabled: !!prId,
  });
}

/** Per-agent estimate from the latest studio `done` run on the PR. */
export function useAgentEstimates(prId: string | null | undefined) {
  return useQuery({
    queryKey: ["agent-estimates", prId],
    queryFn: () => api.get<AgentEstimates>(`/pulls/${prId}/agent-estimates`),
    enabled: !!prId,
  });
}

/** Start a multi-agent run (the only call here that spends model money). */
export function useStartMultiAgentRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ prId, agentIds }: { prId: string; agentIds: string[] }) => {
      const body: StartMultiAgentRunBody = { agent_ids: agentIds };
      return api.post<StartMultiAgentRunResponse>(`/pulls/${prId}/multi-agent-runs`, body);
    },
    onSuccess: (_d, { prId }) => {
      qc.invalidateQueries({ queryKey: ["multi-agent-runs"] });
      qc.invalidateQueries({ queryKey: ["multi-agent-run-latest", prId] });
      qc.invalidateQueries({ queryKey: ["pr-active-runs", prId] });
      qc.invalidateQueries({ queryKey: ["pr-runs", prId] });
    },
  });
}
