/* RunReviewPicker — "Run Review ▾" trigger plus a local checkbox panel (SPEC-04).
   The vendored Dropdown cannot host checkboxes, so the panel is built here. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button } from "@devdigest/ui";
import { PickerPanel } from "./_components/PickerPanel";
import { s } from "./styles";

interface RunReviewPickerProps {
  prId: string;
  /** PR is already merged/closed: dim the trigger and warn, but still allow. */
  warnMerged?: boolean;
  /** Fired the moment a single-agent run is kicked off. */
  onRunStart?: () => void;
  /** Fired after a single-agent run request was accepted. */
  onRunsStarted?: () => void;
}

export function RunReviewPicker({ prId, warnMerged = false, onRunStart, onRunsStarted }: RunReviewPickerProps) {
  const t = useTranslations("prReview");
  const [open, setOpen] = React.useState(false);
  const wrapRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  return (
    <div ref={wrapRef} style={s.wrap}>
      <span
        title={warnMerged ? t("runReview.mergedTooltip") : undefined}
        style={warnMerged ? { opacity: 0.6 } : undefined}
      >
        <Button
          kind="primary"
          size="sm"
          icon="Sparkles"
          iconRight="ChevronDown"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {t("runReview.runReview")}
        </Button>
      </span>
      {open && (
        <PickerPanel
          prId={prId}
          warnMerged={warnMerged}
          onClose={() => setOpen(false)}
          onRunStart={onRunStart}
          onRunsStarted={onRunsStarted}
        />
      )}
    </div>
  );
}
