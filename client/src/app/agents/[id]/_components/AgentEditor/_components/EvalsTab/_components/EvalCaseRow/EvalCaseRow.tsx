/* One eval case: status, name, "expected N findings, got M", the first expectation chip and
   run / edit / delete icon buttons (SPEC-03 AC-22, AC-53, AC-84). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "@devdigest/ui";
import type { EvalCase } from "@devdigest/shared";
import { EvalStatusBadge } from "@/components/eval-status";
import { caseStatus, expectationChip } from "@/lib/eval";
import { s } from "./styles";

export interface EvalCaseRowProps {
  evalCase: EvalCase;
  /** Run is disabled while any run of the agent is active or this case is running. */
  runDisabled: boolean;
  onRun: (c: EvalCase) => void;
  onEdit: (c: EvalCase, trigger: HTMLElement) => void;
  onDelete: (c: EvalCase) => void;
}

/* The vendored IconBtn has no disabled state and no event, both needed here. */
function RowButton({
  icon,
  label,
  disabled,
  danger,
  onClick,
}: {
  icon: IconName;
  label: string;
  disabled?: boolean;
  danger?: boolean;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  const I = Icon[icon];
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      style={{ ...s.iconBtn, color: danger ? "var(--crit)" : "var(--text-secondary)", opacity: disabled ? 0.4 : 1, cursor: disabled ? "not-allowed" : "pointer" }}
    >
      <I size={15} aria-hidden="true" />
    </button>
  );
}

export function EvalCaseRow({ evalCase: c, runDisabled, onRun, onEdit, onDelete }: EvalCaseRowProps) {
  const t = useTranslations("eval");
  const status = caseStatus(c);
  const last = c.last_result;

  let sub: string;
  if (!last) sub = t("tab.neverRun");
  else if (last.status === "error") sub = t("tab.errorReason", { reason: last.error_reason ?? "" });
  else sub = t("tab.expectedGot", { expected: last.expected_count, got: last.got_count ?? 0 });

  return (
    <li style={s.row}>
      <div style={s.main}>
        <div className="mono" style={s.name}>
          {c.name}
        </div>
        <div style={s.sub}>
          <EvalStatusBadge status={status} />
          <span>{sub}</span>
        </div>
      </div>
      <span className="mono" style={s.chip}>
        {expectationChip(c.expectations, t("tab.noExpectations"))}
      </span>
      <div style={s.btns}>
        <RowButton icon="Play" label={t("tab.runCase", { name: c.name })} disabled={runDisabled} onClick={() => onRun(c)} />
        <RowButton icon="Edit" label={t("tab.editCase", { name: c.name })} onClick={(e) => onEdit(c, e.currentTarget)} />
        <RowButton icon="Trash" label={t("tab.deleteCase", { name: c.name })} danger onClick={() => onDelete(c)} />
      </div>
    </li>
  );
}

export default EvalCaseRow;
