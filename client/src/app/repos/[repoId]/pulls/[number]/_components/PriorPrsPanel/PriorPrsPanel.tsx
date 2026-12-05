"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Icon, Skeleton } from "@devdigest/ui";
import { usePrHistory } from "@/lib/hooks/pr-history";
import { githubPrUrl } from "@/lib/github-urls";
import { s } from "./styles";

interface PriorPrsPanelProps {
  prId: string | null;
  headSha: string | null | undefined;
  repoFullName: string | null;
  /** PR loaded and its detail not refetching. */
  ready: boolean;
}

/** Collapsible "Prior PRs touching these files" block. Fetches as soon as `ready`
    so the count shows while collapsed; failures stay local to this block. */
export function PriorPrsPanel({ prId, headSha, repoFullName, ready }: PriorPrsPanelProps) {
  const t = useTranslations("brief");
  const { data, isLoading, isError } = usePrHistory(prId, headSha, ready);
  const [open, setOpen] = React.useState(false);
  const bodyId = React.useId();
  const items = data?.history ?? [];

  let body: React.ReactNode;
  if (isError) {
    body = <div style={s.muted}>{t("history.error")}</div>;
  } else if (isLoading || !data) {
    body = (
      <div data-testid="prior-prs-loading" aria-label={t("history.loading")}>
        <Skeleton height={14} width="70%" />
      </div>
    );
  } else if (data.degraded) {
    body = <div style={s.muted}>{t(`history.degraded.${data.reason ?? "github_error"}`)}</div>;
  } else if (items.length === 0) {
    body = <div style={s.muted}>{t("noHistory")}</div>;
  } else {
    body = (
      <ul style={s.list}>
        {items.map((h) => (
          <li key={h.pr_number} style={s.item}>
            <div>
              {repoFullName ? (
                <a
                  href={githubPrUrl(repoFullName, h.pr_number)}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={s.link}
                >
                  #{h.pr_number} {h.title}
                </a>
              ) : (
                <span style={s.link}>
                  #{h.pr_number} {h.title}
                </span>
              )}
              <span style={s.meta}>
                {" · "}
                {h.author}
                {" · "}
                {t("history.merged", { date: new Date(h.merged_at).toLocaleDateString("en-US", { dateStyle: "medium" }) })}
              </span>
            </div>
            {h.files_overlap.length > 0 && (
              <div style={s.tags} aria-label={t("overlap", { count: h.files_overlap.length })}>
                {h.files_overlap.map((f) => (
                  <code key={f} style={s.tag}>
                    {f}
                  </code>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div style={s.root}>
      <button
        type="button"
        style={s.header}
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon.History size={15} aria-hidden />
        <span style={s.title}>{t("history.title")}</span>
        {data && !data.degraded && <Badge>{items.length}</Badge>}
        {open ? <Icon.ChevronDown size={15} aria-hidden /> : <Icon.ChevronRight size={15} aria-hidden />}
      </button>
      <div id={bodyId} hidden={!open}>
        {open && body}
      </div>
    </div>
  );
}
