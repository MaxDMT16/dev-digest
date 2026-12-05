"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { DownstreamImpact } from "@devdigest/shared";
import { CRON_COLORS, ENDPOINT_COLORS } from "../../constants";
import { COL_X, LEGEND_HEIGHT, NODE_HEIGHT, NODE_WIDTH, VIEW_WIDTH } from "./constants";
import { layoutGraph, type GraphNode } from "./layout";
import { s } from "./styles";

interface BlastGraphProps {
  downstream: DownstreamImpact[];
}

const SYMBOL_COLORS = { color: "var(--text-primary)", bg: "var(--bg-subtle, var(--bg-elevated))" } as const;
const CALLER_COLORS = { color: "var(--text-secondary)", bg: "var(--bg-elevated)" } as const;

function curve(from: GraphNode, to: GraphNode): string {
  const x1 = from.x + NODE_WIDTH;
  const y1 = from.y + NODE_HEIGHT / 2;
  const x2 = to.x;
  const y2 = to.y + NODE_HEIGHT / 2;
  const mx = (x1 + x2) / 2;
  return `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`;
}

export function BlastGraph({ downstream }: BlastGraphProps) {
  const t = useTranslations("blast");
  const layout = React.useMemo(() => layoutGraph(downstream), [downstream]);

  if (layout.callers.length === 0 && layout.targets.length === 0) {
    return <div style={s.muted}>{t("graph.empty")}</div>;
  }

  const height = layout.height + LEGEND_HEIGHT;
  const legend: { key: string; label: string; colors: { color: string; bg: string } }[] = [
    { key: "symbol", label: t("legend.symbol"), colors: SYMBOL_COLORS },
    { key: "caller", label: t("legend.caller"), colors: CALLER_COLORS },
    { key: "endpoint", label: t("legend.endpoint"), colors: ENDPOINT_COLORS },
    { key: "cron", label: t("legend.cron"), colors: CRON_COLORS },
  ];

  const node = (n: GraphNode, colors: { color: string; bg: string }, kind: string) => (
    <g key={n.id} data-node={kind} transform={`translate(${n.x},${n.y})`}>
      <title>{n.title}</title>
      <rect width={NODE_WIDTH} height={NODE_HEIGHT} rx={5} fill={colors.bg} stroke={colors.color} strokeOpacity={0.5} />
      <text x={8} y={NODE_HEIGHT / 2} dominantBaseline="central" fontSize={12} fill={colors.color}>
        {n.label}
      </text>
    </g>
  );

  return (
    <div style={s.wrap}>
      <svg
        role="img"
        aria-label={t("graph.ariaLabel")}
        viewBox={`0 0 ${VIEW_WIDTH} ${height}`}
        width="100%"
        style={{ ...s.svg, maxHeight: height * 2 }}
        preserveAspectRatio="xMinYMin meet"
      >
        <g fill="none" strokeWidth={1.2} strokeOpacity={0.55}>
          {layout.edges.map((e) => (
            <path
              key={e.id}
              d={curve(e.from, e.to)}
              stroke={e.kind === "cron" ? CRON_COLORS.color : e.kind === "endpoint" ? ENDPOINT_COLORS.color : "var(--border-strong, var(--border))"}
            />
          ))}
        </g>
        {layout.symbols.map((n) => node(n, SYMBOL_COLORS, "symbol"))}
        {layout.callers.map((n) => node(n, CALLER_COLORS, "caller"))}
        {layout.targets.map((n) => node(n, n.kind === "cron" ? CRON_COLORS : ENDPOINT_COLORS, n.kind))}
        <g transform={`translate(${COL_X.symbol},${layout.height + 6})`} fontSize={11} fill="var(--text-secondary)">
          {legend.map((l, i) => (
            <g key={l.key} data-legend={l.key} transform={`translate(${i * 150},0)`}>
              <rect width={10} height={10} y={3} rx={2} fill={l.colors.bg} stroke={l.colors.color} />
              <text x={16} y={8} dominantBaseline="central">
                {l.label}
              </text>
            </g>
          ))}
        </g>
      </svg>
      {layout.hidden > 0 && <div style={s.muted}>{t("moreCallers", { count: layout.hidden })}</div>}
    </div>
  );
}
