/* CompareRunsModal — old vs new run: metric deltas, system prompt diff, model and skill changes,
   and Promote (SPEC-03 AC-71..AC-76, AC-89..AC-91, D15). Promote POSTs only after the confirmation. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, Skeleton } from "@devdigest/ui";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { FocusTrapModal } from "@/components/focus-trap";
import { apiErrorText, describeApiError } from "@/lib/eval";
import { useEvalCompare, usePromoteEvalRun } from "@/lib/hooks/evals";
import { useToast } from "@/lib/toast";
import { CompareBody } from "./CompareBody";
import { driftList, errorBox, footerRow, loadingBox } from "./styles";

export interface CompareRunsModalProps {
  agentId: string;
  oldRunId: string;
  newRunId: string;
  onClose: () => void;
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
        toast.error(apiErrorText(t, view));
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
          <div style={footerRow}>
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
          <div role="status" aria-label={t("compare.loading")} style={loadingBox}>
            <Skeleton height={80} />
            <Skeleton height={140} />
          </div>
        )}
        {isError && (
          <div role="alert" style={errorBox}>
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
                  <ul style={driftList}>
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
