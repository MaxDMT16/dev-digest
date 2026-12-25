/* /multi-agent/:id — results of one multi-agent run: header, Columns or Tabs, "Where agents disagree", and the
   trace drawer (AC-44..57, AC-65..70). Server data stays in the query cache (polls while running, AC-45). */
"use client";

import React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button, ErrorState, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import RunTraceDrawer from "@/components/run-trace-drawer";
import { ApiError } from "@/lib/api";
import { useMultiAgentRun } from "@/lib/hooks/multi-agent";
import { isRunActive } from "@/lib/multi-agent";
import { ColumnsView } from "../ColumnsView";
import { DisagreeBlock } from "../DisagreeBlock";
import { ResultsHeader } from "../ResultsHeader";
import { TabsView } from "../TabsView";
import { useViewMode } from "./hooks/useViewMode";

const pad: React.CSSProperties = { padding: "24px 32px 44px" };

export function MultiAgentResultsView({ id }: { id: string }) {
  const t = useTranslations("multiAgentResults");
  const { data: run, isLoading, isError, error, refetch } = useMultiAgentRun(id);
  const [mode, setMode] = useViewMode();
  const [traceRunId, setTraceRunId] = React.useState<string | null>(null);

  const crumb = [
    { label: t("page.breadcrumbRoot"), href: "/multi-agent" },
    ...(run ? [{ label: `#${run.pr.number}`, mono: true }] : []),
  ];
  const traceAgent = run?.agents.find((a) => a.run_id === traceRunId);

  let body: React.ReactNode;
  if (!run) {
    if (isLoading) {
      body = (
        <div role="status" aria-label={t("page.loading")} style={{ ...pad, display: "flex", flexDirection: "column", gap: 12 }}>
          <Skeleton height={32} />
          <Skeleton height={220} />
        </div>
      );
    } else if (error instanceof ApiError && error.status === 404) {
      body = (
        <div style={{ ...pad, textAlign: "center" }}>
          <h1 style={{ fontSize: 18, color: "var(--text-primary)" }}>{t("page.notFoundTitle")}</h1>
          <p style={{ color: "var(--text-muted)" }}>{t("page.notFoundBody")}</p>
          <Link href="/multi-agent" style={{ color: "var(--accent)" }}>
            {t("page.backToList")}
          </Link>
        </div>
      );
    } else {
      body = (
        <div style={pad}>
          <ErrorState body={t("page.loadError")} onRetry={() => refetch()} />
        </div>
      );
    }
  } else {
    body = (
      <>
        <ResultsHeader run={run} mode={mode} onModeChange={setMode} />
        <div style={pad}>
          {isError && (
            <div role="alert" style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16, fontSize: 13, color: "var(--crit)" }}>
              {t("page.refreshError")}
              <Button kind="secondary" size="sm" onClick={() => refetch()}>
                {t("page.retry")}
              </Button>
            </div>
          )}
          {mode === "columns" ? (
            <ColumnsView agents={run.agents} onViewTrace={setTraceRunId} />
          ) : (
            <TabsView
              agents={run.agents}
              prId={run.pr.id}
              repoFullName={run.pr.repo_full_name}
              headSha={run.pr.head_sha}
              onViewTrace={setTraceRunId}
            />
          )}
          <DisagreeBlock groups={run.groups} agents={run.agents} />
        </div>
        {traceAgent && (
          <RunTraceDrawer
            runId={traceAgent.run_id}
            agentName={traceAgent.agent_name}
            prNumber={run.pr.number}
            findings={traceAgent.findings}
            running={isRunActive(traceAgent.status)}
            onClose={() => setTraceRunId(null)}
          />
        )}
      </>
    );
  }

  return <AppShell crumb={crumb}>{body}</AppShell>;
}
