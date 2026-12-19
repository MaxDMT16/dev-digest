/* RunsSection — recent runs with selection (max 2), the Compare button and the open run's results. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, SectionLabel } from "@devdigest/ui";
import type { EvalRunSummary } from "@devdigest/shared";
import { RunResults } from "../RunResults";
import { RunsTable } from "../RunsTable";
import { toggleSelection } from "../../helpers";

export interface RunsSectionProps {
  agentId: string;
  runs: ReadonlyArray<EvalRunSummary>;
  selected: string[];
  onSelectedChange: (next: string[]) => void;
  /** True when exactly two runs are selected. */
  canCompare: boolean;
  onCompare: () => void;
}

export function RunsSection({ agentId, runs, selected, onSelectedChange, canCompare, onCompare }: RunsSectionProps) {
  const t = useTranslations("eval");
  const [openRunId, setOpenRunId] = React.useState<string | null>(null);

  return (
    <div style={{ marginTop: 24 }}>
      <SectionLabel
        icon="History"
        right={
          <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
            <Button kind="primary" size="sm" icon="GitBranch" disabled={!canCompare} title={canCompare ? undefined : t("detail.compareHint")} onClick={onCompare}>
              {t("detail.compare")}
            </Button>
          </span>
        }
      >
        {t("detail.recentRuns")}
        {selected.length > 0 && (
          <span style={{ marginLeft: 10, textTransform: "none", letterSpacing: 0, fontWeight: 400 }}>
            {t("detail.selected", { count: selected.length })}
          </span>
        )}
      </SectionLabel>
      {runs.length === 0 ? (
        <p style={{ fontSize: 13, color: "var(--text-secondary)" }}>{t("detail.noRunsInPeriod")}</p>
      ) : (
        <RunsTable
          runs={runs}
          selected={selected}
          openRunId={openRunId}
          onToggle={(id) => onSelectedChange(toggleSelection(selected, id))}
          onOpen={(id) => setOpenRunId((cur) => (cur === id ? null : id))}
        />
      )}
      {openRunId && <RunResults agentId={agentId} runId={openRunId} />}
    </div>
  );
}
