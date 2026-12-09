import type { CSSProperties } from "react";

export const s = {
  list: { display: "flex", flexDirection: "column", gap: 8 } satisfies CSSProperties,
  row: (active: boolean, over: boolean): CSSProperties => ({
    display: "flex",
    alignItems: "center",
    gap: 12,
    padding: "10px 14px",
    borderRadius: 8,
    border: "1px solid " + (over ? "var(--accent)" : "var(--border)"),
    background: active ? "var(--bg-hover)" : "var(--bg-elevated)",
  }),
  grip: (attached: boolean): CSSProperties => ({
    color: "var(--text-muted)",
    cursor: attached ? "grab" : "default",
    opacity: attached ? 1 : 0.35,
    display: "inline-flex",
  }),
  nameCol: { flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 10 } satisfies CSSProperties,
  name: { fontSize: 14, fontWeight: 600 } satisfies CSSProperties,
  dir: { fontSize: 12, color: "var(--text-muted)" } satisfies CSSProperties,
  moves: { display: "inline-flex", gap: 2 } satisfies CSSProperties,
  srOnly: {
    position: "absolute",
    width: 1,
    height: 1,
    overflow: "hidden",
    clip: "rect(0 0 0 0)",
    whiteSpace: "nowrap",
  } satisfies CSSProperties,
} as const;
