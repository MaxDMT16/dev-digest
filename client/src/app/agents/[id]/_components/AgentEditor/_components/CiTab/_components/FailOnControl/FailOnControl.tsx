/* Fail CI on — segmented radio group bound to the agent's `ci_fail_on` (AC-86). Saves through useUpdateAgent. */
"use client";

import { useTranslations } from "next-intl";
import type { Agent, CiFailOn } from "@devdigest/shared";
import { useUpdateAgent } from "@/lib/hooks/agents";
import { s } from "../../styles";

const VALUES: readonly CiFailOn[] = ["never", "critical", "warning", "any"];

export function FailOnControl({ agent }: { agent: Agent }) {
  const t = useTranslations("ci");
  const update = useUpdateAgent();
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div role="radiogroup" aria-label={t("failOn.label")} style={s.radios}>
        <span style={s.sectionLabel} aria-hidden="true">
          {t("failOn.label")}
        </span>
        {VALUES.map((v) => (
          <label key={v} style={s.radioLabel}>
            <input
              type="radio"
              name={`ci-fail-on-${agent.id}`}
              value={v}
              checked={agent.ci_fail_on === v}
              disabled={update.isPending}
              onChange={() => update.mutate({ id: agent.id, patch: { ci_fail_on: v } })}
            />
            {t(`failOn.${v}`)}
          </label>
        ))}
        {update.isPending && <span style={s.muted}>{t("failOn.saving")}</span>}
      </div>
      <p style={{ ...s.muted, margin: 0 }}>{t("failOn.hint")}</p>
    </div>
  );
}
