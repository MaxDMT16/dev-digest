"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { BlastTotals } from "../../helpers";
import { s } from "./styles";

const STATS = ["symbols", "callers", "endpoints", "crons"] as const;

export function BlastSummary({ totals }: { totals: BlastTotals }) {
  const t = useTranslations("blast");
  return (
    <div style={s.row}>
      {STATS.map((k) => (
        <span key={k}>
          <span style={s.num}>{totals[k]}</span>
          {t(`stat.${k}`)}
        </span>
      ))}
    </div>
  );
}
