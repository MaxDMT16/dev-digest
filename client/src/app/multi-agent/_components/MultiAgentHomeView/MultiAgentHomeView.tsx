/* /multi-agent — Configure run (SPEC-05 AC-58..62) and the recent multi-agent runs list (AC-63, AC-64). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { AppShell } from "@/components/app-shell";
import { ConfigureRun } from "../ConfigureRun";
import { RecentRuns } from "../RecentRuns";
import { s } from "./styles";

export function MultiAgentHomeView({ initialPrId }: { initialPrId: string | null }) {
  const t = useTranslations("multiAgent");
  return (
    <AppShell crumb={[{ label: t("page.breadcrumbRoot") }, { label: t("page.breadcrumbCurrent") }]}>
      <div style={s.page}>
        <ConfigureRun initialPrId={initialPrId} />
        <RecentRuns />
      </div>
    </AppShell>
  );
}

export default MultiAgentHomeView;
