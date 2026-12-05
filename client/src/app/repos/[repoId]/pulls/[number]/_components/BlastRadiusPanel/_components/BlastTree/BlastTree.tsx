"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { DownstreamImpact } from "@devdigest/shared";
import { githubBlobUrl } from "@/lib/github-urls";
import { CRON_COLORS, ENDPOINT_COLORS } from "../../constants";
import { callerTotal, hiddenCallers, symbolLabel } from "../../helpers";
import { s } from "./styles";

interface BlastTreeProps {
  downstream: DownstreamImpact[];
  repoFullName: string | null;
  /** ref_sha ?? head sha — pins caller links to the indexed commit. */
  sha: string;
}

export function BlastTree({ downstream, repoFullName, sha }: BlastTreeProps) {
  return (
    <ul style={s.list}>
      {downstream.map((d) => (
        <SymbolNode key={`${d.file ?? ""}::${d.symbol}`} impact={d} repoFullName={repoFullName} sha={sha} />
      ))}
    </ul>
  );
}

function SymbolNode({ impact, repoFullName, sha }: { impact: DownstreamImpact; repoFullName: string | null; sha: string }) {
  const t = useTranslations("blast");
  const [open, setOpen] = React.useState(true);
  const more = hiddenCallers(impact);
  const bodyId = React.useId();
  const label = symbolLabel(impact.symbol, impact.kind);

  return (
    <li>
      <button
        type="button"
        style={s.head}
        aria-expanded={open}
        aria-controls={bodyId}
        aria-label={t(open ? "collapse" : "expand", { name: label })}
        onClick={() => setOpen((v) => !v)}
      >
        <span aria-hidden style={s.chevron}>
          {open ? "▾" : "▸"}
        </span>
        <span style={s.name}>{label}</span>
        <span style={s.count}>{t("callerCount", { count: callerTotal(impact) })}</span>
      </button>
      {open && (
        <div id={bodyId} style={s.body}>
          <ul style={s.callers}>
            {impact.callers.map((c) => {
              const loc = `${c.file}:${c.line}`;
              return (
                <li key={`${c.name}@${loc}`}>
                  <span style={s.callerName}>{c.name}</span>
                  {repoFullName ? (
                    <a
                      href={githubBlobUrl(repoFullName, sha, c.file, c.line)}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={s.loc}
                    >
                      {loc}
                    </a>
                  ) : (
                    <span style={s.loc}>{loc}</span>
                  )}
                </li>
              );
            })}
          </ul>
          {more > 0 && <div style={s.more}>{t("moreCallers", { count: more })}</div>}
          <ChipGroup label={t("group.endpoints")} items={impact.endpoints_affected} colors={ENDPOINT_COLORS} />
          <ChipGroup label={t("group.crons")} items={impact.crons_affected} colors={CRON_COLORS} />
        </div>
      )}
    </li>
  );
}

function ChipGroup({ label, items, colors }: { label: string; items: string[]; colors: { color: string; bg: string } }) {
  if (items.length === 0) return null;
  return (
    <ul style={{ ...s.chips, listStyle: "none", margin: 0, padding: 0 }} aria-label={label}>
      {items.map((i) => (
        <li key={i} style={{ ...s.chip, color: colors.color, background: colors.bg }}>
          {i}
        </li>
      ))}
    </ul>
  );
}
