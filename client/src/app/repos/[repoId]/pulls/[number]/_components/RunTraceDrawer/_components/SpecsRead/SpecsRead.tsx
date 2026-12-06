/* SpecsRead — the "Specs read" value of the Configuration card: attached
   documents in prompt order with token estimates, plus the skipped list. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { RunTrace } from "@devdigest/shared";
import { formatTokenCount } from "@/lib/format-usage";
import { s } from "../../styles";

export function SpecsRead({ trace }: { trace: RunTrace }) {
  const t = useTranslations("runs");
  const included = trace.project_context?.included ?? [];
  const skipped = trace.project_context?.skipped ?? [];

  if (trace.specs_read.length === 0 && skipped.length === 0) {
    return <span style={s.specsNone}>{t("trace.config.none")}</span>;
  }

  return (
    <div style={s.specsList}>
      {trace.specs_read.map((path) => {
        const info = included.find((d) => d.path === path);
        return (
          <div key={path} style={s.specItem}>
            <span className="mono" style={s.spec}>
              {path}
            </span>
            {info && (
              <span style={s.specMeta}>{t("trace.config.tokens", { tokens: formatTokenCount(info.tokens) })}</span>
            )}
            {info?.truncated && <span style={s.specMeta}>{t("trace.config.truncated")}</span>}
          </div>
        );
      })}
      {skipped.length > 0 && (
        <>
          <span style={s.specSkippedLabel}>{t("trace.config.skipped")}</span>
          {skipped.map((d) => (
            <div key={d.path} style={s.specItem}>
              <span className="mono" style={s.spec}>
                {d.path}
              </span>
              <span style={s.specMeta}>{t(`trace.config.skipReason.${d.reason}`)}</span>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
