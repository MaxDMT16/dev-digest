"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Button, Chip, EmptyState, ErrorState, SectionLabel, Skeleton } from "@devdigest/ui";
import type { IntentConfidence, IntentSource, PrIntentRecord } from "@devdigest/shared";
import { ApiError } from "@/lib/api";
import { useDeriveIntent, useDeriveIntentError, useIsDerivingIntent, usePrIntent } from "@/lib/hooks/intent";
import { s } from "./styles";

interface IntentPanelProps {
  prId: string | null;
  prHeadSha: string | null | undefined;
}

const CONFIDENCE_COLORS: Record<IntentConfidence, { color: string; bg: string }> = {
  high: { color: "var(--ok)", bg: "var(--ok-bg)" },
  medium: { color: "var(--warn)", bg: "var(--warn-bg)" },
  low: { color: "var(--crit)", bg: "var(--crit-bg)" },
};

const REF_KINDS: ReadonlySet<IntentSource["kind"]> = new Set(["issue", "doc", "external"]);

function sourceLabel(src: IntentSource): string {
  return REF_KINDS.has(src.kind) ? src.ref : src.kind;
}

export function IntentPanel({ prId, prHeadSha }: IntentPanelProps) {
  const t = useTranslations("brief");
  const { data, isLoading, isError, error } = usePrIntent(prId);
  const derive = useDeriveIntent(prId);
  const deriving = useIsDerivingIntent(prId);
  const deriveError = useDeriveIntentError(prId);

  const intent = data?.intent ?? null;
  const pending = deriving || derive.isPending;

  const header = (right?: React.ReactNode) => (
    <SectionLabel icon="Target" right={right}>
      {t("block.intent")}
    </SectionLabel>
  );

  let body: React.ReactNode;
  if (isLoading) {
    body = (
      <div data-testid="intent-loading" style={s.card}>
        <Skeleton height={18} width="70%" />
        <Skeleton height={14} />
        <Skeleton height={14} width="60%" />
      </div>
    );
  } else if (pending && !intent) {
    body = (
      <div role="status" style={{ ...s.card, ...s.center }}>
        <Skeleton height={14} width={14} style={{ borderRadius: 99 }} />
        {t("intent.deriving")}
      </div>
    );
  } else if (deriveError && !intent) {
    body = (
      <ErrorState
        title={t("intent.error")}
        body={deriveError instanceof ApiError ? deriveError.message : undefined}
        onRetry={() => derive.mutate({ force: false })}
      />
    );
  } else if (isError && !intent) {
    body = (
      <ErrorState
        title={t("intent.error")}
        body={error instanceof ApiError ? error.message : undefined}
        onRetry={() => derive.mutate({ force: false })}
      />
    );
  } else if (!intent) {
    body = (
      <EmptyState
        icon="Target"
        title={t("intent.empty")}
        cta={t("intent.derive")}
        onCta={() => derive.mutate({ force: false })}
      />
    );
  } else {
    body = (
      <>
        {deriveError && !pending && (
          <div role="alert" style={s.hint}>
            {t("intent.error")}
            {deriveError instanceof ApiError ? ` ${deriveError.message}` : ""}
          </div>
        )}
        <IntentBody intent={intent} prHeadSha={prHeadSha} />
      </>
    );
  }

  const regenerate = intent ? (
    <Button
      kind="secondary"
      size="sm"
      icon="RefreshCw"
      disabled={pending}
      onClick={() => derive.mutate({ force: true })}
    >
      {pending ? t("intent.regenerating") : t("intent.regenerate")}
    </Button>
  ) : null;

  return (
    <section>
      {header(
        intent ? (
          <div style={s.right}>
            <Badge color={CONFIDENCE_COLORS[intent.confidence].color} bg={CONFIDENCE_COLORS[intent.confidence].bg}>
              {t(`intent.confidence.${intent.confidence}`)}
            </Badge>
            {regenerate}
          </div>
        ) : undefined,
      )}
      {body}
    </section>
  );
}

function IntentBody({ intent, prHeadSha }: { intent: PrIntentRecord; prHeadSha: string | null | undefined }) {
  const t = useTranslations("brief");
  const used = intent.sources.filter((x) => x.status === "used" || x.status === "truncated");
  const unfetched = intent.sources.filter((x) => x.status === "unfetched");
  const stale = !!intent.head_sha && !!prHeadSha && intent.head_sha !== prHeadSha;

  return (
    <div style={s.card}>
      <blockquote style={s.quote}>{intent.intent}</blockquote>

      <div style={s.scopeGrid}>
        <ScopeList label={t("intent.inScope")} items={intent.in_scope} />
        <ScopeList label={t("intent.outOfScope")} items={intent.out_of_scope} />
      </div>

      {intent.risk_areas.length > 0 && (
        <div>
          <div style={s.subLabel}>{t("intent.riskAreas")}</div>
          <div style={s.chips}>
            {intent.risk_areas.map((r) => (
              <Chip key={r}>{r}</Chip>
            ))}
          </div>
        </div>
      )}

      <div style={s.meta}>
        {used.length > 0 && (
          <div style={s.sources}>{t("intent.sources", { sources: used.map(sourceLabel).join(", ") })}</div>
        )}
        {unfetched.length > 0 && (
          <div style={s.muted}>
            {t("intent.unfetched", { hosts: unfetched.map((x) => x.ref).join(", ") })}
          </div>
        )}
        {intent.confidence === "low" && <div style={s.hint}>{t("intent.lowHint")}</div>}
        {stale && <div style={s.hint}>{t("intent.stale", { sha: intent.head_sha!.slice(0, 7) })}</div>}
      </div>
    </div>
  );
}

function ScopeList({ label, items }: { label: string; items: string[] }) {
  return (
    <div>
      <div style={s.subLabel}>{label}</div>
      <ul style={s.list} aria-label={label}>
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </div>
  );
}
