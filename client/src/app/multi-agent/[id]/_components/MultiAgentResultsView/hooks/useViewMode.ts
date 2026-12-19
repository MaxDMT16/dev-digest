"use client";

import React from "react";
import { DEFAULT_MODE, MODE_STORAGE_KEY, type ViewMode } from "../../../constants";
import { parseMode } from "../../../helpers";

/** Columns/Tabs choice persisted in localStorage. Read after mount so server and first client render match (AC-46). */
export function useViewMode(): [ViewMode, (mode: ViewMode) => void] {
  const [mode, setMode] = React.useState<ViewMode>(DEFAULT_MODE);

  React.useEffect(() => {
    try {
      setMode(parseMode(window.localStorage.getItem(MODE_STORAGE_KEY)));
    } catch {
      // storage unavailable (private mode): keep the default
    }
  }, []);

  const choose = React.useCallback((next: ViewMode) => {
    setMode(next);
    try {
      window.localStorage.setItem(MODE_STORAGE_KEY, next);
    } catch {
      // not persisted; the choice still applies for this visit
    }
  }, []);

  return [mode, choose];
}
