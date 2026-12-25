/* Memory entries to export (AC-14, 15, 16, 101, 122): edit or remove each one. Everything is plain text. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, Textarea } from "@devdigest/ui";
import type { MemoryItem } from "../../../../hooks/useWizardState";
import { s } from "../../../../styles";

export interface MemoryListProps {
  items: MemoryItem[];
  omittedCount: number;
  otherAgents: string[];
  onChange: (items: MemoryItem[]) => void;
}

export function MemoryList({ items, omittedCount, otherAgents, onChange }: MemoryListProps) {
  const t = useTranslations("ci");
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState("");
  const save = (id: string) => {
    const content = draft.trim();
    if (content) onChange(items.map((m) => (m.id === id ? { ...m, content } : m)));
    setEditingId(null);
  };
  return (
    <section aria-label={t("exportWizard.memory.heading")} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <h3 style={s.sectionLabel}>{t("exportWizard.memory.heading")}</h3>
      <p style={s.muted}>{t("exportWizard.memory.description")}</p>
      {items.length > 0 && <p style={s.notice("warn")}>{t("exportWizard.memory.publicWarning")}</p>}
      {otherAgents.length > 0 && <p style={s.notice("warn")}>{t("exportWizard.memory.sharedWarning", { agents: otherAgents.join(", ") })}</p>}
      {omittedCount > 0 && <p style={s.notice("info")}>{t("exportWizard.memory.omitted", { count: omittedCount })}</p>}
      {items.length === 0 ? (
        <p style={s.muted}>{t("exportWizard.memory.empty")}</p>
      ) : (
        <ul style={s.list}>
          {items.map((m) => (
            <li key={m.id} style={{ display: "flex", gap: 8, alignItems: "flex-start", border: "1px solid var(--border)", borderRadius: 8, padding: 8 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <span style={s.muted}>{m.kind}</span>
                {editingId === m.id ? (
                  <label>
                    <span style={s.srOnly}>{t("exportWizard.memory.entryLabel")}</span>
                    <Textarea value={draft} onChange={setDraft} rows={3} />
                  </label>
                ) : (
                  <div style={{ fontSize: 13, overflowWrap: "anywhere" }}>{m.content}</div>
                )}
              </div>
              {editingId === m.id ? (
                <>
                  <Button size="sm" kind="primary" onClick={() => save(m.id)}>
                    {t("exportWizard.memory.save")}
                  </Button>
                  <Button size="sm" onClick={() => setEditingId(null)}>
                    {t("exportWizard.memory.cancel")}
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    size="sm"
                    onClick={() => {
                      setEditingId(m.id);
                      setDraft(m.content);
                    }}
                  >
                    {t("exportWizard.memory.edit")}
                  </Button>
                  <Button size="sm" kind="danger" onClick={() => onChange(items.filter((x) => x.id !== m.id))}>
                    {t("exportWizard.memory.remove")}
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
