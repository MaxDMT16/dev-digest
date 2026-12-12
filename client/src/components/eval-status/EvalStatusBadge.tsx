/* EvalStatusBadge — icon plus visible text for an eval case or run state (AC-84): never colour only. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "@devdigest/ui";

export type EvalStatus = "pass" | "fail" | "error" | "never_run" | "draft" | "running" | "pending";

const ICON: Record<EvalStatus, IconName> = {
  pass: "CheckCircle",
  fail: "XCircle",
  error: "AlertTriangle",
  never_run: "Dot",
  draft: "Edit",
  running: "RefreshCw",
  pending: "Clock",
};

const COLOR: Record<EvalStatus, string> = {
  pass: "var(--ok)",
  fail: "var(--crit)",
  error: "var(--warn)",
  never_run: "var(--text-tertiary)",
  draft: "var(--text-secondary)",
  running: "var(--accent)",
  pending: "var(--text-tertiary)",
};

export interface EvalStatusBadgeProps {
  status: EvalStatus;
}

export function EvalStatusBadge({ status }: EvalStatusBadgeProps) {
  const t = useTranslations("eval");
  const Ico = Icon[ICON[status]];
  return (
    <span
      style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, color: COLOR[status] }}
    >
      <Ico size={13} aria-hidden="true" />
      <span>{t(`status.${status}`)}</span>
    </span>
  );
}

export default EvalStatusBadge;
