/* Skill Context tab — project documents attached to this skill. Any agent
   using the skill inherits them. Every tick/untick autosaves the full ordered
   set (optimistic, rolled back on error). No reordering here. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, ErrorState, Icon, Skeleton } from "@devdigest/ui";
import type { Skill } from "@devdigest/shared";
import { useProjectDocs, useSetSkillContextDocs, useSkillContextDocs } from "../../../../../../lib/hooks/project-context";
import { useActiveRepo } from "../../../../../../lib/repo-context";
import { useToast } from "../../../../../../lib/toast";
import { buildAttachmentRows, filterRowsByPath, toggleAttachment } from "../../../../../../lib/project-context";
import { DocAttachmentList } from "../../../../../../components/project-docs/DocAttachmentList";
import { DocPreviewModal } from "../../../../../../components/project-docs/DocPreviewModal";
import { s } from "./styles";

export function ContextTab({ skill }: { skill: Skill }) {
  const t = useTranslations("context");
  const toast = useToast();
  const { repoId } = useActiveRepo();
  const docsQ = useProjectDocs(repoId);
  const attQ = useSkillContextDocs(skill.id);
  const save = useSetSkillContextDocs(skill.id);
  const [filter, setFilter] = React.useState("");
  const [previewPath, setPreviewPath] = React.useState<string | null>(null);

  if (attQ.isLoading) return <Skeleton height={160} />;
  if (attQ.isError || !attQ.data) {
    return <ErrorState body={t("skillTab.loadError")} onRetry={() => void attQ.refetch()} />;
  }

  const paths = attQ.data.paths;
  const listed = docsQ.data?.status === "ok" ? docsQ.data.docs : undefined;
  const rows = buildAttachmentRows(listed, paths);
  const shown = filterRowsByPath(rows, filter);
  const commit = (next: string[]) =>
    save.mutate(next, { onError: () => toast.error(t("skillTab.saveError")) });

  return (
    <div style={s.wrap}>
      <div style={s.head}>
        <h2 style={s.h2}>{t("skillTab.title")}</h2>
        <Badge color="var(--accent)" bg="var(--accent-bg)">
          {t("skillTab.count", { count: paths.length })}
        </Badge>
        <div style={s.search}>
          <Icon.Search size={13} style={s.searchIcon} />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t("skillTab.filterPlaceholder")}
            aria-label={t("skillTab.filterPlaceholder")}
            style={s.searchInput}
          />
        </div>
      </div>
      <p style={s.hint}>{t("skillTab.inheritNote")}</p>
      {!repoId && <p style={s.note}>{t("skillTab.noRepo")}</p>}
      {repoId && !docsQ.isLoading && !listed && <p style={s.note}>{t("skillTab.cannotList")}</p>}
      {repoId && docsQ.isLoading && <Skeleton height={80} />}
      {shown.length === 0 && listed && rows.length === 0 ? (
        <p style={s.note}>{t("skillTab.empty")}</p>
      ) : (
        <DocAttachmentList
          rows={shown}
          onToggle={(p) => commit(toggleAttachment(paths, p))}
          onPreview={setPreviewPath}
        />
      )}
      <div style={s.serializes}>
        <div style={s.label}>{t("skillTab.serializesAs")}</div>
        <pre className="mono" style={s.box} aria-label={t("skillTab.serializesAs")}>
          {[t("skillTab.serializesHeading"), ...paths.map((p) => `- ${p}`)].join("\n")}
        </pre>
      </div>
      {previewPath && repoId && (
        <DocPreviewModal repoId={repoId} path={previewPath} onClose={() => setPreviewPath(null)} />
      )}
    </div>
  );
}
