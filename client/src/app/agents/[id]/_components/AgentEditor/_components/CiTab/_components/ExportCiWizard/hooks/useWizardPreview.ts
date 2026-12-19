/* The wizard's single preview query: input from the wizard state, debounced after edits (AC-23). */
"use client";

import type { CiPreview, CiPreviewInput } from "@devdigest/shared";
import { useCiPreview } from "@/lib/hooks/ci";
import { PREVIEW_DEBOUNCE_MS } from "../constants";
import { buildPreviewInput } from "../helpers";
import { useDebouncedValue } from "./useDebouncedValue";
import type { WizardState } from "./useWizardState";

export interface PreviewState {
  data: CiPreview | undefined;
  error: unknown;
  /** No result yet for the current choices. */
  isPending: boolean;
  /** Edits not yet reflected in `data` (waiting for the debounce or fetching): Install must wait. */
  settling: boolean;
  input: CiPreviewInput | null;
  refetch: () => void;
}

export function useWizardPreview(agentId: string, st: WizardState): PreviewState {
  const input = buildPreviewInput(st);
  const debounced = useDebouncedValue(input, PREVIEW_DEBOUNCE_MS);
  const q = useCiPreview(agentId, debounced, true);
  const stale = JSON.stringify(input) !== JSON.stringify(debounced);
  return {
    data: input ? q.data : undefined,
    error: input ? q.error : null,
    isPending: input !== null && q.data === undefined && !q.error,
    settling: input !== null && (stale || q.isFetching),
    input,
    refetch: () => void q.refetch(),
  };
}
