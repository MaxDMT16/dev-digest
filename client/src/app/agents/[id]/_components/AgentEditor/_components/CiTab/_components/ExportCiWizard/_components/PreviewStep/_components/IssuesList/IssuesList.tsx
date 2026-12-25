/* Problems the server found in the files: YAML error, policy violations, secrets, skill conflicts (AC-21, 24, 25, 124, 142).
   Shown as text; secret values are never available (only file, line and kind). */
"use client";

import { useTranslations } from "next-intl";
import type { CiPreview } from "@devdigest/shared";
import { FIX_KEY } from "../../../../helpers";
import { s } from "../../../../styles";

export function IssuesList({ preview }: { preview: CiPreview }) {
  const t = useTranslations("ci");
  const { yaml_error: yaml, policy_violations: policy, secret_findings: secrets, skill_conflicts: conflicts } = preview;
  return (
    <>
      {yaml && (
        <p role="alert" style={s.notice("error")}>
          {yaml.line != null
            ? t("exportWizard.preview.yamlErrorLine", { line: yaml.line, message: yaml.message })
            : t("exportWizard.preview.yamlError", { message: yaml.message })}
        </p>
      )}
      {policy.length > 0 && (
        <div role="alert" style={s.notice("error")}>
          <strong>{t("exportWizard.policy.heading")}</strong>
          <ul style={s.list}>
            {policy.map((v) => (
              <li key={`${v.rule}:${v.line ?? ""}`}>
                {t(`exportWizard.policy.${v.rule}`)}
                {v.line != null && ` (${t("exportWizard.policy.line", { line: v.line })})`}
              </li>
            ))}
          </ul>
        </div>
      )}
      {secrets.length > 0 && (
        <div role="alert" style={s.notice("error")}>
          <strong>{t("exportWizard.secretFindings.heading")}</strong>
          <ul style={s.list}>
            {secrets.map((f) => {
              const file = preview.files.find((x) => x.path === f.file);
              return (
                <li key={`${f.file}:${f.line}:${f.kind}`}>
                  {t("exportWizard.secretFindings.item", { file: f.file, line: f.line, kind: t(`exportWizard.secretKind.${f.kind}`) })}
                  {file && <div style={s.muted}>{t(`exportWizard.${FIX_KEY[file.kind]}`, { skill: file.skill_name ?? "" })}</div>}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {conflicts.length > 0 && (
        <div role="alert" style={s.notice("error")}>
          <strong>{t("exportWizard.preview.skillConflictsHeading")}</strong>
          <ul style={s.list}>
            {conflicts.map((c) => (
              <li key={`${c.agent_id}:${c.skill_slug}`}>
                {t("exportWizard.preview.skillConflict", { agent: c.agent_name, skill: c.skill_slug, installed: c.installed_version, exported: c.exported_version })}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
