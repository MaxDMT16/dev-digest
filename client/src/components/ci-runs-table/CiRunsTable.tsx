/* CiRunsTable — CI runs and notices (runs that produced no usable result) interleaved newest first.
   Shared by /ci-runs (`showAgent`) and the agent CI tab (`showAgent={false}`). SPEC-04 AC-81..83, 93, 111, 113, 137, 144.
   Everything from the artifact (titles, files, repo names) is rendered as plain text. */
"use client";

import React from "react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { CiRun, CiRunNotice } from "@devdigest/shared";
import {
  OUTCOME_COLOR,
  ciTimeline,
  conclusionKey,
  costLabel,
  durationParts,
  outcomeKey,
  prLink,
  rejectReasonKey,
  verdictKey,
} from "@/lib/ci";
import { safeHttpUrl } from "@/lib/safe-url";
import { s } from "./styles";

export interface CiRunsTableProps {
  runs: CiRun[];
  notices: CiRunNotice[];
  /** Show the Agent column (all-agents view). */
  showAgent: boolean;
}

const EXTERNAL = { target: "_blank", rel: "noopener noreferrer" } as const;

/** External link when the URL is http(s); plain text otherwise (the contract only says `string`). */
function ExternalLink({ url, children }: { url: string | null | undefined; children: React.ReactNode }) {
  const href = safeHttpUrl(url);
  return href ? (
    <a href={href} style={s.link} {...EXTERNAL}>
      {children}
    </a>
  ) : (
    <span>{children}</span>
  );
}

function Time({ iso }: { iso: string }) {
  const format = useFormatter();
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return <time dateTime={iso}>{format.relativeTime(date)}</time>;
}

function RunRow({ run, showAgent, columns }: { run: CiRun; showAgent: boolean; columns: number }) {
  const t = useTranslations("ci");
  const [open, setOpen] = React.useState(false);
  const link = prLink(run);
  const jobUrl = safeHttpUrl(run.job_url);
  const duration = durationParts(run.duration_ms);
  const hasFindings = run.findings.length > 0;
  const prLabel = t("runs.table.pr", { number: run.pr_number });
  const detailsId = `ci-run-findings-${run.id}`;
  return (
    <>
      <tr>
        <td style={s.td}>
          <span style={s.repo}>
            <Icon.GitBranch size={14} aria-hidden="true" />
            {run.repo_full_name}
          </span>
        </td>
        <td style={s.td}>
          {link.external ? (
            <ExternalLink url={link.href}>{prLabel}</ExternalLink>
          ) : (
            <Link href={link.href} style={s.link}>
              {prLabel}
            </Link>
          )}
          <div style={s.muted}>{t("runs.table.attempt", { number: run.run_attempt })}</div>
        </td>
        {showAgent && (
          <td style={s.td}>{run.agent.name ?? <span style={s.muted}>{t("runs.table.unknownAgent")}</span>}</td>
        )}
        <td style={s.td}>
          <span style={{ ...s.chip, color: OUTCOME_COLOR[run.outcome] }}>
            <span style={s.dot} aria-hidden="true" />
            {t(outcomeKey(run.outcome))}
          </span>
        </td>
        <td style={s.td}>{run.verdict ? t(verdictKey(run.verdict)) : <span style={s.muted}>{t("runs.table.unknownVerdict")}</span>}</td>
        <td style={s.td} className="tnum">
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            {hasFindings && (
              <button
                type="button"
                style={s.expander}
                aria-expanded={open}
                aria-controls={detailsId}
                aria-label={t(open ? "runs.table.hideFindings" : "runs.table.showFindings", { count: run.findings_count })}
                onClick={() => setOpen((v) => !v)}
              >
                {open ? <Icon.ChevronDown size={14} aria-hidden="true" /> : <Icon.ChevronRight size={14} aria-hidden="true" />}
              </button>
            )}
            <span>{run.findings_count}</span>
          </div>
          <div style={s.muted}>
            {t("runs.table.counts", {
              critical: run.counts.CRITICAL,
              warning: run.counts.WARNING,
              suggestion: run.counts.SUGGESTION,
            })}
          </div>
        </td>
        <td style={s.td} className="tnum">
          {costLabel(run.cost_usd, t("runs.costUnknown"))}
        </td>
        <td style={s.td} className="tnum">
          {duration ? t(duration.key, duration.values) : <span style={s.muted}>{t("runs.table.unknownDuration")}</span>}
        </td>
        <td style={s.td}>
          <ExternalLink url={jobUrl ?? run.run_url}>
            {t(jobUrl ? "runs.table.jobLink" : "runs.table.runLink")}
          </ExternalLink>
        </td>
        <td style={{ ...s.td, ...s.muted }}>
          <Time iso={run.ran_at} />
        </td>
      </tr>
      {open && hasFindings && (
        <tr>
          <td colSpan={columns} style={s.td} id={detailsId}>
            <ul style={s.findings}>
              {run.findings.map((f, i) => (
                <li key={`${f.file}:${f.start_line}:${i}`}>
                  <span style={s.muted}>
                    {t("runs.table.findingLine", { file: f.file, line: f.start_line })} · {t(`severity.${f.severity}`)}
                  </span>{" "}
                  {f.title}
                </li>
              ))}
            </ul>
          </td>
        </tr>
      )}
    </>
  );
}

