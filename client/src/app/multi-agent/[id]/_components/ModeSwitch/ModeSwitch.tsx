/* ModeSwitch — Columns | Tabs segmented control. A radiogroup with roving tabindex; arrows move and select (AC-46, AC-78). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { VIEW_MODES, type ViewMode } from "../../constants";

const group: React.CSSProperties = {
  display: "inline-flex",
  padding: 3,
  gap: 2,
  borderRadius: 8,
  border: "1px solid var(--border)",
  background: "var(--bg-elevated)",
};

function segment(active: boolean): React.CSSProperties {
  return {
    padding: "5px 14px",
    borderRadius: 6,
    border: "none",
    cursor: "pointer",
    fontSize: 13,
    fontWeight: active ? 600 : 500,
    color: active ? "var(--text-primary)" : "var(--text-muted)",
    background: active ? "var(--bg-hover)" : "transparent",
  };
}

export function ModeSwitch({ mode, onChange }: { mode: ViewMode; onChange: (mode: ViewMode) => void }) {
  const t = useTranslations("multiAgentResults");

  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (step === 0) return;
    e.preventDefault();
    const next = (index + step + VIEW_MODES.length) % VIEW_MODES.length;
    onChange(VIEW_MODES[next] as ViewMode);
    const radios = e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    radios?.[next]?.focus();
  };

  return (
    <div role="radiogroup" aria-label={t("mode.label")} style={group}>
      {VIEW_MODES.map((m, i) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={mode === m}
          tabIndex={mode === m ? 0 : -1}
          onClick={() => onChange(m)}
          onKeyDown={(e) => onKeyDown(e, i)}
          style={segment(mode === m)}
        >
          {t(`mode.${m}`)}
        </button>
      ))}
    </div>
  );
}
