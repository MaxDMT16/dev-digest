"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { Risk } from "@devdigest/shared";
import { RISK_SEVERITY_META } from "../../constants";
import { parseFileRef } from "../../helpers";
import { s } from "../../styles";

interface RiskListProps {
  risks: readonly Risk[];
  /** Returns false (without navigating) when the file is not in the PR's diff. */
  onOpenFile: (path: string, line: number | null) => boolean;
}

export function RiskList({ risks, onOpenFile }: RiskListProps) {
  const t = useTranslations("brief");
  const [expanded, setExpanded] = React.useState<ReadonlySet<number>>(new Set());
  const [missing, setMissing] = React.useState<string | null>(null);

  const toggle = (i: number) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  return (
    <div style={s.col}>
      <h3 style={s.heading}>{t("risks.title")}</h3>
      {risks.length === 0 ? (
        <p style={s.muted}>{t("noRisks")}</p>
      ) : (
        <ul style={s.list}>
          {risks.map((risk, i) => {
            const meta = RISK_SEVERITY_META[risk.severity];
            const SevIcon = Icon[meta.icon];
            const open = expanded.has(i);
            const bodyId = `brief-risk-${i}`;
            return (
              <li key={`${risk.title}-${i}`} style={s.item}>
                <div style={s.itemRow}>
                  <span role="img" aria-label={t(`risks.severity.${risk.severity}`)} style={{ color: meta.color, display: "inline-flex" }}>
                    <SevIcon size={16} />
                  </span>
                  <span style={s.riskTitle}>{risk.title}</span>
                  <button
                    type="button"
                    style={s.iconBtn}
                    aria-expanded={open}
                    aria-controls={bodyId}
                    aria-label={t(open ? "risks.collapse" : "risks.expand")}
                    onClick={() => toggle(i)}
                  >
                    {open ? <Icon.ChevronDown size={16} /> : <Icon.ChevronRight size={16} />}
                  </button>
                </div>
                <div style={s.refs}>
                  {risk.file_refs.map((ref) => {
                    const { path, line } = parseFileRef(ref);
                    return (
                      <button
                        key={ref}
                        type="button"
                        style={{ ...s.linkBtn, padding: "1px 4px" }}
                        title={ref}
                        onClick={() => setMissing(onOpenFile(path, line) ? null : `${i}:${ref}`)}
                      >
                        <span style={s.path}>{ref}</span>
                      </button>
                    );
                  })}
                </div>
                {missing?.startsWith(`${i}:`) && (
                  <span role="status" style={{ ...s.notice, marginLeft: 26 }}>
                    {t("focus.notInDiff")}
                  </span>
                )}
                {open && (
                  <p id={bodyId} style={s.explanation}>
                    {risk.explanation}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
