/* "How matching works": the known limitations of mechanical matching, as a keyboard-accessible disclosure. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { s } from "./styles";

const LINES = ["sameLines", "drift", "multiFile", "notCompared", "overlap"] as const;

export function MatchingHelp() {
  const t = useTranslations("eval");
  return (
    <details style={s.help}>
      <summary style={s.helpSummary}>{t("limitations.title")}</summary>
      <ul style={s.helpList}>
        {LINES.map((k) => (
          <li key={k}>{t(`limitations.${k}`)}</li>
        ))}
      </ul>
    </details>
  );
}
