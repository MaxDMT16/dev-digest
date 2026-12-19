/* Right-hand pane of the case editor: expected-output JSON, matching help, last run and a general error. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, Icon } from "@devdigest/ui";
import type { EvalCaseResult } from "@devdigest/shared";
import { insertSkeleton, type ParsedExpectations } from "@/lib/eval";
import { LastRunBox } from "./LastRunBox";
import { MatchingHelp } from "./MatchingHelp";
import { s } from "./styles";

export interface ExpectedPaneProps {
  text: string;
  onChange: (text: string) => void;
  parsed: ParsedExpectations;
  lastResult: EvalCaseResult | null;
  generalError: string | null;
}

export function ExpectedPane({ text, onChange, parsed, lastResult, generalError }: ExpectedPaneProps) {
  const t = useTranslations("eval");
  return (
    <div style={s.right}>
      <div style={s.expectedHead}>
        <label htmlFor="eval-expected" style={s.label}>
          {t("editor.expectedOutput")}
        </label>
        <span style={s.badge(parsed.ok)}>
          {parsed.ok ? <Icon.Check size={12} /> : <Icon.AlertTriangle size={12} />}
          {parsed.ok ? t("editor.validJson") : t("editor.invalidJson", { reason: parsed.reason })}
        </span>
        <span style={s.spacer} />
        <Button kind="secondary" size="sm" icon="Plus" onClick={() => onChange(insertSkeleton(text))}>
          {t("editor.skeleton")}
        </Button>
      </div>
      <textarea
        id="eval-expected"
        wrap="off"
        spellCheck={false}
        aria-invalid={!parsed.ok ? true : undefined}
        value={text}
        onChange={(e) => onChange(e.target.value)}
        style={s.jsonArea}
      />
      <MatchingHelp />
      <LastRunBox result={lastResult} />
      {generalError && (
        <div role="alert" style={s.alert}>
          {generalError}
        </div>
      )}
    </div>
  );
}
