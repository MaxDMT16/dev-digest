/* Step 3 — triggers (AC-28/29), expected secrets (AC-30/31), post-results mode (AC-32) and the branch-protection note (AC-33).
   Changing an option regenerates the files, so it asks first when the workflow was edited (AC-20). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { CiPostAs, CiTrigger } from "@devdigest/shared";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ALL_TRIGGERS } from "../../hooks/useWizardState";
import type { StepProps } from "../../types";
import { s } from "../../styles";

const POST_AS: readonly CiPostAs[] = ["github_review", "pr_comment", "none"];

type Change = { triggers?: CiTrigger[]; postAs?: CiPostAs };

export function ConfigureStep({ state, dispatch }: StepProps) {
  const t = useTranslations("ci");
  const [pending, setPending] = React.useState<Change | null>(null);
  const change = (c: Change) => {
    if (state.workflowText !== null) setPending(c);
    else dispatch({ type: "options", ...c });
  };
  const toggle = (tr: CiTrigger) =>
    change({ triggers: ALL_TRIGGERS.filter((x) => (x === tr ? !state.triggers.includes(x) : state.triggers.includes(x))) });
  return (
    <div style={s.body}>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend style={{ ...s.sectionLabel, marginBottom: 8 }}>{t("exportWizard.configure.triggerLabel")}</legend>
        <div style={s.chips}>
          {ALL_TRIGGERS.map((tr) => {
            const on = state.triggers.includes(tr);
            return (
              <label key={tr} style={s.chip(on)}>
                <input type="checkbox" checked={on} onChange={() => toggle(tr)} />
                {on && <Icon.Check size={12} aria-hidden="true" />}
                {t(`exportWizard.configure.trigger.${tr}`)}
              </label>
            );
          })}
        </div>
        {state.triggers.length === 0 && (
          <p role="alert" style={{ ...s.notice("error"), marginTop: 8 }}>
            {t("exportWizard.configure.triggerNone")}
          </p>
        )}
      </fieldset>

      <section>
        <h3 style={{ ...s.sectionLabel, marginBottom: 8 }}>{t("exportWizard.secrets.heading")}</h3>
        <table style={s.table}>
          <thead>
            <tr>
              <th style={s.th}>{t("exportWizard.secrets.name")}</th>
              <th style={s.th}>{t("exportWizard.secrets.status")}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style={{ ...s.td, ...s.mono }}>{t("exportWizard.secrets.openrouter")}</td>
              {/* Whether the repository secret exists cannot be read from here: the status is always "unknown" (AC-31). */}
              <td style={s.td}>{t("exportWizard.secrets.unknown")} <span style={s.muted}>{t("exportWizard.secrets.openrouterHint")}</span></td>
            </tr>
            <tr>
              <td style={{ ...s.td, ...s.mono }}>{t("exportWizard.secrets.github")}</td>
              <td style={s.td}>{t("exportWizard.secrets.autoProvided")}</td>
            </tr>
          </tbody>
        </table>
        <p style={{ ...s.muted, marginTop: 8 }}>{t("exportWizard.secrets.note")}</p>
      </section>

      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend style={{ ...s.sectionLabel, marginBottom: 8 }}>{t("exportWizard.configure.postResultsLabel")}</legend>
        <div style={s.list}>
          {POST_AS.map((p) => (
            <label key={p} style={s.radioRow}>
              <input type="radio" name="post_as" value={p} checked={state.postAs === p} onChange={() => change({ postAs: p })} />
              {t(`exportWizard.configure.postAs.${p}`)}
              {p === "github_review" && <span style={s.pill}>{t("exportWizard.configure.postAs.recommended")}</span>}
            </label>
          ))}
        </div>
      </fieldset>

      <p style={s.notice("info")}>{t("exportWizard.configure.infoBox")}</p>

      {pending && (
        <ConfirmDialog
          title={t("exportWizard.configure.changeConfirmTitle")}
          message={t("exportWizard.configure.changeConfirmBody")}
          confirmLabel={t("exportWizard.configure.changeConfirmApply")}
          cancelLabel={t("exportWizard.configure.changeConfirmKeep")}
          onConfirm={() => {
            dispatch({ type: "options", ...pending, discardWorkflow: true });
            setPending(null);
          }}
          onCancel={() => setPending(null)}
        />
      )}
    </div>
  );
}
