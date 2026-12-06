"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, CircularScore } from "@devdigest/ui";
import type { PrBriefRecord } from "@devdigest/shared";
import { formatTokenCount, formatUsd } from "@/lib/format-usage";
import type { ReviewSummaryLine } from "../../helpers";
import { s } from "../../styles";

interface BriefHeaderProps {
  brief: PrBriefRecord | null;
  review: ReviewSummaryLine | null;
  pending: boolean;
  onRefresh: () => void;
}

export function BriefHeader({ brief, review, pending, onRefresh }: BriefHeaderProps) {
  const t = useTranslations("brief");
  return (
    <>
      <div style={s.header}>
        <h2 style={s.heading}>{t("card.title")}</h2>
        {brief && (
          <div style={s.headerRight}>
            <span style={s.cost}>
              {t("card.cost", {
                tokensIn: formatTokenCount(brief.tokens_in),
                tokensOut: formatTokenCount(brief.tokens_out),
                cost: brief.cost_usd == null ? t("card.costUnknown") : formatUsd(brief.cost_usd),
              })}
            </span>
            <Button
              kind="ghost"
              size="sm"
              icon="RefreshCw"
              aria-label={t("card.refresh")}
              title={t("card.refresh")}
              disabled={pending}
              onClick={onRefresh}
            />
          </div>
        )}
      </div>
      {review && (
        <div style={s.verdictRow}>
          {review.score != null && <CircularScore score={review.score} size={36} stroke={4} />}
          <span>
            {t("verdictLine", {
              verdict: t(`verdict.${review.verdict}`),
              findings: review.findings,
              blockers: review.blockers,
            })}
          </span>
        </div>
      )}
    </>
  );
}
