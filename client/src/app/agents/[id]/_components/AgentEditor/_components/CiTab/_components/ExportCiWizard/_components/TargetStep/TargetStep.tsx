/* Step 1 — target (only GitHub Actions is selectable, AC-6/7/8) and repository (AC-9). */
"use client";

import { useTranslations } from "next-intl";
import { Icon, SelectInput } from "@devdigest/ui";
import { useRepos } from "@/lib/hooks";
import { apiErrorText } from "@/lib/ci";
import { errorCode } from "../../helpers";
import type { StepProps } from "../../types";
import { s } from "../../styles";
import { TARGETS } from "./constants";

export function TargetStep({ state, dispatch, preview }: StepProps) {
  const t = useTranslations("ci");
  const repos = useRepos();
  const code = errorCode(preview.error);
  const providerBlocked = code === "ci_provider_unsupported" || preview.data?.provider_supported === false;
  const options = [{ value: "", label: t("exportWizard.target.repoPlaceholder") }, ...(repos.data ?? []).map((r) => ({ value: r.id, label: r.full_name }))];
  return (
    <div style={s.body}>
      <div role="radiogroup" aria-label={t("exportWizard.target.groupLabel")} style={s.grid2}>
        {TARGETS.map((target) => {
          const selected = target.key === "gha";
          return (
            <button
              key={target.key}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={target.disabled}
              style={s.card(selected, target.disabled)}
              onClick={() => undefined /* gha is the only enabled target and already selected */}
            >
              <span style={s.cardTitle}>
                <Icon.Workflow size={16} aria-hidden="true" />
                {t(`exportWizard.target.${target.key}`)}
                {target.recommended && <span style={s.pill}>{t("exportWizard.target.recommended")}</span>}
                {target.disabled && <span style={s.soon}>{t("exportWizard.target.soon")}</span>}
              </span>
              <span style={{ ...s.muted, ...(target.key === "gha" ? {} : s.mono) }}>{t(`exportWizard.target.${target.key}Desc`)}</span>
            </button>
          );
        })}
      </div>
      <label style={s.label}>
        {t("exportWizard.target.repoLabel")}
        <SelectInput value={state.repoId} onChange={(v) => dispatch({ type: "repo", repoId: v })} options={options} mono={false} />
      </label>
      {repos.data?.length === 0 && <p style={s.muted}>{t("exportWizard.target.noRepos")}</p>}
      {preview.data?.existing_installation_id && <p style={s.notice("info")}>{t("exportWizard.target.updatesHint")}</p>}
      {providerBlocked && (
        <p role="alert" style={s.notice("error")}>
          {t("exportWizard.target.providerError")}
        </p>
      )}
      {code === "ci_slug_taken" && (
        <p role="alert" style={s.notice("error")}>
          {apiErrorText(t, preview.error)}
        </p>
      )}
    </div>
  );
}
