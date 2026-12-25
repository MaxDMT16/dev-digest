import { formatDuration } from "@/lib/format-duration";
import { formatUsd } from "@/lib/format-usage";
import type { SelectionEstimate } from "@/lib/multi-agent";

/** "≥" in front of a value that is only a lower bound (some agents have no estimate). */
export function withPartialMark(text: string, partial: boolean, mark: string): string {
  return partial && text !== "—" ? `${mark}${text}` : text;
}

export function estimateTexts(e: SelectionEstimate, mark: string): { duration: string; cost: string } {
  return {
    duration: withPartialMark(formatDuration(e.durationMs), e.durationPartial, mark),
    cost: withPartialMark(formatUsd(e.costUsd), e.costPartial, mark),
  };
}
