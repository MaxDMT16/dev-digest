import type { CSSProperties } from "react";

export const s = {
  section: { marginTop: 44 } satisfies CSSProperties,
  title: { fontSize: 15, fontWeight: 600, marginBottom: 12 } satisfies CSSProperties,
  list: { display: "grid", gap: 8, listStyle: "none", margin: 0, padding: 0 } satisfies CSSProperties,
  row: {
    display: "flex",
    alignItems: "center",
    gap: 14,
    padding: "12px 14px",
    background: "var(--bg-elevated)",
    border: "1px solid var(--border)",
    borderRadius: 10,
    color: "inherit",
    textDecoration: "none",
  } satisfies CSSProperties,
  main: { flex: 1, minWidth: 0 } satisfies CSSProperties,
  pr: { fontSize: 14, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } satisfies CSSProperties,
  agents: { fontSize: 12.5, color: "var(--text-secondary)", marginTop: 2 } satisfies CSSProperties,
  cell: { fontSize: 12.5, color: "var(--text-muted)", whiteSpace: "nowrap", textAlign: "right" } satisfies CSSProperties,
  status: { fontSize: 12.5, fontWeight: 500, minWidth: 64 } satisfies CSSProperties,
  muted: { fontSize: 13, color: "var(--text-muted)" } satisfies CSSProperties,
  link: { fontSize: 13, color: "var(--accent)", background: "none", border: "none", padding: 0, marginLeft: 10, cursor: "pointer" } satisfies CSSProperties,
} as const;
