/* hooks/project-context.ts — React Query hooks for Project Context.
   Keys: ["project-docs", repoId], ["project-doc", repoId, path],
   ["agent-context-docs", agentId], ["skill-context-docs", skillId]. */
"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { ContextAttachments, ProjectDocContent, ProjectDocList } from "@devdigest/shared";

export function useProjectDocs(repoId: string | null | undefined) {
  return useQuery({
    queryKey: ["project-docs", repoId],
    queryFn: () => api.get<ProjectDocList>(`/repos/${repoId}/context-docs`),
    enabled: !!repoId,
    staleTime: 30_000,
  });
}

export function useProjectDocContent(repoId: string | null | undefined, path: string | null | undefined) {
  return useQuery({
    queryKey: ["project-doc", repoId, path],
    queryFn: () =>
      api.get<ProjectDocContent>(`/repos/${repoId}/context-docs/content?path=${encodeURIComponent(path ?? "")}`),
    enabled: !!repoId && !!path,
  });
}

type Owner = "agent" | "skill";

function useContextDocs(owner: Owner, id: string | null | undefined) {
  return useQuery({
    queryKey: [`${owner}-context-docs`, id],
    queryFn: () => api.get<ContextAttachments>(`/${owner}s/${id}/context-docs`),
    enabled: !!id,
  });
}

/** Replace the owner's full ordered path set. Optimistic with rollback. */
function useSetContextDocs(owner: Owner, id: string) {
  const qc = useQueryClient();
  const key = [`${owner}-context-docs`, id];
  return useMutation({
    // One scope per owner: rapid toggles/reorders reach the server in order.
    scope: { id: `${owner}-context-docs:${id}` },
    mutationFn: (paths: string[]) => api.put<ContextAttachments>(`/${owner}s/${id}/context-docs`, { paths }),
    onMutate: async (paths) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<ContextAttachments>(key);
      qc.setQueryData<ContextAttachments>(key, { paths });
      return { prev };
    },
    onError: (_e, _paths, ctx) => {
      if (ctx?.prev) qc.setQueryData(key, ctx.prev);
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: key });
      qc.invalidateQueries({ queryKey: ["project-docs"] });
    },
  });
}

export const useAgentContextDocs = (agentId: string | null | undefined) => useContextDocs("agent", agentId);
export const useSetAgentContextDocs = (agentId: string) => useSetContextDocs("agent", agentId);
export const useSkillContextDocs = (skillId: string | null | undefined) => useContextDocs("skill", skillId);
export const useSetSkillContextDocs = (skillId: string) => useSetContextDocs("skill", skillId);
