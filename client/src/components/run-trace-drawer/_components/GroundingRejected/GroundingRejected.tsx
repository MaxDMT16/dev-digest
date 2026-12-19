/* GroundingRejected — findings the grounding check dropped (title, file:start–end,
   reason). Model-written text is rendered as plain text only. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { GroundingRejection } from "@devdigest/shared";
import { formatLocation } from "../../helpers";
import { s } from "../../styles";

export function GroundingRejected({ items }: { items: GroundingRejection[] | null | undefined }) {
  const t = useTranslations("runs");
  if (!items || items.length === 0) return <span style={s.noToolCalls}>{t("trace.rejected.empty")}</span>;
  return (
    <div>
      {items.map((r, i) => (
        <div key={i} style={s.rejectedRow}>
          <span style={s.callLabel}>{r.title || "—"}</span>
          <span className="mono" style={s.rejectedLoc}>
            {formatLocation(r.file, r.start_line, r.end_line) || t("trace.rejected.unknown")}
          </span>
          <span style={s.rejectedReason}>{r.reason || "—"}</span>
        </div>
      ))}
    </div>
  );
}
