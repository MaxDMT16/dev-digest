"use client";

import React from "react";
import { SectionLabel } from "@devdigest/ui";
import type { PrFile, ReviewRecord } from "@devdigest/shared";
import { IntentPanel } from "../IntentPanel";
import { BlastRadiusPanel } from "../BlastRadiusPanel";
import { PrBriefCard } from "../PrBriefCard";
import { s } from "./styles";

interface OverviewTabProps {
  prId: string | null;
  repoId: string;
  repoFullName: string | null;
  prBody: string | null | undefined;
  prHeadSha: string | null | undefined;
  /** PR detail loaded and not refetching (gates the blast-radius request). */
  detailReady: boolean;
  files: readonly PrFile[] | undefined;
  reviews: readonly ReviewRecord[] | undefined;
  /** Open Files changed on a file (and line) from the PR Brief. */
  onNavigateToFile: (path: string, line: number | null) => void;
}

export function OverviewTab({ prId, repoId, repoFullName, prBody, prHeadSha, detailReady, files, reviews, onNavigateToFile }: OverviewTabProps) {
  return (
    <>
      <PrBriefCard
        prId={prId}
        headSha={prHeadSha}
        ready={detailReady}
        files={files}
        reviews={reviews}
        onNavigateToFile={onNavigateToFile}
      >
        <div style={s.columns}>
          <div style={s.intentCol}>
            <IntentPanel prId={prId} prHeadSha={prHeadSha} />
          </div>
          <BlastRadiusPanel
            prId={prId}
            repoId={repoId}
            repoFullName={repoFullName}
            headSha={prHeadSha}
            ready={detailReady}
          />
        </div>
      </PrBriefCard>
      {prBody && (
        <section>
          <SectionLabel icon="MessageSquare">Description</SectionLabel>
          <div style={s.descriptionBox}>{prBody}</div>
        </section>
      )}
    </>
  );
}
