/* TurnIntoEvalCase — the finding action that opens the eval case editor (SPEC-03, AC-1..AC-8).
   The editor (and its data hooks) mounts only after a click, so a card renders without a QueryClient. */
"use client";

import React from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { Button } from "@devdigest/ui";
import { EvalCaseEditorModal } from "@/components/eval-case-editor";

export function TurnIntoEvalCase({ findingId, judged }: { findingId: string; judged: boolean }) {
  const t = useTranslations("prReview");
  const [open, setOpen] = React.useState(false);
  // The vendored Button does not forward refs, so the wrapper locates it.
  const wrapRef = React.useRef<HTMLSpanElement>(null);
  const wasOpen = React.useRef(false);
  const hintId = `eval-case-hint-${findingId}`;

  // Return focus to the button once the dialog has unmounted (AC-83).
  React.useEffect(() => {
    if (wasOpen.current && !open) wrapRef.current?.querySelector("button")?.focus();
    wasOpen.current = open;
  }, [open]);

  return (
    <>
      <span ref={wrapRef} style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
        <Button
          kind="ghost"
          size="sm"
          icon="FlaskConical"
          disabled={!judged}
          aria-describedby={judged ? undefined : hintId}
          onClick={() => setOpen(true)}
        >
          {t("finding.turnIntoEvalCase")}
        </Button>
        {!judged && (
          <span id={hintId} style={{ fontSize: 12, color: "var(--text-muted)" }}>
            {t("finding.turnIntoEvalCaseHint")}
          </span>
        )}
      </span>
      {open &&
        createPortal(
          <EvalCaseEditorModal mode={{ kind: "finding", findingId }} onClose={() => setOpen(false)} />,
          document.body,
        )}
    </>
  );
}
