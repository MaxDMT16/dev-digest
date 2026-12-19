/* Step 4 — install method (AC-42), PR blockers (AC-52, 53), existing PR (AC-46), permissions (AC-50, 97), PR failure (AC-51), zip (AC-48). */
"use client";

import { useTranslations } from "next-intl";
import { Button } from "@devdigest/ui";
import { apiErrorText } from "@/lib/ci";
import { CI_DOCS_URL } from "../../constants";
import { safeHttpUrl } from "@/lib/safe-url";
import { errorCode, errorDetail, installBlockers } from "../../helpers";
import type { InstallFlow } from "../../hooks/useInstallFlow";
import type { StepProps } from "../../types";
import { s } from "../../styles";

export interface InstallStepProps extends StepProps {
  flow: InstallFlow;
  /** Effective method: the zip when a PR cannot be opened. */
  mode: "pr" | "zip";
  onZip: () => void;
}

export function InstallStep({ state, dispatch, preview, flow, mode, onZip }: InstallStepProps) {
  const t = useTranslations("ci");
  const data = preview.data;
  const prBlocked = data?.open_pr_blocked ?? null;
  const blocked = installBlockers(data).length > 0;
  const existingUrl = state.confirmNewPr ? null : safeHttpUrl(data?.existing_pr?.url ?? errorDetail(flow.error, "pr_url"));
  const prUrl = safeHttpUrl(flow.pr?.pr_url);
  const code = errorCode(flow.error);
  const showError = !!flow.error && code !== "ci_open_pr_exists";
  return (
    <div style={s.body}>
      <h3 style={s.sectionLabel}>{t("exportWizard.install.heading")}</h3>
      <div role="radiogroup" aria-label={t("exportWizard.install.optionsLabel")} style={s.list}>
        <label style={s.card(mode === "pr", prBlocked !== null)}>
          <span style={s.radioRow}>
            <input type="radio" name="install_mode" checked={mode === "pr"} disabled={prBlocked !== null} onChange={() => dispatch({ type: "mode", mode: "pr" })} />
            <span style={s.cardTitle}>{t("exportWizard.install.prTitle")}</span>
            <span style={s.pill}>{t("exportWizard.install.prRecommended")}</span>
          </span>
          <span style={s.muted}>{t("exportWizard.install.prBody", { repo: data?.repo.full_name ?? "", count: data?.files.length ?? 0 })}</span>
          {prBlocked === "no_token" && <span style={s.muted}>{t("exportWizard.install.noToken")}</span>}
          {prBlocked === "too_many_files" && <span style={s.muted}>{t("exportWizard.install.tooManyFiles")}</span>}
        </label>
        <label style={s.card(mode === "zip", false)}>
          <span style={s.radioRow}>
            <input type="radio" name="install_mode" checked={mode === "zip"} onChange={() => dispatch({ type: "mode", mode: "zip" })} />
            <span style={s.cardTitle}>{t("exportWizard.install.zipTitle")}</span>
          </span>
          <span style={s.muted}>{t("exportWizard.install.zipBody")}</span>
        </label>
      </div>
      {mode === "pr" && <p style={s.muted}>{t("exportWizard.install.permissionsHint")}</p>}
      {blocked && (
        <p role="alert" style={s.notice("error")}>
          {t("exportWizard.install.blocked")}
        </p>
      )}
      {mode === "pr" && existingUrl && (
        <div role="alert" style={s.notice("warn")}>
          <strong>{t("exportWizard.install.existingPrTitle")}</strong>
          {data?.existing_pr && <p style={{ margin: "4px 0 8px" }}>{t("exportWizard.install.existingPrBody", { number: data.existing_pr.number })}</p>}
          <a href={existingUrl} target="_blank" rel="noopener noreferrer" style={s.link}>
            {t("exportWizard.install.openExistingPr")}
          </a>{" "}
          <Button size="sm" onClick={() => dispatch({ type: "confirmNewPr" })}>
            {t("exportWizard.install.createNewPr")}
          </Button>
        </div>
      )}
      {showError && (
        <div role="alert" style={s.notice("error")}>
          <p style={{ margin: "0 0 8px" }}>{apiErrorText(t, flow.error)}</p>
          {mode === "pr" && (
            <Button size="sm" onClick={onZip} disabled={flow.pending || blocked}>
              {t("exportWizard.install.downloadZip")}
            </Button>
          )}
        </div>
      )}
      {prUrl && (
        <div role="status" style={s.notice("info")}>
          <strong>{t("exportWizard.install.done")}</strong>
          <p style={{ margin: "4px 0" }}>{t("exportWizard.install.doneBody")}</p>
          <a href={prUrl} target="_blank" rel="noopener noreferrer" style={s.link}>
            {t("exportWizard.install.viewPr")}
          </a>
        </div>
      )}
      {flow.zipDone && (
        <p role="status" style={s.notice("info")}>
          {t("exportWizard.install.zipDone")}
        </p>
      )}
      <a href={CI_DOCS_URL} target="_blank" rel="noopener noreferrer" style={{ ...s.link, fontSize: 13 }}>
        {t("exportWizard.install.help")} →
      </a>
    </div>
  );
}
