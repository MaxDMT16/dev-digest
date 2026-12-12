/* CompareRunsModal — old vs new run: metric deltas, system prompt diff, model and skill changes,
   and Promote (SPEC-03 AC-71..AC-76, AC-89..AC-91, D15). Promote POSTs only after the confirmation. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, Skeleton } from "@devdigest/ui";
import type { EvalRunComparison } from "@devdigest/shared";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { FocusTrapModal } from "@/components/focus-trap";
import { describeApiError, formatDeltaPp, formatEvalCost, formatMetric } from "@/lib/eval";
import { formatUsd } from "@/lib/format-usage";
import { useEvalCompare, usePromoteEvalRun } from "@/lib/hooks/evals";
import { lineDiff } from "@/lib/line-diff";
import { useToast } from "@/lib/toast";
import { METRIC_COLOR } from "@/app/eval/helpers";

export interface CompareRunsModalProps {
  agentId: string;
  oldRunId: string;
  newRunId: string;
  onClose: () => void;
}

const card: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  padding: "14px 16px",
  background: "var(--bg-surface)",
  border: "1px solid var(--border)",
  borderRadius: 9,
};
const cap: React.CSSProperties = { fontSize: 11, fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase", color: "var(--text-muted)" };

function DeltaMark({ text, sign, goodWhenUp }: { text: string | null; sign: number; goodWhenUp: boolean }) {
  const t = useTranslations("eval");
  if (text == null) return <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{t("compare.deltaNone")}</span>;
  const color = sign === 0 ? "var(--text-muted)" : sign > 0 === goodWhenUp ? "var(--ok)" : "var(--crit)";
  const accessible = sign === 0 ? t("delta.same") : t(sign > 0 ? "compare.deltaUp" : "compare.deltaDown", { value: text.replace(/^[+-]/, "") });
  return (
    <span aria-label={accessible} role="img" style={{ fontSize: 13, fontWeight: 600, color }}>
      <span aria-hidden="true">
        {sign === 0 ? "" : sign > 0 ? "▲ " : "▼ "}
        {text.replace(/^[+-]/, "")}
      </span>
    </span>
  );
}

function CompareBody({ cmp }: { cmp: EvalRunComparison }) {
  const t = useTranslations("eval");
  const na = t("metric.na");
  const oldV = cmp.old.config.config_version;
  const newV = cmp.new.config.config_version;
  const diff = React.useMemo(
    () => lineDiff(cmp.old.config.system_prompt, cmp.new.config.system_prompt),
    [cmp.old.config.system_prompt, cmp.new.config.system_prompt],
  );
  const changed = diff.some((l) => l.kind !== "same");

  const metrics = [
    { key: "recall", label: t("metric.recall"), color: METRIC_COLOR.recall, from: cmp.old.run.metrics.recall, to: cmp.new.run.metrics.recall, delta: cmp.deltas.recall },
    { key: "precision", label: t("metric.precision"), color: METRIC_COLOR.precision, from: cmp.old.run.metrics.precision, to: cmp.new.run.metrics.precision, delta: cmp.deltas.precision },
    { key: "citation", label: t("compare.metricCitation"), color: METRIC_COLOR.citation_accuracy, from: cmp.old.run.metrics.citation_accuracy, to: cmp.new.run.metrics.citation_accuracy, delta: cmp.deltas.citation_accuracy },
  ];
  const costDelta = cmp.deltas.cost_usd;
  const costText = costDelta == null ? null : `${costDelta > 0 ? "+" : costDelta < 0 ? "-" : ""}${formatUsd(Math.abs(costDelta))}`;
  const unknown = t("cost.unknown");

  return (
    <div style={{ padding: "18px 24px", display: "grid", gap: 16 }}>
      {cmp.dataset_mismatch && (
        <div role="alert" style={{ padding: "10px 14px", borderRadius: 8, border: "1px solid var(--warn)", background: "rgba(245,158,11,0.08)", fontSize: 13 }}>
          <strong>{t("compare.datasetMismatch")}</strong>{" "}
          {t("compare.datasetMismatchDetail", { old: cmp.old.run.dataset_version, new: cmp.new.run.dataset_version })}
        </div>
      )}

      <div style={{ display: "flex", gap: 12 }}>
        {metrics.map((m) => (
          <div key={m.key} role="group" aria-label={m.label} style={card}>
            <div style={cap}>{m.label}</div>
            <div className="tnum" style={{ display: "flex", alignItems: "baseline", gap: 8, marginTop: 8 }}>
              <span style={{ color: "var(--text-muted)" }}>{formatMetric(m.from, na)}</span>
              <span aria-hidden="true">→</span>
              <span style={{ fontSize: 22, fontWeight: 700, color: m.color }}>{formatMetric(m.to, na)}</span>
              <DeltaMark text={formatDeltaPp(m.delta)} sign={m.delta == null ? 0 : Math.round(m.delta * 100)} goodWhenUp />
            </div>
          </div>
        ))}
        <div role="group" aria-label={t("compare.cost")} style={card}>
          <div style={cap}>{t("compare.cost")}</div>
          <div className="tnum" style={{ display: "flex", alignItems: "baseline", gap: 8, marginTop: 8 }}>
            <span style={{ color: "var(--text-muted)" }}>{formatEvalCost(cmp.old.run.cost_usd, cmp.old.run.cost_partial, unknown)}</span>
            <span aria-hidden="true">→</span>
            <span style={{ fontSize: 22, fontWeight: 700 }}>{formatEvalCost(cmp.new.run.cost_usd, cmp.new.run.cost_partial, unknown)}</span>
            <DeltaMark text={costText} sign={costDelta == null ? 0 : Math.sign(costDelta)} goodWhenUp={false} />
          </div>
        </div>
      </div>

      {(cmp.model_changed || cmp.provider_changed) && (
        <div style={{ fontSize: 13 }}>
          <span style={cap}>{t("compare.model")}</span>{" "}
          {t("compare.modelChanged", {
            from: `${cmp.old.config.provider}/${cmp.old.config.model}`,
            to: `${cmp.new.config.provider}/${cmp.new.config.model}`,
          })}
        </div>
      )}

      <div style={{ fontSize: 13 }}>
        <div style={cap}>{t("compare.skills")}</div>
        {cmp.skill_changes == null ? (
          <p style={{ color: "var(--text-secondary)", marginTop: 4 }}>{t("compare.skillsNotRecorded")}</p>
        ) : (
          <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
            {cmp.skill_changes.map((c) => (
              <li key={c.id}>
                {c.change === "added"
                  ? t("compare.skillAdded", { name: c.name })
                  : c.change === "removed"
                    ? t("compare.skillRemoved", { name: c.name })
                    : t("compare.skillVersion", { name: c.name, from: c.old_version ?? "?", to: c.new_version ?? "?" })}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <div style={{ ...cap, marginBottom: 8 }}>{t("compare.promptDiff")}</div>
        <div style={{ display: "flex", gap: 14, fontSize: 12, color: "var(--text-secondary)", marginBottom: 8 }}>
          <span>− {t("compare.legendOld", { version: oldV })}</span>
          <span>+ {t("compare.legendNew", { version: newV })}</span>
        </div>
        {changed ? (
          <div
            role="region"
            aria-label={t("compare.promptDiff")}
            tabIndex={0}
            style={{ maxHeight: 260, overflow: "auto", padding: 14, background: "var(--bg-base, #0a0a0a)", border: "1px solid var(--border)", borderRadius: 9, fontFamily: "var(--font-mono, monospace)", fontSize: 13, lineHeight: 1.6, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
          >
            {diff.map((l, i) =>
              l.kind === "add" ? (
                <ins key={i} style={{ display: "block", textDecoration: "none", background: "rgba(34,197,94,0.15)" }}>
                  {"+ "}
                  {l.text}
                </ins>
              ) : l.kind === "del" ? (
                <del key={i} style={{ display: "block", textDecoration: "none", background: "rgba(239,68,68,0.15)" }}>
                  {"− "}
                  {l.text}
                </del>
              ) : (
                <div key={i}>
                  {"  "}
                  {l.text}
                </div>
              ),
            )}
          </div>
        ) : (
          <p style={{ fontSize: 13, color: "var(--text-secondary)" }}>{t("compare.promptUnchanged")}</p>
        )}
      </div>
    </div>
  );
}

export function CompareRunsModal({ agentId, oldRunId, newRunId, onClose }: CompareRunsModalProps) {
  const t = useTranslations("eval");
  const toast = useToast();
  const { data: cmp, isLoading, isError, error, refetch } = useEvalCompare(agentId, oldRunId, newRunId);
  const promote = usePromoteEvalRun(agentId);
  const [confirming, setConfirming] = React.useState(false);

  const onPromote = () => {
    if (!cmp) return;
    promote.mutate(cmp.promote.run_id, {
      onSuccess: (res) => {
        setConfirming(false);
        toast.success(t("promote.success", { version: res.version }));
        if (res.skipped_skills.length > 0) toast.info(t("promote.skippedSkills", { names: res.skipped_skills.join(", ") }));
        onClose();
      },
      onError: (err) => {
        setConfirming(false);
        const view = describeApiError(err);
        toast.error(view.key ? t(`errors.${view.key}`) : (view.message ?? t("errors.generic")));
      },
    });
  };

  const title = cmp
    ? t("compare.titleVersions", { old: cmp.old.config.config_version, new: cmp.new.config.config_version })
    : t("compare.title");
  const current = cmp?.promote.is_current_config ?? false;

  return (
    <>
      <FocusTrapModal
        width={920}
        title={title}
        subtitle={cmp ? t("compare.subtitle", { cases: cmp.new.run.case_count }) : undefined}
        onClose={onClose}
        footer={
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Button kind="secondary" onClick={onClose}>
              {t("compare.close")}
            </Button>
            {cmp && (
              <Button kind="primary" icon="GitBranch" disabled={current} onClick={() => setConfirming(true)}>
                {t("compare.promote", { version: cmp.promote.config_version })}
              </Button>
            )}
            {current && <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>{t("compare.alreadyCurrent")}</span>}
          </div>
        }
      >
        {isLoading && (
          <div role="status" aria-label={t("compare.loading")} style={{ padding: "18px 24px", display: "grid", gap: 12 }}>
            <Skeleton height={80} />
            <Skeleton height={140} />
          </div>
        )}
        {isError && (
          <div role="alert" style={{ padding: "18px 24px", fontSize: 13, color: "var(--crit)", display: "flex", alignItems: "center", gap: 12 }}>
            <span>{t("compare.loadError")}</span>
            {describeApiError(error).retryable && (
              <Button kind="secondary" size="sm" onClick={() => void refetch()}>
                {t("errors.retry")}
              </Button>
            )}
          </div>
        )}
        {cmp && <CompareBody cmp={cmp} />}
      </FocusTrapModal>
      {confirming && cmp && (
        <ConfirmDialog
          title={t("promote.title", { version: cmp.promote.config_version })}
          message={
            <div style={{ display: "grid", gap: 10 }}>
              <p>{t("promote.message", { version: cmp.promote.config_version })}</p>
              {!cmp.promote.skills_recorded && <p>{t("promote.skillsNotRecorded")}</p>}
              {cmp.promote.skill_drift.length > 0 && (
                <div>
                  <p style={{ fontWeight: 600 }}>{t("promote.drift.title")}</p>
                  <ul style={{ margin: "6px 0 0", paddingLeft: 18, maxHeight: 140, overflowY: "auto", overflowWrap: "anywhere" }}>
                    {cmp.promote.skill_drift.map((d) => (
                      <li key={d.id}>
                        {d.current_version == null
                          ? t("promote.drift.missing", { name: d.name })
                          : t("promote.drift.changed", { name: d.name, runVersion: d.run_version, currentVersion: d.current_version })}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          }
          confirmLabel={t("promote.confirm")}
          cancelLabel={t("promote.cancel")}
          pending={promote.isPending}
          onConfirm={onPromote}
          onCancel={() => setConfirming(false)}
        />
      )}
    </>
  );
}

export default CompareRunsModal;
