"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { SectionLabel, Button, Toggle, Skeleton } from "@devdigest/ui";
import {
  DiffViewer,
  type DiffAnnotation,
  type DiffAnnotationApi,
  type DiffCommentApi,
  type DiffFocus,
} from "@/components/diff-viewer";
import { usePrComments, useCreatePrComment, useFindingAction } from "@/lib/hooks/reviews";
import { useSmartDiff } from "@/lib/hooks/smart-diff";
import { hasCompletedReview, latestReviewFindings } from "@/lib/findings";
import { notify } from "@/lib/toast";
import type { PrFile, ReviewRecord, Severity } from "@devdigest/shared";
import { FindingCard } from "@/components/finding-card";
import { SmartDiff, flaggedPaths } from "../SmartDiff";
import { s } from "./styles";

interface DiffTabProps {
  prId: string | null;
  filesCount: number;
  files: PrFile[];
  headSha: string | null;
  repoFullName: string | null;
  reviews: ReviewRecord[] | undefined;
  /** PR detail is loaded and not mid-refetch: safe to fetch the smart diff. */
  detailReady: boolean;
  /** Inline commenting is offered only on open PRs (GitHub rejects otherwise). */
  canComment?: boolean;
  /** Open this file (and line) from outside, e.g. the PR Brief. */
  focus?: { path: string; line: number | null; seq: number } | null;
}

export function DiffTab({
  prId,
  filesCount,
  files,
  headSha,
  repoFullName,
  reviews,
  detailReady,
  canComment,
  focus,
}: DiffTabProps) {
  const t = useTranslations("prReview");
  const tBrief = useTranslations("brief");
  const { data: comments } = usePrComments(prId);
  const create = useCreatePrComment(prId);
  const action = useFindingAction();
  const smart = useSmartDiff(prId, headSha, detailReady);

  const [originalOrder, setOriginalOrder] = React.useState(false);
  // null = untouched: visible only when finding annotations exist.
  const [commentsChoice, setCommentsChoice] = React.useState<boolean | null>(null);

  const reviewList = reviews ?? [];
  const findings = React.useMemo(() => latestReviewFindings(reviewList), [reviews]);
  const reviewed = hasCompletedReview(reviewList);
  // Dots and group counters count OPEN findings only (same rule as the server's finding_lines);
  // dismissed ones stay visible inline as muted cards.
  const flagged = React.useMemo(
    () => flaggedPaths(findings.filter((f) => !f.dismissed_at)),
    [findings],
  );

  const commentCount = comments?.length ?? 0;
  const totalComments = commentCount + findings.length;
  const showComments = commentsChoice ?? findings.length > 0;

  const annotations: DiffAnnotationApi = React.useMemo(() => {
    const byPath = new Map<string, DiffAnnotation[]>();
    const byId = new Map(findings.map((f) => [f.id, f]));
    for (const f of findings) {
      const list = byPath.get(f.file) ?? [];
      list.push({
        id: f.id,
        severity: f.severity as Severity,
        startLine: f.start_line,
        endLine: f.end_line ?? f.start_line,
      });
      byPath.set(f.file, list);
    }
    return {
      byPath,
      flaggedPaths: flagged,
      show: showComments,
      render: (id) => {
        const f = byId.get(id);
        if (!f) return null;
        return (
          <FindingCard
            f={f}
            compact
            defaultExpanded
            pending={action.isPending}
            repoFullName={repoFullName}
            headSha={headSha}
            onAction={(kind, reply) =>
              action.mutate({ findingId: f.id, action: kind, reply, prId: prId ?? undefined })
            }
          />
        );
      },
      outsideDiffLabel: (count) => t("smartDiff.outsideDiffTitle", { count }),
      flaggedLabel: t("smartDiff.hasFindings"),
    };
  }, [findings, flagged, showComments, action, repoFullName, headSha, prId, t]);

  const commenting: DiffCommentApi = {
    comments: comments ?? [],
    canComment: !!canComment && !!prId,
    showComments,
    posting: create.isPending,
    onSubmit: async (input) => {
      try {
        const res = await create.mutateAsync(input);
        setCommentsChoice(true); // a just-posted comment shouldn't stay hidden
        return res;
      } catch (err) {
        notify.error(err instanceof Error ? err.message : "Couldn't post the comment to GitHub.");
        throw err;
      }
    },
  };

  const diffFocus: DiffFocus | null = React.useMemo(
    () =>
      focus
        ? {
            ...focus,
            missingLineNotice: tBrief("focus.lineNotShown", { line: focus.line ?? 0, file: focus.path }),
          }
        : null,
    [focus, tBrief],
  );

  const smartMode = !originalOrder && !smart.isError;
  const loading = smartMode && !smart.data;

  return (
    <section>
      <SectionLabel
        icon="Code"
        right={
          <div style={s.toolbar}>
            <label style={s.switchLabel}>
              {t("smartDiff.originalOrder")}
              <Toggle on={originalOrder} onChange={setOriginalOrder} size={14} />
            </label>
            {totalComments > 0 && (
              <Button
                kind="ghost"
                size="sm"
                icon={showComments ? "EyeOff" : "Eye"}
                onClick={() => setCommentsChoice(!showComments)}
              >
                {t(showComments ? "smartDiff.hideComments" : "smartDiff.showComments", {
                  count: totalComments,
                })}
              </Button>
            )}
          </div>
        }
      >
        {smartMode ? t("smartDiff.groupedByRole") : t("smartDiff.filesChanged", { count: filesCount })}
      </SectionLabel>
      {smart.isError && !originalOrder && <div role="status" style={s.notice}>{t("smartDiff.loadError")}</div>}
      {loading ? (
        <div style={s.skeleton}>
          <Skeleton height={36} />
          <Skeleton height={36} />
          <Skeleton height={36} />
        </div>
      ) : smartMode && smart.data ? (
        <SmartDiff
          groups={smart.data.groups}
          files={files}
          reviewed={reviewed}
          flagged={flagged}
          commenting={commenting}
          annotations={annotations}
          focus={diffFocus}
        />
      ) : (
        <DiffViewer files={files} commenting={commenting} annotations={annotations} focus={diffFocus} />
      )}
    </section>
  );
}
