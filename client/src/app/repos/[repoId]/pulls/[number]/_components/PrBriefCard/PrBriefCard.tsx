"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, Skeleton } from "@devdigest/ui";
import type { PrFile, ReviewRecord } from "@devdigest/shared";
import { ApiError } from "@/lib/api";
import { useGenerateBrief, usePrBrief } from "@/lib/hooks/brief";
import { isFileInDiff, latestReviewSummary, shortSha } from "./helpers";
import { BriefHeader } from "./_components/BriefHeader";
import { RiskList } from "./_components/RiskList";
import { ReviewFocusList } from "./_components/ReviewFocusList";
import { MissingInputs } from "./_components/MissingInputs";
import { s } from "./styles";

interface PrBriefCardProps {
  prId: string | null;
  headSha: string | null | undefined;
  /** PR detail loaded and not refetching (gates the GET). */
  ready: boolean;
  files: readonly PrFile[] | undefined;
  reviews: readonly ReviewRecord[] | undefined;
  onNavigateToFile: (path: string, line: number | null) => void;
  /** Intent and Blast radius columns, rendered inside the card. */
  children?: React.ReactNode;
}

export function PrBriefCard({ prId, headSha, ready, files, reviews, onNavigateToFile, children }: PrBriefCardProps) {
  const t = useTranslations("brief");
  const { data } = usePrBrief(prId, headSha, ready);
  const generate = useGenerateBrief(prId, headSha);

  const brief = data?.brief ?? null;
  const pending = generate.isPending;
  const review = latestReviewSummary(reviews);

  const openFile = (path: string, line: number | null): boolean => {
    if (!isFileInDiff(files, path)) return false;
    onNavigateToFile(path, line);
    return true;
  };

  const errorText = generate.isError
    ? generate.error instanceof ApiError && generate.error.code === "config_error"
      ? t("card.missingKey")
      : t("card.error")
    : null;

  return (
    <section aria-label={t("card.title")} style={s.card}>
      <BriefHeader brief={brief} review={review} pending={pending} onRefresh={() => generate.mutate()} />

      {data?.stale && brief && <div style={s.notice}>{t("card.stale", { sha: shortSha(brief.head_sha) })}</div>}

      {errorText && (
        <div role="alert" style={s.error}>
          <span>{errorText}</span>
          <Button size="sm" onClick={() => generate.mutate()}>
            {t("card.retry")}
          </Button>
        </div>
      )}

      {pending ? (
        <div data-testid="brief-loading" aria-busy="true" aria-label={t("card.generating")} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <Skeleton height={14} />
          <Skeleton height={14} width="80%" />
        </div>
      ) : brief ? (
        <>
          <p style={s.summary}>{brief.summary}</p>
          <div style={s.twoCol}>
            <ReviewFocusList items={brief.review_focus} onOpenFile={openFile} />
            <RiskList risks={brief.risks} onOpenFile={openFile} />
          </div>
          <MissingInputs inputs={brief.inputs} />
        </>
      ) : (
        !errorText && (
          <div>
            <Button kind="primary" icon="Sparkles" disabled={!prId || !ready} onClick={() => generate.mutate()}>
              {t("card.generate")}
            </Button>
          </div>
        )
      )}

      {children}
    </section>
  );
}
