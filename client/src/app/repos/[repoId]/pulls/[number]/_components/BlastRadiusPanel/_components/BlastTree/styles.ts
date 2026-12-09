import type { CSSProperties } from "react";

export const s = {
  list: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 10 } satisfies CSSProperties,
  head: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    width: "100%",
    background: "none",
    border: 0,
    padding: 0,
    cursor: "pointer",
    color: "var(--text-primary)",
    fontSize: 13.5,
    textAlign: "left",
  } satisfies CSSProperties,
  chevron: { display: "inline-block", width: 12, color: "var(--text-muted)" } satisfies CSSProperties,
  name: { fontFamily: "var(--font-mono, monospace)", fontWeight: 600 } satisfies CSSProperties,
  count: { color: "var(--text-muted)", fontSize: 12.5 } satisfies CSSProperties,
  body: { marginLeft: 20, marginTop: 6, display: "flex", flexDirection: "column", gap: 6, minWidth: 0 } satisfies CSSProperties,
  callers: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 3, fontSize: 12.5, minWidth: 0 } satisfies CSSProperties,
  callerName: { fontFamily: "var(--font-mono, monospace)", color: "var(--text-secondary)", marginRight: 8 } satisfies CSSProperties,
  loc: { fontFamily: "var(--font-mono, monospace)", color: "var(--text-muted)", overflowWrap: "anywhere" } satisfies CSSProperties,
  more: { color: "var(--text-muted)", fontSize: 12.5 } satisfies CSSProperties,
  chips: { display: "flex", flexWrap: "wrap", gap: 6 } satisfies CSSProperties,
  chip: {
    display: "inline-block",
    padding: "2px 8px",
    borderRadius: 99,
    fontSize: 12,
    fontFamily: "var(--font-mono, monospace)",
  } satisfies CSSProperties,
} as const;
