/* ProjectContextView — read-only browser of the repository's project
   documents (specs/docs/insights). The only action is Refresh. */
"use client";

import { useMemo, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Button, EmptyState, ErrorState, Icon, Skeleton, TextInput } from "@devdigest/ui";
import { DocTypeBadge } from "@/components/project-docs/DocTypeBadge";
import { DocPreview } from "@/components/project-docs/DocPreview";
import { useProjectDocs } from "@/lib/hooks/project-context";
import { filterRowsByPath } from "@/lib/project-context";
import { s } from "./styles";

export function ProjectContextView({ repoId }: { repoId: string }) {
  const t = useTranslations("context");
  const format = useFormatter();
  const q = useProjectDocs(repoId);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | null>(null);

  const data = q.data;
  const docs = data?.docs;
  const rows = useMemo(() => filterRowsByPath(docs ?? [], search), [docs, search]);
  // Derive the selection from the loaded list: a path that vanished after a rescan is dropped.
  const selectedDoc = docs?.find((d) => d.path === selected) ?? null;
  const refreshing = q.isFetching && !q.isLoading;

  const refreshBtn = (
    <Button size="sm" icon="RefreshCw" loading={refreshing} onClick={() => void q.refetch()}>
      {refreshing ? t("page.refreshing") : t("page.refresh")}
    </Button>
  );

  function renderListBody() {
    if (q.isLoading) {
      return (
        <div role="status" aria-label={t("page.loading")} style={{ padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>
          <Skeleton height={32} />
          <Skeleton height={32} />
          <Skeleton height={32} />
        </div>
      );
    }
    if (!data) {
      return <ErrorState title={t("page.error")} onRetry={() => void q.refetch()} />;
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
              onClick={() => setSelected(d.path)}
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

  const hasList = data?.status === "ok";

  return (
    <div style={s.root}>
      <aside style={s.left}>
        <div style={s.leftHead}>
          <div>
            <h2 style={s.title}>{t("page.title")}</h2>
            {data && data.folders.length > 0 && <p className="mono" style={s.folders}>{data.folders.join(" · ")}</p>}
          </div>
          <div style={s.toolbar}>
            <div style={{ flex: 1 }}>
              <TextInput
                value={search}
                onChange={setSearch}
                placeholder={t("page.searchPlaceholder")}
                aria-label={t("page.searchPlaceholder")}
              />
            </div>
            {refreshBtn}
          </div>
        </div>
        {q.isError && data && (
          <div role="alert" style={{ ...s.note, display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ flex: 1 }}>{t("page.refreshError")}</span>
            <Button size="sm" onClick={() => void q.refetch()}>{t("page.retry")}</Button>
          </div>
        )}
        {hasList && data.truncated && (
          <p style={s.note}>{t("page.truncated", { shown: data.docs.length, total: data.total })}</p>
        )}
        {renderListBody()}
        {hasList && (
          <div style={s.footer}>
            <span>{t("page.indexed", { count: data.docs.length })}</span>
            <span>
              {t("page.lastScan", {
                when: format.dateTime(new Date(data.scanned_at), { dateStyle: "medium", timeStyle: "short" }),
              })}
            </span>
          </div>
        )}
      </aside>
      <section style={s.right}>
        {selectedDoc ? (
          <>
            <header style={s.rightHead}>
              <div style={{ minWidth: 0 }}>
                <h3 className="mono" style={s.docName}>{selectedDoc.name}</h3>
                <p className="mono" style={s.docPath}>{selectedDoc.path}</p>
              </div>
              <span style={s.usedBy}>{t("page.usedBy", { count: selectedDoc.used_by })}</span>
            </header>
            <div style={s.body}>
              <DocPreview key={selectedDoc.path} repoId={repoId} path={selectedDoc.path} />
            </div>
          </>
        ) : (
          <p style={s.centered}>{t("page.selectPrompt")}</p>
        )}
      </section>
    </div>
  );
}
