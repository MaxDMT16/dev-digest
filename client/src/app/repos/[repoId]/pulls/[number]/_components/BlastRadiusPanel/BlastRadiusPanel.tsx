"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { EmptyState, ErrorState, SectionLabel, Skeleton } from "@devdigest/ui";
import { ApiError } from "@/lib/api";
import { useBlastRadius, useResyncBlast } from "@/lib/hooks/blast";
import { summarize } from "./helpers";
import { BlastGraph } from "./_components/BlastGraph";
import { BlastSummary } from "./_components/BlastSummary";
import { BlastTree } from "./_components/BlastTree";
import { DegradedNotice } from "./_components/DegradedNotice";
import { PriorPrsPanel } from "../PriorPrsPanel";
import { s } from "./styles";

type BlastView = "tree" | "graph";
const VIEWS: BlastView[] = ["tree", "graph"];

const sw = {
  summaryRow: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" } satisfies React.CSSProperties,
  switch: { display: "inline-flex", border: "1px solid var(--border)", borderRadius: 6, overflow: "hidden" } satisfies React.CSSProperties,
  switchBtn: {
    padding: "3px 10px",
    fontSize: 12.5,
    cursor: "pointer",
    border: "none",
    background: "transparent",
    color: "var(--text-secondary)",
  } satisfies React.CSSProperties,
  switchBtnActive: {
    padding: "3px 10px",
    fontSize: 12.5,
    cursor: "pointer",
    border: "none",
    background: "var(--accent-bg)",
    color: "var(--accent-text)",
  } satisfies React.CSSProperties,
} as const;

interface BlastRadiusPanelProps {
  prId: string | null;
  repoId: string;
  repoFullName: string | null;
  headSha: string | null | undefined;
  /** PR loaded and its detail not refetching. */
  ready: boolean;
}

export function BlastRadiusPanel({ prId, repoId, repoFullName, headSha, ready }: BlastRadiusPanelProps) {
  const t = useTranslations("blast");
  const tb = useTranslations("brief");
  const { data, isLoading, isError, error, refetch } = useBlastRadius(prId, headSha, ready);
  const resync = useResyncBlast(repoId, prId);
  const [view, setView] = React.useState<BlastView>("tree");

  let body: React.ReactNode;
  if (isLoading || (!data && !isError)) {
    body = (
      <div data-testid="blast-loading" style={s.card}>
        <Skeleton height={16} width="60%" />
        <Skeleton height={14} />
        <Skeleton height={14} width="70%" />
      </div>
    );
  } else if (isError || !data) {
    body = (
      <ErrorState
        title={t("error")}
        body={error instanceof ApiError ? error.message : undefined}
        onRetry={() => refetch()}
      />
    );
  } else {
    const noSymbols = data.changed_symbols.length === 0;
    body = (
      <div style={s.card}>
        {data.degraded && (
          <DegradedNotice reason={data.reason} pending={resync.isPending} onResync={resync.resync} />
        )}
        {noSymbols ? (
          !data.degraded && <EmptyState icon="GitBranch" title={t("noSymbols")} />
        ) : (
          <>
            <div style={sw.summaryRow}>
              <BlastSummary totals={summarize(data)} />
              <div role="group" aria-label={tb("block.blast")} style={sw.switch}>
                {VIEWS.map((v) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={view === v}
                    style={view === v ? sw.switchBtnActive : sw.switchBtn}
                    onClick={() => setView(v)}
                  >
                    {t(`view.${v}`)}
                  </button>
                ))}
              </div>
            </div>
            {view === "graph" ? (
              <BlastGraph downstream={data.downstream} />
            ) : data.downstream.length === 0 ? (
              <div style={s.muted}>{t("noDownstream", { count: data.changed_symbols.length })}</div>
            ) : (
              <BlastTree
                downstream={data.downstream}
                repoFullName={repoFullName}
                sha={data.ref_sha ?? headSha ?? ""}
              />
            )}
          </>
        )}
        <PriorPrsPanel prId={prId} headSha={headSha} repoFullName={repoFullName} ready={ready} />
      </div>
    );
  }

  return (
    <section style={s.root}>
      <SectionLabel icon="GitBranch">{tb("block.blast")}</SectionLabel>
      {body}
    </section>
  );
}
