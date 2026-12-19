/* FindingDisclosure — one flagged finding in a group cell: severity, a title button that reveals the
   full rationale and suggestion (AC-70), and Dismissed/Accepted tags (AC-89). All text is rendered literally (AC-41). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { SeverityBadge, type Severity } from "@devdigest/ui";
import type { FindingRecord } from "@devdigest/shared";

const tag: React.CSSProperties = { fontSize: 12, fontWeight: 600, color: "var(--text-muted)" };
const prose: React.CSSProperties = { margin: 0, fontSize: 13, color: "var(--text-secondary)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" };

export function FindingDisclosure({ finding }: { finding: FindingRecord }) {
  const t = useTranslations("multiAgentResults");
  const [open, setOpen] = React.useState(false);
  const bodyId = `disagree-finding-${finding.id}`;
  const dismissed = !!finding.dismissed_at;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4, opacity: dismissed ? 0.7 : 1 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <SeverityBadge severity={finding.severity as Severity} />
        {dismissed && <span style={tag}>{t("disagree.dismissed")}</span>}
        {!!finding.accepted_at && <span style={{ ...tag, color: "var(--ok)" }}>{t("disagree.accepted")}</span>}
      </div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((o) => !o)}
        style={{
          background: "none",
          border: "none",
          padding: 0,
          textAlign: "left",
          cursor: "pointer",
          fontSize: 13,
          fontWeight: 600,
          color: "var(--text-primary)",
          textDecoration: dismissed ? "line-through" : "none",
        }}
      >
        {finding.title}
      </button>
      {open && (
        <div id={bodyId} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <p style={prose}>{finding.rationale}</p>
          {finding.suggestion && (
            <>
              <span style={{ ...tag, textTransform: "uppercase", letterSpacing: "0.04em" }}>{t("disagree.suggestedFix")}</span>
              <p style={prose}>{finding.suggestion}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
