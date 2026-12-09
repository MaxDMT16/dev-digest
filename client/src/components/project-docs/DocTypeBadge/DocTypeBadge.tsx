"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@devdigest/ui";
import type { ProjectDocType } from "@devdigest/shared";

const COLORS: Record<ProjectDocType, { color: string; bg: string }> = {
  specs: { color: "var(--accent)", bg: "var(--accent-bg)" },
  docs: { color: "var(--ok)", bg: "var(--ok-bg, rgba(34,197,94,0.12))" },
  insights: { color: "var(--warn, #d97706)", bg: "var(--warn-bg, rgba(217,119,6,0.12))" },
};

/** Document type as text (never colour alone). */
export function DocTypeBadge({ type }: { type: ProjectDocType }) {
  const t = useTranslations("context");
  const c = COLORS[type];
  return (
    <Badge color={c.color} bg={c.bg}>
      {t(`list.type.${type}`)}
    </Badge>
  );
}
