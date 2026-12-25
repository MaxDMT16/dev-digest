/* Step 2 — files to create (left) and the selected file (right). Only the per-agent workflow is editable (AC-10, 100). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Button, Textarea } from "@devdigest/ui";
import { apiErrorText } from "@/lib/ci";
import { workflowFile } from "../../helpers";
import { newMemoryId, type MemoryItem } from "../../hooks/useWizardState";
import type { StepProps } from "../../types";
import { s } from "../../styles";
import { IssuesList } from "./_components/IssuesList";
import { MemoryList } from "./_components/MemoryList";

export function PreviewStep({ state, dispatch, preview }: StepProps) {
  const t = useTranslations("ci");
  const data = preview.data;
  if (preview.error && !data) {
    return (
      <div style={s.body}>
        <p role="alert" style={s.notice("error")}>
          {apiErrorText(t, preview.error)}
        </p>
        <div>
          <Button onClick={preview.refetch}>{t("exportWizard.retry")}</Button>
        </div>
      </div>
    );
  }
  if (!data) {
    return (
      <div style={s.body}>
        <div role="status" aria-label={t("exportWizard.preview.generating")} style={s.muted}>
          {t("exportWizard.preview.generating")}…
        </div>
      </div>
    );
  }
  const items: MemoryItem[] = state.memory ?? data.memory.entries.map((e, i) => ({ ...e, id: `server-${i}` }));
  const selected = data.files.find((f) => f.path === state.selectedPath) ?? workflowFile(data) ?? data.files[0];
  const showUpdateWarning = !!data.existing_installation_id || !!state.installationId;
  const setMemory = (next: MemoryItem[]) => dispatch({ type: "memory", items: next.map((m) => (m.id.startsWith("server-") ? { ...m, id: newMemoryId() } : m)) });
  return (
    <div style={s.body}>
      {showUpdateWarning && <p style={s.notice("warn")}>{t("exportWizard.preview.updateWarning")}</p>}
      <div style={s.split}>
        <div>
          <h3 style={{ ...s.sectionLabel, marginBottom: 8 }}>{t("exportWizard.preview.filesHeading")}</h3>
          <ul style={s.list} aria-label={t("exportWizard.preview.filesLabel")}>
            {data.files.map((f) => (
              <li key={f.path}>
                <button type="button" style={s.fileBtn(f.path === selected?.path)} aria-current={f.path === selected?.path ? "true" : undefined} onClick={() => dispatch({ type: "file", path: f.path })}>
                  {f.path}
                </button>
              </li>
            ))}
          </ul>
        </div>
        {selected && (
          <div style={s.pane}>
            <div style={s.paneHead}>
              <span style={s.mono}>{selected.path}</span>
              {selected.kind === "workflow" && selected.editable && <Badge>{t("exportWizard.preview.editable")}</Badge>}
              {state.workflowText !== null && selected.kind === "workflow" && (
                <span style={s.spacer}>
                  <Button size="sm" onClick={() => dispatch({ type: "resetWorkflow" })}>
                    {t("exportWizard.preview.resetWorkflow")}
                  </Button>
                </span>
              )}
            </div>
            {selected.kind === "workflow" && selected.editable ? (
              <label>
                <span style={s.srOnly}>{t("exportWizard.preview.contentLabel")}</span>
                <Textarea value={state.workflowText ?? selected.contents} onChange={(text) => dispatch({ type: "workflow", text })} rows={14} mono />
              </label>
            ) : (
              <pre style={s.pre} tabIndex={0} aria-label={t("exportWizard.preview.contentLabel")}>
                {selected.contents}
              </pre>
            )}
          </div>
        )}
      </div>
      <IssuesList preview={data} />
      <MemoryList items={items} omittedCount={data.memory.omitted_count} otherAgents={data.other_agents_in_repo.map((a) => a.agent_name)} onChange={setMemory} />
    </div>
  );
}