function NoticeRow({ notice, columns }: { notice: CiRunNotice; columns: number }) {
  const t = useTranslations("ci");
  const key = notice.conclusion ? conclusionKey(notice.conclusion) : null;
  const conclusionText = notice.conclusion ? (key ? t(key) : notice.conclusion) : null;
  return (
    <tr>
      <td colSpan={columns} style={s.noticeCell}>
        <div style={s.noticeLine}>
          <Icon.AlertTriangle size={14} style={{ color: "var(--warn)" }} aria-hidden="true" />
          <strong>{t("runs.notice.title")}</strong>
          <span style={s.repo}>{notice.repo_full_name}</span>
          <span>{notice.pr_number != null ? t("runs.notice.pr", { number: notice.pr_number }) : t("runs.notice.noPr")}</span>
          {notice.agent_name && <span>{notice.agent_name}</span>}
          <span style={s.muted}>{t("runs.notice.attempt", { number: notice.run_attempt })}</span>
          <span>{t(rejectReasonKey(notice.reason))}</span>
          <span>{conclusionText ? t("runs.notice.conclusion", { conclusion: conclusionText }) : t("runs.notice.noConclusion")}</span>
          <ExternalLink url={notice.run_url}>{t("runs.notice.viewRun")}</ExternalLink>
          <span style={s.muted}>
            <Time iso={notice.ran_at} />
          </span>
        </div>
      </td>
    </tr>
  );
}

export function CiRunsTable({ runs, notices, showAgent }: CiRunsTableProps) {
  const t = useTranslations("ci");
  const items = React.useMemo(() => ciTimeline(runs, notices), [runs, notices]);
  const heads = [
    "repository",
    "pullRequest",
    ...(showAgent ? ["agent"] : []),
    "status",
    "verdict",
    "findings",
    "cost",
    "duration",
    "job",
    "time",
  ];
  const columns = heads.length;
  return (
    <div style={s.wrap}>
      <table style={s.table} aria-label={t("runs.table.caption")}>
        <thead>
          <tr>
            {heads.map((h) => (
              <th key={h} scope="col" style={s.th}>
                {t(`runs.table.${h}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((item) =>
            item.kind === "run" ? (
              <RunRow key={item.id} run={item.run} showAgent={showAgent} columns={columns} />
            ) : (
              <NoticeRow key={item.id} notice={item.notice} columns={columns} />
            ),
          )}
        </tbody>
      </table>
    </div>
  );
}

export default CiRunsTable;
