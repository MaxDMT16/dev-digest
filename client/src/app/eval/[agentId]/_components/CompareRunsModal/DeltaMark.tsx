/* DeltaMark — a signed delta with an arrow, colored by whether the direction is good; never color-only. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";

export interface DeltaMarkProps {
  text: string | null;
  sign: number;
  goodWhenUp: boolean;
}

function deltaColor(sign: number, goodWhenUp: boolean): string {
  if (sign === 0) return "var(--text-muted)";
  return sign > 0 === goodWhenUp ? "var(--ok)" : "var(--crit)";
}

function arrow(sign: number): string {
  if (sign === 0) return "";
  return sign > 0 ? "▲ " : "▼ ";
}

export function DeltaMark({ text, sign, goodWhenUp }: DeltaMarkProps) {
  const t = useTranslations("eval");
  if (text == null) return <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{t("compare.deltaNone")}</span>;
  const value = text.replace(/^[+-]/, "");
  const accessible = sign === 0 ? t("delta.same") : t(sign > 0 ? "compare.deltaUp" : "compare.deltaDown", { value });
  return (
    <span aria-label={accessible} role="img" style={{ fontSize: 13, fontWeight: 600, color: deltaColor(sign, goodWhenUp) }}>
      <span aria-hidden="true">
        {arrow(sign)}
        {value}
      </span>
    </span>
  );
}
