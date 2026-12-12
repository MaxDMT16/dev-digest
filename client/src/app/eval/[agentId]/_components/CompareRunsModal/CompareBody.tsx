/* CompareBody — loaded comparison: dataset warning, metric and cost cards, model/skill changes, prompt diff. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { EvalRunComparison } from "@devdigest/shared";
import { formatDeltaPp, formatEvalCost, formatMetric } from "@/lib/eval";
import { DeltaMark } from "./DeltaMark";
import { PromptDiff } from "./PromptDiff";
import { buildMetricRows, formatCostDelta } from "./helpers";
import { body, card, cap, fromValue, metricRow, mismatch, note, noteText, toValue } from "./styles";

function skillChangeKey(change: string): string {
  if (change === "added") return "compare.skillAdded";
  if (change === "removed") return "compare.skillRemoved";
  return "compare.skillVersion";
}

export function CompareBody({ cmp }: { cmp: EvalRunComparison }) {
  const t = useTranslations("eval");
  const na = t("metric.na");
  const metrics = buildMetricRows(cmp, {
    recall: t("metric.recall"),
    precision: t("metric.precision"),
    citation: t("compare.metricCitation"),
  });
  const costDelta = cmp.deltas.cost_usd;
  const unknown = t("cost.unknown");

  return (
    <div style={body}>
      {cmp.dataset_mismatch && (
        <div role="alert" style={mismatch}>
          <strong>{t("compare.datasetMismatch")}</strong>{" "}
          {t("compare.datasetMismatchDetail", { old: cmp.old.run.dataset_version, new: cmp.new.run.dataset_version })}
        </div>
      )}

      <div style={{ display: "flex", gap: 12 }}>
        {metrics.map((m) => (
          <div key={m.key} role="group" aria-label={m.label} style={card}>
            <div style={cap}>{m.label}</div>
            <div className="tnum" style={metricRow}>
              <span style={fromValue}>{formatMetric(m.from, na)}</span>
              <span aria-hidden="true">→</span>
              <span style={{ ...toValue, color: m.color }}>{formatMetric(m.to, na)}</span>
              <DeltaMark text={formatDeltaPp(m.delta)} sign={m.delta == null ? 0 : Math.round(m.delta * 100)} goodWhenUp />
            </div>
          </div>
        ))}
        <div role="group" aria-label={t("compare.cost")} style={card}>
          <div style={cap}>{t("compare.cost")}</div>
          <div className="tnum" style={metricRow}>
            <span style={fromValue}>{formatEvalCost(cmp.old.run.cost_usd, cmp.old.run.cost_partial, unknown)}</span>
            <span aria-hidden="true">→</span>
            <span style={toValue}>{formatEvalCost(cmp.new.run.cost_usd, cmp.new.run.cost_partial, unknown)}</span>
            <DeltaMark text={formatCostDelta(costDelta)} sign={costDelta == null ? 0 : Math.sign(costDelta)} goodWhenUp={false} />
          </div>
        </div>
      </div>

      {(cmp.model_changed || cmp.provider_changed) && (
        <div style={note}>
          <span style={cap}>{t("compare.model")}</span>{" "}
          {t("compare.modelChanged", {
            from: `${cmp.old.config.provider}/${cmp.old.config.model}`,
            to: `${cmp.new.config.provider}/${cmp.new.config.model}`,
          })}
        </div>
      )}

      <div style={note}>
        <div style={cap}>{t("compare.skills")}</div>
        {cmp.skill_changes == null ? (
          <p style={{ ...noteText, marginTop: 4 }}>{t("compare.skillsNotRecorded")}</p>
        ) : (
          <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
            {cmp.skill_changes.map((c) => (
              <li key={c.id}>
                {t(skillChangeKey(c.change), { name: c.name, from: c.old_version ?? "?", to: c.new_version ?? "?" })}
              </li>
            ))}
          </ul>
        )}
      </div>

      <PromptDiff cmp={cmp} />
    </div>
  );
}
