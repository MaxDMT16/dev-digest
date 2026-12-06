"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { BriefInputStatus } from "@devdigest/shared";
import { s } from "../../styles";

export function MissingInputs({ inputs }: { inputs: readonly BriefInputStatus[] }) {
  const t = useTranslations("brief");
  if (inputs.length === 0) return null;
  return (
    <div style={s.inputs}>
      <h3 style={s.heading}>{t("inputs.title")}</h3>
      <ul style={s.list}>
        {inputs.map((i) => (
          <li key={i.input}>
            {t(`inputs.${i.input}`)}: {t(`inputs.status.${i.status}`)}
            {i.reason ? ` (${t(`inputs.reason.${i.reason}`)})` : ""}
          </li>
        ))}
      </ul>
    </div>
  );
}
