import type { CSSProperties } from "react";

export const s = {
  root: { flex: "1 1 420px", minWidth: 0 } satisfies CSSProperties,
  card: {
    border: "1px solid var(--border)",
    borderRadius: 8,
    background: "var(--bg-elevated)",
    padding: 18,
    display: "flex",
    flexDirection: "column",
    gap: 14,
  } satisfies CSSProperties,
  headerRight: { display: "flex", alignItems: "center", gap: 10 } satisfies CSSProperties,
  muted: { fontSize: 13.5, color: "var(--text-secondary)" } satisfies CSSProperties,
} as const;
