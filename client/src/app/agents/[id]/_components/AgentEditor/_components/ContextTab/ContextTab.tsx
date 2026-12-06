/* Context tab — attach project documents (specs/docs/insights) to this agent
   and order them. Order is the order inside the `## Project context` block.
   Every change autosaves the FULL ordered path set (optimistic, rolled back by
   the hook on error; this component adds the error toast). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, ErrorState, EmptyState, Icon, Skeleton } from "@devdigest/ui";
import type { Agent } from "@devdigest/shared";
import { useActiveRepo } from "../../../../../../../lib/repo-context";
import { useToast } from "../../../../../../../lib/toast";
import { useAgentContextDocs, useProjectDocs, useSetAgentContextDocs } from "../../../../../../../lib/hooks/project-context";
import { formatTokenCount } from "../../../../../../../lib/format-usage";
import {
  attachedOfListed,
  attachedTokenTotal,
  buildAttachmentRows,
  filterRowsByPath,
  moveAttachment,
  moveAttachmentTo,
  toggleAttachment,
} from "../../../../../../../lib/project-context";
import { DocAttachmentList } from "../../../../../../../components/project-docs/DocAttachmentList";
import { DocPreviewModal } from "../../../../../../../components/project-docs/DocPreviewModal";
import { s } from "./styles";

export function ContextTab({ agent }: { agent: Agent }) {
  const t = useTranslations("context");
  const toast = useToast();
  const { repoId } = useActiveRepo();
  const docsQ = useProjectDocs(repoId);
  const attachedQ = useAgentContextDocs(agent.id);
  const save = useSetAgentContextDocs(agent.id);
  const [filter, setFilter] = React.useState("");
  const [previewPath, setPreviewPath] = React.useState<string | null>(null);

  if (attachedQ.isLoading || (!!repoId && docsQ.isLoading)) return <Skeleton height={160} />;
  if (attachedQ.isError || !attachedQ.data) {
    return <ErrorState body={t("agentTab.loadError")} onRetry={() => void attachedQ.refetch()} />;
  }

  const paths = attachedQ.data.paths;
  const listed = docsQ.data?.status === "ok" ? docsQ.data.docs : undefined;
  const canList = !!repoId && listed !== undefined;
  const rows = buildAttachmentRows(listed, paths);
  const shown = filterRowsByPath(rows, filter);
  // AC-28: N counts attached documents that are listed; a missing one is not.
  const { attached, listed: listedCount } = attachedOfListed(rows);
  const commit = (next: string[]) =>
    save.mutate(next, { onError: () => toast.error(t("agentTab.saveError")) });

  return (
    <div style={s.wrap}>
      <div style={s.head}>
        <h2 style={s.h2}>{t("agentTab.title")}</h2>
        <Badge color="var(--accent)" bg="var(--accent-bg)">
          {t("agentTab.count", { attached, listed: listedCount })}
        </Badge>
        <div style={s.search}>
          <Icon.Search size={13} style={s.searchIcon} />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t("agentTab.filterPlaceholder")}
            aria-label={t("agentTab.filterPlaceholder")}
            style={s.searchInput}
          />
        </div>
      </div>
      <p style={s.hint}>{t("agentTab.orderNote")}</p>

      {!canList && (
        <p role="status" style={s.notice}>
          {repoId ? t("agentTab.cannotList") : `${t("agentTab.noRepo")} ${t("agentTab.cannotList")}`}
        </p>
      )}

      {canList && rows.length === 0 ? (
        <EmptyState icon="FileText" title={t("agentTab.empty")} />
      ) : (
        <DocAttachmentList
          rows={shown}
          reorderable
          onToggle={(p) => commit(toggleAttachment(paths, p))}
          onMove={(p, d) => commit(moveAttachment(paths, p, d))}
          onMoveTo={(from, to) => commit(moveAttachmentTo(paths, from, to))}
          onPreview={(p) => canList && setPreviewPath(p)}
        />
      )}

      <div style={s.footer}>
        <span className="mono" style={s.tokens}>
          {t("agentTab.tokens", { tokens: formatTokenCount(attachedTokenTotal(rows)) })}
        </span>
        <span>{t("agentTab.injectionNote")}</span>
      </div>

      {previewPath && repoId && (
        <DocPreviewModal repoId={repoId} path={previewPath} onClose={() => setPreviewPath(null)} />
      )}
    </div>
  );
}
