/* TraceBody — the Trace tab content: Configuration, Stats, Findings, Prompt
   assembly, Tool calls, and Raw output sections for one persisted RunTrace. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@devdigest/ui";
import type { RunTrace, FindingRecord } from "@devdigest/shared";
import { PROMPT_COLORS } from "../../constants";
import { formatTokenCount } from "@/lib/format-usage";
import { formatSeconds, formatTokens } from "../../helpers";
import { s } from "../../styles";
import { TraceSection } from "../TraceSection";
import { ToolCallRow } from "../ToolCallRow";
import { PromptBlock } from "../PromptBlock";
import { SpecsRead } from "../SpecsRead";
import { FindingsSection } from "../FindingsSection";
import { ModelCalls } from "../ModelCalls";
import { GroundingRejected } from "../GroundingRejected";
import { Row, Stat } from "../atoms";

export function TraceBody({ trace, findings }: { trace: RunTrace; findings: FindingRecord[] }) {
  const t = useTranslations("runs");
  const stats = trace.stats;
  const pa = trace.prompt_assembly;
  const bt = trace.prompt_block_tokens;
  const est = (n: number | null | undefined) =>
    n == null ? t("trace.prompt.estimateUnknown") : t("trace.prompt.estimate", { tokens: formatTokenCount(n) });
  return (
    <>
      <TraceSection icon="Settings" title={t("trace.configuration")}>
        <div style={s.configList}>
          <Row label={t("trace.config.model")}>
            <span className="mono" style={s.configModel}>
              {trace.config.model}
            </span>
          </Row>
          <Row label={t("trace.config.provider")}>
            <span className="mono" style={s.configProvider}>
              {trace.config.provider ?? "—"}
            </span>
          </Row>
          <Row label={t("trace.config.memoryPulled")}>
            <span>{t("trace.config.items", { count: trace.memory_pulled.length })}</span>
          </Row>
          <Row label={t("trace.config.specsRead")}>
            <SpecsRead trace={trace} />
          </Row>
        </div>
      </TraceSection>

      <TraceSection
        icon="Gauge"
        title={t("trace.stats")}
        right={
          <Badge color="var(--ok)" bg="var(--ok-bg)" icon="Check">
            {stats.grounding}
          </Badge>
        }
      >
        <div style={s.statsRow}>
          <Stat label={t("trace.stat.duration")} val={formatSeconds(stats.duration_ms)} />
          <Stat label={t("trace.stat.tokens")} val={formatTokens(stats.tokens_in, stats.tokens_out)} />
          <Stat label={t("trace.stat.findings")} val={stats.findings} />
        </div>
      </TraceSection>

      <FindingsSection findings={findings} />

      <TraceSection icon="Gauge" title={t("trace.modelCalls.title")}>
        <ModelCalls calls={trace.model_calls} />
      </TraceSection>

      <TraceSection icon="AlertOctagon" title={t("trace.rejected.title")}>
        <GroundingRejected items={trace.grounding_rejected} />
      </TraceSection>

      <TraceSection icon="FileText" title={t("trace.promptAssembly")} defaultOpen={false}>
        <PromptBlock label={t("trace.prompt.system")} text={pa.system} color={PROMPT_COLORS.system} estimate={est(bt?.system)} />
        {pa.skills != null && (
          <PromptBlock label={t("trace.prompt.skills")} text={pa.skills} color={PROMPT_COLORS.skills} estimate={est(bt?.skills)} />
        )}
        {pa.memory != null && (
          <PromptBlock label={t("trace.prompt.memory")} text={pa.memory} color={PROMPT_COLORS.memory} estimate={est(bt?.memory)} />
        )}
        {pa.repo_map != null && (
          <PromptBlock label={t("trace.prompt.repoMap")} text={pa.repo_map} color={PROMPT_COLORS.repoMap} estimate={est(bt?.repo_map)} />
        )}
        {pa.specs != null && (
          <PromptBlock label={t("trace.prompt.specs")} text={pa.specs} color={PROMPT_COLORS.specs} estimate={est(bt?.specs)} />
        )}
        {pa.callers != null && (
          <PromptBlock label={t("trace.prompt.callers")} text={pa.callers} color={PROMPT_COLORS.callers} estimate={est(bt?.callers)} />
        )}
        {pa.pr_description != null && (
          <PromptBlock
            label={t("trace.prompt.prDescription")}
            text={pa.pr_description}
            color={PROMPT_COLORS.prDescription}
            estimate={est(bt?.pr_description)}
          />
        )}
        {pa.intent != null && (
          <PromptBlock label={t("trace.prompt.intent")} text={pa.intent} color={PROMPT_COLORS.intent} estimate={est(bt?.intent)} />
        )}
        <PromptBlock label={t("trace.prompt.user")} text={pa.user} color={PROMPT_COLORS.user} estimate={est(bt?.user_total)} />
        <div style={s.promptRow}>
          <div style={s.promptHead}>
            <span style={s.promptDot(PROMPT_COLORS.user)} />
            <span style={s.promptLabel}>{t("trace.prompt.diffAndTask")}</span>
            <span style={{ ...s.promptEstimate, marginLeft: "auto" }}>{est(bt?.diff_and_task)}</span>
          </div>
        </div>
      </TraceSection>

      <TraceSection
        icon="Wrench"
        title={t("trace.toolCalls")}
        right={<Badge color="var(--text-muted)">{trace.tool_calls.length}</Badge>}
      >
        {trace.tool_calls.length === 0 ? (
          <span style={s.noToolCalls}>{t("trace.noToolCalls")}</span>
        ) : (
          trace.tool_calls.map((tc, i) => <ToolCallRow key={i} tc={tc} />)
        )}
      </TraceSection>

      <TraceSection icon="Code" title={t("trace.rawOutput")} defaultOpen={false}>
        <pre className="mono" style={s.rawPre}>
          {trace.raw_output || "—"}
        </pre>
      </TraceSection>
    </>
  );
}
