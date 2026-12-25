"use client";

import { useTranslations } from "next-intl";

/** Opens the trace drawer of one agent run. The visible text is "View trace"; the name adds the agent. */
export function ViewTraceButton({ agentName, onClick }: { agentName: string; onClick: () => void }) {
  const t = useTranslations("multiAgentResults");
  return (
    <button
      type="button"
      className="mono"
      aria-label={t("column.viewTraceFor", { agent: agentName })}
      onClick={onClick}
      style={{
        background: "none",
        border: "none",
        padding: 0,
        cursor: "pointer",
        fontSize: 13,
        color: "var(--text-secondary)",
      }}
    >
      {t("column.viewTrace")}
    </button>
  );
}
