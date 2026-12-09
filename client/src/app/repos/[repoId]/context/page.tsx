/* Project Context — /repos/:repoId/context. Thin route page; content is
   delegated to _components/ProjectContextView (keyed by repoId so the
   selection and search reset when the repository changes). */
"use client";

import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { AppShell } from "@/components/app-shell";
import { RepoNotFound } from "@/components/repo-not-found";
import { useActiveRepo, useRepoNotFound } from "@/lib/repo-context";
import { ProjectContextView } from "./_components/ProjectContextView";

export default function ProjectContextPage() {
  const t = useTranslations("context");
  const params = useParams<{ repoId: string }>();
  const repoId = params.repoId;
  const { activeRepo } = useActiveRepo();
  const repoNotFound = useRepoNotFound(repoId);

  const crumb = [
    ...(activeRepo?.full_name ? [{ label: activeRepo.full_name, mono: true }] : []),
    { label: t("page.title") },
  ];

  return (
    <AppShell crumb={crumb}>
      {repoNotFound ? <RepoNotFound /> : <ProjectContextView key={repoId} repoId={repoId} />}
    </AppShell>
  );
}
