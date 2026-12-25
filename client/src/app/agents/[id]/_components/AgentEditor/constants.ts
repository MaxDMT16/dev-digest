import type { IconName } from "@devdigest/ui";

/** Editor tab descriptor. `labelKey` resolves under the `agents` namespace. */
export interface EditorTab {
  key: string;
  labelKey: string;
  icon: IconName;
}

/** Editor tabs. Config, Skills, Context, Evals and CI ship today; Stats comes later. */
export const TABS: readonly EditorTab[] = [
  { key: "config", labelKey: "editor.tabs.config", icon: "Settings" },
  { key: "skills", labelKey: "editor.tabs.skills", icon: "Sparkles" },
  { key: "context", labelKey: "editor.tabs.context", icon: "FileText" },
  { key: "evals", labelKey: "editor.tabs.evals", icon: "Gauge" },
  { key: "ci", labelKey: "editor.tabs.ci", icon: "Workflow" },
];

export const DEFAULT_TAB = "config";

/** Maps the raw `?tab=` value to a registered tab key; unknown or missing falls back to Config. */
export function resolveTab(raw: string | null | undefined): string {
  return TABS.some((tb) => tb.key === raw) ? (raw as string) : DEFAULT_TAB;
}
