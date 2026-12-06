/* FileCard — one collapsible file in the diff: header (path, +/- stat, comment
   count) and, when open, its parsed lines plus any outdated comments. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { PrFile } from "@/lib/types";
import { AUTO_EXPAND_MAX_LINES } from "../constants";
import { parsePatch, type Line } from "../helpers";
import {
  buildThreads,
  keysForLine,
  partitionThreads,
  type CommentThread,
  type DiffCommentApi,
} from "../comments";
import type { Severity } from "@devdigest/shared";
import { placeAnnotations, type DiffAnnotation, type DiffAnnotationApi } from "../annotations";
import { SEVERITY_RANK } from "../constants";
import { s, chevronFor } from "../styles";
import { CodeLine } from "../CodeLine";
import { OutdatedComments } from "../OutdatedComments";
import type { DiffFocus } from "../focus";

/** Threads anchored to a given parsed line (RIGHT=new, LEFT=old). */
function threadsForLine(ln: Line, matched: Map<string, CommentThread[]>): CommentThread[] {
  if (matched.size === 0) return [];
  const out: CommentThread[] = [];
  for (const key of keysForLine(ln)) {
    const list = matched.get(key);
    if (list) out.push(...list);
  }
  return out;
}

function topSeverity(list: DiffAnnotation[] | undefined): Severity | undefined {
  if (!list || list.length === 0) return undefined;
  return list.reduce((a, b) => (SEVERITY_RANK[b.severity] > SEVERITY_RANK[a.severity] ? b : a)).severity;
}

export function FileCard({
  file,
  commenting,
  annotations,
  focus,
}: {
  file: PrFile;
  focus?: DiffFocus | null;
  commenting?: DiffCommentApi;
  annotations?: DiffAnnotationApi;
}) {
  const t = useTranslations("shell");
  const focusHere = !!focus && focus.path === file.path ? focus : null;
  const [open, setOpen] = React.useState(
    !!focusHere || (file.additions ?? 0) + (file.deletions ?? 0) <= AUTO_EXPAND_MAX_LINES
  );
  const lines = React.useMemo(() => parsePatch(file.patch), [file.patch]);
  const cardRef = React.useRef<HTMLDivElement>(null);
  const headerRef = React.useRef<HTMLDivElement>(null);

  const focusLine = focusHere?.line ?? null;
  const lineRendered = focusLine !== null && lines.some((ln) => ln.kind !== "hunk" && ln.newNo === focusLine);
  const focusSeq = focusHere?.seq;
  const hasFocus = !!focusHere;
  // A focus request overrides auto-collapse and a manual collapse, on mount and on every new seq.
  React.useEffect(() => {
    if (!hasFocus) return;
    setOpen(true);
    headerRef.current?.focus({ preventScroll: true });
    if (!lineRendered) cardRef.current?.scrollIntoView({ block: "start" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasFocus, focusSeq]);
  const showMissingNotice = hasFocus && focusLine !== null && !lineRendered;

  // Group this file's comments into threads, then split into ones we can anchor
  // to a rendered line vs. "outdated" (GitHub dropped the line / it's not here).
  const comments = commenting?.comments;
  const { matched, outdated } = React.useMemo(() => {
    if (!comments) return { matched: new Map<string, CommentThread[]>(), outdated: [] };
    const fileThreads = buildThreads(comments.filter((c) => c.path === file.path));
    const renderedKeys = new Set<string>();
    for (const ln of lines) for (const k of keysForLine(ln)) renderedKeys.add(k);
    return partitionThreads(fileThreads, renderedKeys);
  }, [comments, file.path, lines]);

  const showFindings = !!annotations && annotations.show;
  const placed = React.useMemo(
    () => placeAnnotations(lines, annotations?.byPath.get(file.path) ?? []),
    [lines, annotations, file.path]
  );
  const flagged = showFindings && annotations.flaggedPaths.has(file.path);

  const commentCount = commenting
    ? commenting.comments.filter((c) => c.path === file.path).length
    : 0;

  return (
    <div ref={cardRef} style={s.fileCard}>
      <div ref={headerRef} tabIndex={-1} onClick={() => setOpen((o) => !o)} style={s.fileHeader}>
        <Icon.ChevronRight size={13} style={chevronFor(open)} />
        <Icon.FileText size={14} style={s.fileIcon} />
        <span className="mono" style={s.filePath}>
          {file.path}
        </span>
        <span className="mono tnum" style={s.fileStat}>
          <span style={s.addText}>+{file.additions}</span>{" "}
          <span style={s.delText}>−{file.deletions}</span>
        </span>
        {flagged && (
          <span
            role="img"
            aria-label={annotations.flaggedLabel}
            title={annotations.flaggedLabel}
            style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--warn)", flexShrink: 0 }}
          />
        )}
        {commentCount > 0 && (
          <span
            style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, color: "var(--text-muted)" }}
          >
            <Icon.MessageSquare size={12} />
            {commentCount}
          </span>
        )}
      </div>
      {open && (
        <div style={s.fileBody}>
          {showMissingNotice && focusHere && (
            <div role="status" style={s.noDiff}>
              {focusHere.missingLineNotice}
            </div>
          )}
          {lines.length === 0 ? (
            <div style={s.noDiff}>{t("diffViewer.noDiffText")}</div>
          ) : (
            lines.map((ln, i) => (
              <CodeLine
                key={i}
                ln={ln}
                path={file.path}
                focused={lineRendered && ln.kind !== "hunk" && ln.newNo === focusLine}
                focusSeq={focusSeq}
                threads={threadsForLine(ln, matched)}
                commenting={commenting}
                stripe={showFindings ? placed.stripes.get(i) : undefined}
                badge={showFindings ? topSeverity(placed.anchors.get(i)) : undefined}
                annotationNodes={
                  showFindings ? placed.anchors.get(i)?.map((a) => annotations.render(a.id)) : undefined
                }
              />
            ))
          )}
          {showFindings && placed.outside.length > 0 && (
            <div style={{ padding: "8px 12px", borderTop: "1px solid var(--border)" }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-muted)", marginBottom: 6 }}>
                {annotations.outsideDiffLabel(placed.outside.length)}
              </div>
              {placed.outside.map((a) => (
                <React.Fragment key={a.id}>{annotations.render(a.id)}</React.Fragment>
              ))}
            </div>
          )}
          {commenting && commenting.showComments && <OutdatedComments threads={outdated} />}
        </div>
      )}
    </div>
  );
}
