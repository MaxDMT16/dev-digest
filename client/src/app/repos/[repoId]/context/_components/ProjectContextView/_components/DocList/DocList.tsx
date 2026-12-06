/* DocList — left-pane body of ProjectContextView: loading, error, not-cloned,
   empty, no-match and the selectable document list. */
"use client";

import { useTranslations } from "next-intl";
import { ErrorState, Icon, Skeleton } from "@devdigest/ui";
import type { ProjectDoc, ProjectDocList } from "@devdigest/shared";
import { DocTypeBadge } from "@/components/project-docs/DocTypeBadge";
import { s } from "./styles";

export interface DocListProps {
  isLoading: boolean;
  data: ProjectDocList | undefined;
  rows: ProjectDoc[];
  selected: string | null;
  onSelect: (path: string) => void;
  onRetry: () => void;
}

export function DocList({ isLoading, data, rows, selected, onSelect, onRetry }: DocListProps) {
  const t = useTranslations("context");

  if (isLoading) {
    return (
      <div role="status" aria-label={t("page.loading")} style={{ padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>
        <Skeleton height={32} />
        <Skeleton height={32} />
        <Skeleton height={32} />
      </div>
    );
  }
  if (!data) {
    return <ErrorState title={t("page.error")} onRetry={onRetry} />;
  }
  if (data.status === "no_clone") return <p style={s.centered}>{t("page.notCloned")}</p>;
  if (data.docs.length === 0) {
    return <p style={s.centered}>{t("page.empty", { folders: data.folders.join(", ") })}</p>;
  }
  if (rows.length === 0) return <p style={s.centered}>{t("page.noMatches")}</p>;
  return (
    <ul style={s.list}>
      {rows.map((d) => (
        <li key={d.path}>
          <button
            type="button"
            aria-current={d.path === selected ? "true" : undefined}
            onClick={() => onSelect(d.path)}
            title={d.path}
            style={{ ...s.row, ...(d.path === selected ? s.rowSelected : null) }}
          >
            <Icon.FileText size={14} />
            <span style={s.rowText}>
              <span className="mono" style={s.rowName}>{d.name}</span>
              <span className="mono" style={s.rowDir}>{d.dir || "/"}</span>
            </span>
            <DocTypeBadge type={d.type} />
          </button>
        </li>
      ))}
    </ul>
  );
}
