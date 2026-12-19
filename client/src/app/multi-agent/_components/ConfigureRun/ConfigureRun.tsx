/* Configure run (SPEC-04 AC-58..62, 84): pick a PR, pick 2–5 agents, fan out.
   Selection is derived: `selectionByPr[prId] ?? defaultSelection(...)`; there is no syncing effect. */
"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, Skeleton } from "@devdigest/ui";
import { useActiveRepo } from "@/lib/repo-context";
import { useAgents, usePulls } from "@/lib/hooks";
import { useAgentEstimates, useLatestMultiAgentRun, useStartMultiAgentRun } from "@/lib/hooks/multi-agent";
import { activeMultiRunId, defaultSelection, estimateSelection, selectionProblem } from "@/lib/multi-agent";
import { AgentsStep } from "./_components/AgentsStep";
import { estimateTexts } from "./helpers";
import { s } from "./styles";

export function ConfigureRun({ initialPrId }: { initialPrId: string | null }) {
  const t = useTranslations("multiAgent");
  const router = useRouter();
  const { repoId } = useActiveRepo();
  const pulls = usePulls(repoId);
  const agents = useAgents();
  const start = useStartMultiAgentRun();
  const stepId = React.useId();

  const prs = (pulls.data ?? []).flatMap((p) => (p.id ? [{ id: p.id, number: p.number, title: p.title }] : []));
  const [picked, setPicked] = React.useState<string | null>(null);
  const [selectionByPr, setSelectionByPr] = React.useState<Record<string, string[]>>({});
  const candidate = picked ?? initialPrId;
  const prId = candidate && prs.some((p) => p.id === candidate) ? candidate : null;

  const estimates = useAgentEstimates(prId);
  const latest = useLatestMultiAgentRun(prId);
  const enabled = (agents.data ?? []).filter((a) => a.enabled);
  const enabledIds = enabled.map((a) => a.id);
  const enabledSet = new Set(enabledIds);
  const estimateById = new Map((estimates.data?.agents ?? []).map((e) => [e.agent_id, e]));

  const rawSelection = prId ? (selectionByPr[prId] ?? defaultSelection(latest.data?.run, enabledIds)) : [];
  const selected = rawSelection.filter((id) => enabledSet.has(id));
  const selectedSet = new Set(selected);

  const setSelection = (next: string[]) => {
    if (!prId) return;
    start.reset();
    setSelectionByPr((m) => ({ ...m, [prId]: next }));
  };
  const toggle = (id: string) =>
    setSelection(selectedSet.has(id) ? selected.filter((x) => x !== id) : [...selected, id]);

  const problem = selectionProblem(selected.length);
  const estimate = estimateSelection(
    selected.map((id) => ({
      durationMs: estimateById.get(id)?.last_run?.duration_ms ?? null,
      costUsd: estimateById.get(id)?.last_run?.cost_usd ?? null,
    })),
  );
  const texts = estimateTexts(estimate, t("estimate.partialMark"));
  const canRun = !!prId && problem === null && !start.isPending;
  const hint = !prId
    ? t("hint.pickPr")
    : problem === "too_few"
      ? t("hint.tooFew")
      : problem === "too_many"
        ? t("hint.tooMany")
        : problem === "none"
          ? t("hint.none")
          : null;

  const run = () => {
    if (!prId || problem !== null) return;
    start.mutate(
      { prId, agentIds: selected },
      { onSuccess: (res) => router.push(`/multi-agent/${res.multi_agent_run_id}`) },
    );
  };

  const activeId = activeMultiRunId(start.error);
  const agentsLoading = agents.isLoading || (!!prId && (estimates.isLoading || latest.isLoading));
  const agentsFailed = agents.isError || (!!prId && estimates.isError);

  const showSelectAll = !!prId && !agentsLoading && !agentsFailed && enabled.length > 0;

  return (
    <section>
      <h1 style={s.h1}>{t("page.title")}</h1>
      <p style={s.subtitle}>{t("page.subtitle")}</p>

      <div style={s.stepHead}>
        <span style={s.stepNum} aria-hidden="true">
          1
        </span>
        <h2 id={`${stepId}-pr`} style={s.stepTitle}>
          {t("configure.step1")}
        </h2>
      </div>
      {pulls.isLoading ? (
        <div role="status" aria-label={t("configure.loadingPrs")} style={{ ...s.body, marginBottom: 24 }}>
          <Skeleton height={36} />
        </div>
      ) : pulls.isError ? (
        <p role="alert" style={{ ...s.muted, ...s.body, marginBottom: 24 }}>
          {t("configure.prsError")}
          <button type="button" style={{ ...s.link, marginLeft: 10 }} onClick={() => pulls.refetch()}>
            {t("configure.retry")}
          </button>
        </p>
      ) : prs.length === 0 ? (
        <p style={{ ...s.muted, ...s.body, marginBottom: 24 }}>{repoId ? t("configure.noPrs") : t("configure.noRepo")}</p>
      ) : (
        <select
          aria-labelledby={`${stepId}-pr`}
          style={s.select}
          value={prId ?? ""}
          onChange={(e) => {
            start.reset();
            setPicked(e.target.value || null);
          }}
        >
          <option value="" disabled>
            {t("configure.prPlaceholder")}
          </option>
          {prs.map((p) => (
            <option key={p.id} value={p.id}>
              {t("configure.prOption", { number: p.number, title: p.title })}
            </option>
          ))}
        </select>
      )}

      <div style={s.stepHead}>
        <span style={s.stepNum} aria-hidden="true">
          2
        </span>
        <h2 style={s.stepTitle}>{t("configure.step2")}</h2>
        {showSelectAll && (
          <button type="button" style={s.link} onClick={() => setSelection(enabledIds)}>
            {t("configure.selectAll")}
          </button>
        )}
      </div>
      <div style={s.body}>
        <AgentsStep
          loading={agentsLoading}
          failed={agentsFailed}
          onRetry={() => {
            agents.refetch();
            estimates.refetch();
          }}
          hasPr={!!prId}
          enabled={enabled}
          estimateById={estimateById}
          selected={selectedSet}
          onToggle={toggle}
        />

        <div style={s.footer}>
          <Button kind="primary" icon="Users" disabled={!canRun} onClick={run}>
            {start.isPending ? t("configure.starting") : t("configure.runButton", { count: selected.length })}
          </Button>
          {canRun ? (
            <span className="tnum mono" style={s.estimate}>
              {t("estimate.line", texts)}
            </span>
          ) : (
            hint && <span style={s.hint}>{hint}</span>
          )}
        </div>

        {start.isError && (
          <div role="alert" style={s.error}>
            {activeId ? (
              <>
                {t("error.active")}
                <Link href={`/multi-agent/${activeId}`} style={s.errorLink}>
                  {t("error.activeLink")}
                </Link>
              </>
            ) : (
              t("error.generic", { message: start.error instanceof Error ? start.error.message : "" })
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export default ConfigureRun;
