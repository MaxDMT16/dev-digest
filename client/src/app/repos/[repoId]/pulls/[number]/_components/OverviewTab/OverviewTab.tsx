"use client";

import React from "react";
import { SectionLabel } from "@devdigest/ui";
import { IntentPanel } from "../IntentPanel";
import { BlastRadiusPanel } from "../BlastRadiusPanel";
import { s } from "./styles";

interface OverviewTabProps {
  prId: string | null;
  repoId: string;
  repoFullName: string | null;
  prBody: string | null | undefined;
  prHeadSha: string | null | undefined;
  /** PR detail loaded and not refetching (gates the blast-radius request). */
  detailReady: boolean;
}

export function OverviewTab({ prId, repoId, repoFullName, prBody, prHeadSha, detailReady }: OverviewTabProps) {
  return (
    <>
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
      {prBody && (
        <section>
          <SectionLabel icon="MessageSquare">Description</SectionLabel>
          <div style={s.descriptionBox}>{prBody}</div>
        </section>
      )}
    </>
  );
}
