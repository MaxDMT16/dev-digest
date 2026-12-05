import type { CSSProperties } from "react";

export const s = {
  columns: { display: "flex", flexWrap: "wrap", gap: 24, alignItems: "flex-start" } satisfies CSSProperties,
  intentCol: { flex: "1 1 420px", minWidth: 0 } satisfies CSSProperties,
  descriptionBox: {
    border: "1px solid var(--border)",
    borderRadius: 8,
    background: "var(--bg-elevated)",
    padding: 18,
    fontSize: 14,
    color: "var(--text-secondary)",
    whiteSpace: "pre-wrap",
    lineHeight: 1.55,
  } satisfies CSSProperties,
} as const;
