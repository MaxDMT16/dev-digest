"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, Checkbox, Icon } from "@devdigest/ui";
import { AgentIdentityIcon } from "@/components/agent-identity";
import { useAgents } from "@/lib/hooks/agents";
import { useRunReview } from "@/lib/hooks/reviews";
import { useAgentEstimates, useStartMultiAgentRun } from "@/lib/hooks/multi-agent";
import { activeMultiRunId, selectionProblem } from "@/lib/multi-agent";
import { estimateLabel } from "../../helpers";
import { s } from "../../styles";

interface PickerPanelProps {
  prId: string;
  warnMerged: boolean;
  onClose: () => void;
  onRunStart?: () => void;
  onRunsStarted?: () => void;
}

export function PickerPanel({ prId, warnMerged, onClose, onRunStart, onRunsStarted }: PickerPanelProps) {
  const t = useTranslations("prReview");
  const router = useRouter();
  const panelRef = React.useRef<HTMLDivElement>(null);
  const { data: agents } = useAgents();
  const { data: estimates } = useAgentEstimates(prId);
  const single = useRunReview();
  const multi = useStartMultiAgentRun();

  const [selected, setSelected] = React.useState<string[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [activeId, setActiveId] = React.useState<string | null>(null);

  const enabled = (agents ?? []).filter((a) => a.enabled);
  const estimateById = new Map((estimates?.agents ?? []).map((e) => [e.agent_id, e.last_run?.duration_ms ?? null]));
  const problem = selectionProblem(selected.length);
  const blocked = problem === "none" || problem === "too_many";
  const pending = single.isPending || multi.isPending;

  React.useEffect(() => {
    panelRef.current?.querySelector<HTMLElement>('[role="checkbox"]')?.focus();
  }, [enabled.length]);

  const toggle = (id: string, on: boolean) => {
    setSelected((cur) => (on ? (cur.includes(id) ? cur : [...cur, id]) : cur.filter((x) => x !== id)));
  };

  const run = async () => {
    setError(null);
    setActiveId(null);
    try {
      if (selected.length === 1) {
        onRunStart?.();
        await single.mutateAsync({ prId, agentId: selected[0] });
        onRunsStarted?.();
        onClose();
      } else {
        const res = await multi.mutateAsync({ prId, agentIds: selected });
        onClose();
        router.push(`/multi-agent/${res.multi_agent_run_id}`);
      }
    } catch (err) {
      const id = activeMultiRunId(err);
      if (id) setActiveId(id);
      else setError(err instanceof Error ? err.message : t("picker.genericError"));
    }
  };

  return (
    <div ref={panelRef} role="dialog" aria-label={t("picker.heading")} style={s.panel}>
      <div style={s.head}>
        <span style={s.heading}>{t("picker.heading")}</span>
        <button type="button" style={s.clear} onClick={() => setSelected([])}>
          {t("picker.clear")}
        </button>
      </div>
      {warnMerged && <span style={s.muted}>{t("runReview.mergedWarning")}</span>}
      {enabled.length === 0 ? (
        <div style={s.list}>
          <span style={s.muted}>{t("picker.empty")}</span>
          <Link href="/agents" style={s.link}>
            {t("picker.createAgent")}
          </Link>
        </div>
      ) : (
        <>
          <div style={s.list}>
            {enabled.map((a) => (
              <Checkbox
                key={a.id}
                checked={selected.includes(a.id)}
                onChange={(v) => toggle(a.id, v)}
                label={
                  <span style={s.rowLabel}>
                    <AgentIdentityIcon agentId={a.id} size={13} />
                    <span style={s.rowName}>{a.name}</span>
                    <span style={s.estimate}>{estimateLabel(estimateById.get(a.id))}</span>
                  </span>
                }
              />
            ))}
          </div>
          {problem === "too_many" && (
            <span id="picker-hint" style={s.error}>
              {t("picker.tooMany")}
            </span>
          )}
          {error && (
            <span role="alert" style={s.error}>
              {error}
            </span>
          )}
          {activeId && (
            <span role="alert" style={s.error}>
              {t("picker.active")}{" "}
              <Link href={`/multi-agent/${activeId}`} style={s.link}>
                {t("picker.openActive")}
              </Link>
            </span>
          )}
          <Button
            kind="primary"
            size="md"
            full
            icon="Users"
            loading={pending}
            disabled={blocked || pending}
            aria-describedby={problem === "too_many" ? "picker-hint" : undefined}
            onClick={run}
          >
            {t("picker.run", { count: selected.length })}
          </Button>
        </>
      )}
      <div style={s.divider} />
      <div style={s.footer}>
        <Link href="/agents" style={s.footerLink}>
          <Icon.Settings size={14} />
          {t("picker.manage")}
        </Link>
        <Link href={`/multi-agent?pr=${encodeURIComponent(prId)}`} style={s.footerLink}>
          <Icon.Settings size={14} />
          {t("picker.configure")}
        </Link>
      </div>
    </div>
  );
}
