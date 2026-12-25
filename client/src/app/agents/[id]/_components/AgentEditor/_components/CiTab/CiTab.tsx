/* CI tab of the agent editor — where this agent is deployed, Fail CI on, Add to CI wizard, run history (SPEC-04). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button } from "@devdigest/ui";
import type { Agent, CiInstallation } from "@devdigest/shared";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { CiRunsTable } from "@/components/ci-runs-table";
import { apiErrorText } from "@/lib/ci";
import { useAgentCiInstallations, useCiRuns, useCiSync, useDeleteCiInstallation } from "@/lib/hooks/ci";
import { ExportCiWizard, type ExportCiWizardProps } from "./_components/ExportCiWizard";
import { FailOnControl } from "./_components/FailOnControl";
import { InstallationRow } from "./_components/InstallationRow";
import { activeCount, outdatedItems } from "./helpers";
import { s } from "./styles";

type WizardOpen = Pick<ExportCiWizardProps, "initial"> | null;

export function CiTab({ agent }: { agent: Agent }) {
  const t = useTranslations("ci");
  const installs = useAgentCiInstallations(agent.id);
  const runs = useCiRuns(agent.id);
  const sync = useCiSync();
  const del = useDeleteCiInstallation();
  const [wizard, setWizard] = React.useState<WizardOpen>(null);
  const [toRemove, setToRemove] = React.useState<CiInstallation | null>(null);
  const [updateId, setUpdateId] = React.useState("");

  if (installs.isLoading) return <div role="status" aria-label={t("ciTab.loading")} style={s.muted}>{t("ciTab.loading")}…</div>;
  if (installs.isError || !installs.data) {
    return (
      <div style={s.wrap}>
        <p role="alert" style={s.error}>
          {apiErrorText(t, installs.error)}
        </p>
        <div>
          <Button onClick={() => void installs.refetch()}>{t("ciTab.retry")}</Button>
        </div>
      </div>
    );
  }

  const items = installs.data.items;
  const active = activeCount(items);
  const outdated = outdatedItems(items);
  const target = outdated.find((i) => i.id === updateId) ?? outdated[0];
  const open = (item: CiInstallation) => setWizard({ initial: { repoId: item.repo_id, installationId: item.id } });

  return (
    <div style={s.wrap}>
      <div style={s.header}>
        <h2 style={s.h2}>{t("ciTab.heading")}</h2>
        {active > 0 && <span style={s.badge}>{t("ciTab.activeBadge", { count: active })}</span>}
        <div style={s.actions}>
          {outdated.length > 1 && (
            <select aria-label={t("ciTab.updatePickerLabel")} style={s.select} value={target?.id ?? ""} onChange={(e) => setUpdateId(e.target.value)}>
              {outdated.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.repo_full_name}
                </option>
              ))}
            </select>
          )}
          <Button icon="RefreshCw" onClick={() => target && open(target)} disabled={!target}>
            {t("ciTab.updateConfig")}
          </Button>
          <Button icon="RefreshCw" kind="tertiary" onClick={() => sync.mutate({ force: true })} disabled={sync.isPending}>
            {t("ciTab.refresh")}
          </Button>
          <Button kind="primary" icon="Plus" onClick={() => setWizard({ initial: {} })}>
            {t("ciTab.addToCi")}
          </Button>
        </div>
      </div>
      {!target && items.length > 0 && <p style={{ ...s.muted, margin: 0 }}>{t("ciTab.updateHint")}</p>}
      <FailOnControl agent={agent} />

      {items.length === 0 ? (
        <div style={{ ...s.row, flexDirection: "column", alignItems: "flex-start" }}>
          <strong>{t("ciTab.emptyTitle")}</strong>
          <span style={s.muted}>{t("ciTab.emptyBody")}</span>
        </div>
      ) : (
        <>
          <ul style={s.list}>
            {items.map((i) => (
              <InstallationRow key={i.id} item={i} onOpen={open} onRemove={setToRemove} />
            ))}
          </ul>
          <button type="button" style={s.addRow} onClick={() => setWizard({ initial: {} })}>
            + {t("ciTab.addRepository")}
          </button>
        </>
      )}

      <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <h3 style={s.sectionLabel}>{t("ciTab.historyHeading")}</h3>
        {runs.isLoading ? (
          <div role="status" aria-label={t("runs.loading")} style={s.muted}>
            {t("runs.loading")}…
          </div>
        ) : runs.isError || !runs.data ? (
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <span role="alert" style={s.error}>
              {t("runs.loadError")}
            </span>
            <Button onClick={() => void runs.refetch()}>{t("ciTab.retry")}</Button>
          </div>
        ) : runs.data.runs.length === 0 && runs.data.notices.length === 0 ? (
          <p style={s.muted}>{t("runs.noHistory")}</p>
        ) : (
          <CiRunsTable runs={runs.data.runs} notices={runs.data.notices} showAgent={false} />
        )}
      </section>

      {wizard && <ExportCiWizard agent={agent} initial={wizard.initial} onClose={() => setWizard(null)} />}
      {toRemove && (
        <ConfirmDialog
          destructive
          title={t("ciTab.removeTitle", { repo: toRemove.repo_full_name })}
          message={t("ciTab.removeBody")}
          confirmLabel={del.isPending ? t("ciTab.removing") : t("ciTab.removeConfirm")}
          cancelLabel={t("ciTab.removeCancel")}
          pending={del.isPending}
          onConfirm={() => del.mutate(toRemove.id, { onSettled: () => setToRemove(null) })}
          onCancel={() => setToRemove(null)}
        />
      )}
    </div>
  );
}
