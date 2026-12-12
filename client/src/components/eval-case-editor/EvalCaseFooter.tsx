/* Footer of the case editor: run-on-save toggle, run hint, Cancel, Run case, Save. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, Toggle } from "@devdigest/ui";
import { s } from "./styles";

export interface EvalCaseFooterProps {
  runOnSave: boolean;
  onRunOnSaveChange: (on: boolean) => void;
  /** An eval run of the agent is active: run-on-save and Run case are unavailable. */
  activeRun: boolean;
  hint: string | null;
  canRun: boolean;
  running: boolean;
  saving: boolean;
  busy: boolean;
  onClose: () => void;
  onRun: () => void;
  onSave: () => void;
}

export function EvalCaseFooter(p: EvalCaseFooterProps) {
  const t = useTranslations("eval");
  return (
    <div style={s.footer}>
      <label style={{ ...s.runOnSave, opacity: p.activeRun ? 0.55 : 1 }}>
        <Toggle
          on={p.runOnSave && !p.activeRun}
          onChange={(v) => {
            if (!p.activeRun) p.onRunOnSaveChange(v);
          }}
        />
        {t("editor.runOnSave")}
      </label>
      <span style={s.spacer} />
      {p.hint && (
        <span id="eval-run-hint" style={s.muted}>
          {p.hint}
        </span>
      )}
      <Button kind="secondary" onClick={p.onClose}>
        {t("editor.cancel")}
      </Button>
      <Button
        kind="secondary"
        icon="Play"
        loading={p.running}
        disabled={!p.canRun || p.activeRun || p.busy}
        aria-describedby={p.hint ? "eval-run-hint" : undefined}
        onClick={p.onRun}
      >
        {t("editor.runCase")}
      </Button>
      <Button kind="primary" icon="Check" disabled={p.busy} onClick={p.onSave}>
        {p.saving ? t("editor.saving") : t("editor.save")}
      </Button>
    </div>
  );
}
