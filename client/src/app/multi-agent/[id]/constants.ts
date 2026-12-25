/** Constants for the multi-agent results page. */

/** localStorage key of the Columns/Tabs choice (AC-46). */
export const MODE_STORAGE_KEY = "dd-multi-agent-mode";

export const VIEW_MODES = ["columns", "tabs"] as const;
export type ViewMode = (typeof VIEW_MODES)[number];
export const DEFAULT_MODE: ViewMode = "columns";
