/* One installation of this agent in a repository (AC-114, 71, 78). Remote text is rendered as plain text. */
"use client";

import { useFormatter, useTranslations } from "next-intl";
import { Button, Icon } from "@devdigest/ui";
import type { CiInstallation } from "@devdigest/shared";
import { OUTCOME_COLOR, outcomeKey } from "@/lib/ci";
import { safeHttpUrl } from "@/lib/safe-url";
import { fileName } from "../../helpers";
import { s } from "../../styles";

export interface InstallationRowProps {
  item: CiInstallation;
  onOpen: (item: CiInstallation) => void;
  onRemove: (item: CiInstallation) => void;
}

export function InstallationRow({ item, onOpen, onRemove }: InstallationRowProps) {
  const t = useTranslations("ci");
  const format = useFormatter();
  const time = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "" : format.relativeTime(d);
  };
  const prLink = safeHttpUrl(item.pr_url);
  const checkText =
    item.check.state === "never" || item.check.state === "ok"
      ? null
      : t(`check.reason.${item.check.state}`, { time: item.check.next_check_at ? time(item.check.next_check_at) : "" });
  return (
    <li style={s.row}>
      <span style={s.repo}>
        <Icon.GitBranch size={16} aria-hidden="true" />
        {item.repo_full_name}
      </span>
      <span style={s.chip}>{t("ciTab.githubActions")}</span>
      <span style={{ ...s.chip, fontFamily: "var(--font-mono, monospace)" }} title={t("ciTab.workflowFile")}>
        {fileName(item.workflow_path)}
      </span>
      <span style={s.muted}>
        {t("ciTab.versions", { manifest: item.manifest_version, template: item.workflow_template_version })} · {t("ciTab.runner", { version: item.runner_version })}
      </span>
      {item.state !== "active" && <span style={s.warn}>{t(`status.${item.state}`)}</span>}
      {item.outdated && <span style={s.warn}>{t("status.outdated")}</span>}
      {prLink && (
        <a href={prLink} target="_blank" rel="noopener noreferrer" style={s.link}>
          {t("ciTab.prLink")}
        </a>
      )}
      {checkText && <span style={s.muted}>{checkText}</span>}
      <span style={s.rowRight}>
        {item.latest_run ? (
          <span>
            <span style={{ color: OUTCOME_COLOR[item.latest_run.outcome], fontWeight: 600, fontSize: 13 }}>{t(outcomeKey(item.latest_run.outcome))}</span>{" "}
            <span style={s.muted}>{time(item.latest_run.ran_at)}</span>
          </span>
        ) : (
          <span style={s.muted}>{t("ciTab.noRuns")}</span>
        )}
        <Button size="sm" onClick={() => onOpen(item)} aria-label={`${t("ciTab.rowEdit")} ${item.repo_full_name}`}>
          {t("ciTab.rowEdit")}
        </Button>
        <Button size="sm" kind="danger" onClick={() => onRemove(item)} aria-label={`${t("ciTab.remove")} ${item.repo_full_name}`}>
          {t("ciTab.remove")}
        </Button>
      </span>
    </li>
  );
}
