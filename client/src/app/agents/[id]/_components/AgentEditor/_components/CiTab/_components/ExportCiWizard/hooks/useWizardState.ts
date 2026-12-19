/* Wizard state machine. Server data (preview, installations) stays in the query cache; this holds only
   the user's choices and edits. `workflowText === null` means "use the generated workflow",
   `memory === null` means "use the entries from the studio". */
"use client";

import { useReducer } from "react";
import type { CiMemoryEntry, CiPostAs, CiTrigger } from "@devdigest/shared";

export type WizardStep = 0 | 1 | 2 | 3;
export type InstallMode = "pr" | "zip";
/** A memory entry with a client id used as React key (entries can be edited and removed). */
export interface MemoryItem extends CiMemoryEntry {
  id: string;
}

export interface WizardState {
  step: WizardStep;
  repoId: string;
  installationId: string | null;
  triggers: CiTrigger[];
  postAs: CiPostAs;
  workflowText: string | null;
  memory: MemoryItem[] | null;
  selectedPath: string | null;
  installMode: InstallMode;
  confirmNewPr: boolean;
}

export type WizardAction =
  | { type: "step"; step: WizardStep }
  | { type: "repo"; repoId: string }
  | { type: "options"; triggers?: CiTrigger[]; postAs?: CiPostAs; discardWorkflow?: boolean }
  | { type: "workflow"; text: string }
  | { type: "resetWorkflow" }
  | { type: "memory"; items: MemoryItem[] }
  | { type: "file"; path: string }
  | { type: "mode"; mode: InstallMode }
  | { type: "confirmNewPr" };

export const ALL_TRIGGERS: readonly CiTrigger[] = ["opened", "synchronize", "reopened"];
export const DEFAULT_TRIGGERS: CiTrigger[] = ["opened", "synchronize"];

let seq = 0;
export const newMemoryId = (): string => `mem-${++seq}`;

export function initialState(initial: { repoId?: string; installationId?: string }): WizardState {
  return {
    step: initial.repoId ? 1 : 0,
    repoId: initial.repoId ?? "",
    installationId: initial.installationId ?? null,
    triggers: DEFAULT_TRIGGERS,
    postAs: "github_review",
    workflowText: null,
    memory: null,
    selectedPath: null,
    installMode: "pr",
    confirmNewPr: false,
  };
}

export function reduce(st: WizardState, a: WizardAction): WizardState {
  switch (a.type) {
    case "step":
      return { ...st, step: a.step };
    case "repo":
      return st.repoId === a.repoId
        ? st
        : { ...st, repoId: a.repoId, installationId: null, workflowText: null, memory: null, selectedPath: null, confirmNewPr: false };
    case "options":
      return {
        ...st,
        triggers: a.triggers ?? st.triggers,
        postAs: a.postAs ?? st.postAs,
        workflowText: a.discardWorkflow ? null : st.workflowText,
      };
    case "workflow":
      return { ...st, workflowText: a.text };
    case "resetWorkflow":
      return { ...st, workflowText: null };
    case "memory":
      return { ...st, memory: a.items };
    case "file":
      return { ...st, selectedPath: a.path };
    case "mode":
      return { ...st, installMode: a.mode };
    case "confirmNewPr":
      return { ...st, confirmNewPr: true };
  }
}

export function useWizardState(initial: { repoId?: string; installationId?: string }) {
  return useReducer(reduce, initial, initialState);
}
