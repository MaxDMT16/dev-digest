"use client";

import { useEffect, useState } from "react";

/** Follows `value` after `delayMs` of quiet. The first non-null value passes immediately, so opening the
    wizard on a prefilled repository does not wait. Compared by JSON so a new equal object is no change. */
export function useDebouncedValue<T>(value: T | null, delayMs: number): T | null {
  const [debounced, setDebounced] = useState<T | null>(value);
  const key = JSON.stringify(value);
  useEffect(() => {
    if (value === null || debounced === null) {
      setDebounced(value);
      return;
    }
    const id = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the value
  }, [key, delayMs]);
  return debounced;
}
