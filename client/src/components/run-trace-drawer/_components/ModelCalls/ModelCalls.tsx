/* ModelCalls — one row per model call of the run (label, model, in, out, cost, ms).
   Unknown values show "—", never 0 or $0.00. Everything is rendered as plain text. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { ModelCallTrace } from "@devdigest/shared";
import { formatTokenCount, formatUsd } from "@/lib/format-usage";
import { formatMs } from "../../helpers";
import { s } from "../../styles";

export function ModelCalls({ calls }: { calls: ModelCallTrace[] | null | undefined }) {
  const t = useTranslations("runs");
  if (!calls || calls.length === 0) return <span style={s.noToolCalls}>{t("trace.modelCalls.empty")}</span>;
  return (
    <div>
      {calls.map((c, i) => (
        <div key={i} style={s.callRow}>
          <span style={s.callLabel}>{c.label}</span>
          <span className="mono" style={s.callMeta}>
            {t("trace.modelCalls.model")}: {c.model ?? "—"}
          </span>
          <span className="tnum" style={s.callMeta}>
            {t("trace.modelCalls.in")}: {formatTokenCount(c.tokens_in)}
          </span>
          <span className="tnum" style={s.callMeta}>
            {t("trace.modelCalls.out")}: {formatTokenCount(c.tokens_out)}
          </span>
          <span className="tnum" style={s.callMeta}>
            {t("trace.modelCalls.cost")}: {formatUsd(c.cost_usd)}
          </span>
          <span className="tnum" style={s.callMeta}>
            {t("trace.modelCalls.time")}: {formatMs(c.ms)}
          </span>
        </div>
      ))}
    </div>
  );
}
