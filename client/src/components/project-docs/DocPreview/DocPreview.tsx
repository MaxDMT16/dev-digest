/* DocPreview — read-only preview of one project document. Content is
   untrusted repository text: it only ever goes through the vendored
   `Markdown` renderer (raw HTML is not rendered, images are inert). */
"use client";

import { useTranslations } from "next-intl";
import { Button, ErrorState, Markdown, Skeleton } from "@devdigest/ui";
import { useProjectDocContent } from "../../../lib/hooks/project-context";
import { formatBytes } from "./helpers";

export function DocPreview({ repoId, path }: { repoId: string; path: string }) {
  const t = useTranslations("context");
  const q = useProjectDocContent(repoId, path);

  if (q.isLoading) return <Skeleton height={120} />;
  if (q.isError || !q.data) {
    return <ErrorState body={t("preview.error")} onRetry={() => void q.refetch()} />;
  }
  const d = q.data;
  if (d.status === "too_large") {
    return <p role="status" style={{ color: "var(--text-secondary)" }}>{t("preview.tooLarge", { size: formatBytes(d.size_bytes) })}</p>;
  }
  if (d.status === "missing") {
    return (
      <div role="status" style={{ display: "flex", flexDirection: "column", gap: 10, alignItems: "flex-start" }}>
        <p style={{ color: "var(--text-secondary)", margin: 0 }}>{t("preview.missing")}</p>
        <Button size="sm" icon="RefreshCw" onClick={() => void q.refetch()}>
          {t("preview.refresh")}
        </Button>
      </div>
    );
  }
  return <Markdown>{d.content}</Markdown>;
}
