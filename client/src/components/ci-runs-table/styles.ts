import type { CSSProperties } from "react";

/** Co-located styles for CiRunsTable. */
export const s = {
  wrap: {
    background: "var(--bg-elevated)",
    border: "1px solid var(--border)",
    borderRadius: 10,
    overflowX: "auto",
  } satisfies CSSProperties,
  table: { width: "100%", borderCollapse: "collapse", fontSize: 13 } satisfies CSSProperties,
  th: {
    textAlign: "left",
    fontSize: 11,
    fontWeight: 600,
    letterSpacing: "0.04em",
    textTransform: "uppercase",
    color: "var(--text-muted)",
    padding: "10px 12px",
    borderBottom: "1px solid var(--border)",
    whiteSpace: "nowrap",
  } satisfies CSSProperties,
  td: { padding: "10px 12px", borderTop: "1px solid var(--border)", verticalAlign: "top" } satisfies CSSProperties,
  repo: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    fontFamily: "var(--font-mono, monospace)",
    color: "var(--text-primary)",
  } satisfies CSSProperties,
  muted: { color: "var(--text-muted)", fontSize: 12 } satisfies CSSProperties,
  link: { color: "var(--accent)", textDecoration: "none" } satisfies CSSProperties,
  chip: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    fontSize: 12,
    padding: "2px 9px",
    borderRadius: 999,
    border: "1px solid var(--border)",
    whiteSpace: "nowrap",
  } satisfies CSSProperties,
  dot: { width: 6, height: 6, borderRadius: "50%", background: "currentColor" } satisfies CSSProperties,
  expander: {
    background: "none",
    border: "none",
    color: "var(--text-muted)",
    cursor: "pointer",
    padding: 2,
    display: "inline-flex",
  } satisfies CSSProperties,
  findings: { margin: 0, padding: "0 0 0 18px", display: "grid", gap: 4, fontSize: 12 } satisfies CSSProperties,
  noticeCell: {
    padding: "10px 12px",
    borderTop: "1px solid var(--border)",
    background: "var(--warn-soft, rgba(245,158,11,0.08))",
  } satisfies CSSProperties,
  noticeLine: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, fontSize: 13 } satisfies CSSProperties,
} as const;
