/* /ci-runs — CI Runs (SPEC-04 AC-70, 77, 78, 83, 84, 91, 92, 95, 111): reviews executed inside CI, with a
   Refresh button, a banner per repository whose GitHub check is unhealthy, and runs + notices interleaved. */
"use client";

import React from "react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { Button, EmptyState, Icon, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { CiRunsTable } from "@/components/ci-runs-table";
import { useCiRuns, useCiSync } from "@/lib/hooks/ci";
import { apiErrorText, checkBanners, type CiRepoBanner } from "@/lib/ci";
import { s } from "./styles";

function Banner({ banner }: { banner: CiRepoBanner }) {
  const t = useTranslations("ci");
  const format = useFormatter();
  const { state, next_check_at, last_success_at } = banner.check;
  const when = (iso: string | null) => (iso && !Number.isNaN(Date.parse(iso)) ? format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" }) : "");
  // `state` is never "never"/"ok" here (checkBanners filters those out).
  return (
    <div role="status" style={s.banner}>
      <Icon.AlertTriangle size={15} style={{ color: "var(--warn)", marginTop: 2 }} aria-hidden="true" />
      <div>
        <div>{t(`check.banner.${state}`, { repo: banner.repo_full_name, time: when(next_check_at) })}</div>
        {last_success_at && (
          <div style={s.bannerMuted}>{t("check.banner.lastSuccess", { time: when(last_success_at) })}</div>
        )}
      </div>
    </div>
  );
}

export function CiRunsView() {
  const t = useTranslations("ci");
  const { data, isLoading, isError, error, refetch } = useCiRuns();
  const sync = useCiSync();
  const banners = React.useMemo(() => checkBanners(data?.installations ?? []), [data]);
  const hasRows = !!data && (data.runs.length > 0 || data.notices.length > 0);

  return (
    <AppShell crumb={[{ label: t("runs.crumbGroup") }, { label: t("page.crumb") }]}>
      <div style={s.page}>
        <div style={s.header}>
          <div>
            <h1 style={s.h1}>{t("runs.title")}</h1>
            <p style={s.subtitle}>{t("runs.subtitle")}</p>
          </div>
          <div style={s.actions}>
            <span style={s.auto}>{t("runs.autoRefresh")}</span>
            <Button kind="secondary" icon="RefreshCw" loading={sync.isPending} onClick={() => sync.mutate({ force: true })}>
              {sync.isPending ? t("runs.refreshing") : t("runs.refresh")}
            </Button>
          </div>
        </div>

        {isLoading && (
          <div role="status" aria-label={t("runs.loading")} style={s.loading}>
            <Skeleton height={56} />
            <Skeleton height={56} />
            <Skeleton height={56} />
          </div>
        )}
        {isError && (
          <div role="alert" style={s.error}>
            <span>
              {t("runs.loadError")} {apiErrorText(t, error)}
            </span>
            <Button kind="secondary" onClick={() => refetch()}>
              {t("runs.retry")}
            </Button>
          </div>
        )}
        {data && (
          <>
            {banners.length > 0 && (
              <div style={s.banners}>
                {banners.map((b) => (
                  <Banner key={b.repo_id} banner={b} />
                ))}
              </div>
            )}
            {hasRows ? (
              <CiRunsTable runs={data.runs} notices={data.notices} showAgent />
            ) : data.installations.length === 0 ? (
              <EmptyState
                icon="Workflow"
                title={t("runs.noInstallTitle")}
                body={
                  <>
                    {t("runs.noInstallBody")} <Link href="/agents">{t("runs.noInstallCta")}</Link>
                  </>
                }
              />
            ) : (
              <EmptyState icon="Workflow" title={t("runs.emptyTitle")} body={t("runs.emptyBody")} />
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}

export default CiRunsView;
