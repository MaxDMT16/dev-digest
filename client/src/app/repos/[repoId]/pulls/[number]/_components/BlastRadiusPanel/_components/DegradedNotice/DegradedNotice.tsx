"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Button } from "@devdigest/ui";
import type { BlastDegradedReason } from "@devdigest/shared";
import { s } from "./styles";

interface DegradedNoticeProps {
  reason: BlastDegradedReason | null | undefined;
  pending: boolean;
  onResync: () => void;
}

export function DegradedNotice({ reason, pending, onResync }: DegradedNoticeProps) {
  const t = useTranslations("blast");
  return (
    <div style={s.box}>
      <Badge color="var(--warn)" bg="var(--warn-bg)">
        {t("degraded.badge")}
      </Badge>
      <span>{t(`degraded.reason.${reason ?? "no_data"}`)}</span>
      {reason !== "flag_off" && (
        <Button kind="secondary" size="sm" icon="RefreshCw" disabled={pending} onClick={onResync}>
          {pending ? t("resyncing") : t("resync")}
        </Button>
      )}
    </div>
  );
}
