/* PromptDiff — legend plus the line diff of the system prompt, or "unchanged". */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { EvalRunComparison } from "@devdigest/shared";
import { DiffLine } from "./DiffLine";
import { lineDiff } from "./lineDiff";
import { cap, diffBox, legend, noteText } from "./styles";

export function PromptDiff({ cmp }: { cmp: EvalRunComparison }) {
  const t = useTranslations("eval");
  const oldPrompt = cmp.old.config.system_prompt;
  const newPrompt = cmp.new.config.system_prompt;
  const diff = React.useMemo(() => lineDiff(oldPrompt, newPrompt), [oldPrompt, newPrompt]);
  const changed = diff.some((l) => l.kind !== "same");

  return (
    <div>
      <div style={{ ...cap, marginBottom: 8 }}>{t("compare.promptDiff")}</div>
      <div style={legend}>
        <span>− {t("compare.legendOld", { version: cmp.old.config.config_version })}</span>
        <span>+ {t("compare.legendNew", { version: cmp.new.config.config_version })}</span>
      </div>
      {changed ? (
        <div role="region" aria-label={t("compare.promptDiff")} tabIndex={0} style={diffBox}>
          {diff.map((l, i) => (
            <DiffLine key={i} line={l} />
          ))}
        </div>
      ) : (
        <p style={noteText}>{t("compare.promptUnchanged")}</p>
      )}
    </div>
  );
}
