import type { CSSProperties } from "react";

/** Co-located styles for ProjectContextView. */
export const s = {
  root: {
    display: "grid",
    gridTemplateColumns: "300px minmax(0, 1fr)",
    border: "1px solid var(--border)",
    borderRadius: 8,
    minHeight: 480,
    overflow: "hidden",
  } satisfies CSSProperties,
  left: { display: "flex", flexDirection: "column", borderRight: "1px solid var(--border)", minWidth: 0 } satisfies CSSProperties,
  leftHead: { padding: "14px 14px 10px", display: "flex", flexDirection: "column", gap: 10 } satisfies CSSProperties,
  title: { fontSize: 11, fontWeight: 600, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--text-muted)", margin: 0 } satisfies CSSProperties,
  folders: { fontSize: 12, color: "var(--text-secondary)", margin: "2px 0 0" } satisfies CSSProperties,
  toolbar: { display: "flex", gap: 8, alignItems: "center" } satisfies CSSProperties,
  note: { fontSize: 12, color: "var(--text-secondary)", padding: "6px 14px", margin: 0 } satisfies CSSProperties,
  footer: { borderTop: "1px solid var(--border)", padding: "10px 14px", fontSize: 12, color: "var(--text-muted)", display: "flex", flexDirection: "column", gap: 2 } satisfies CSSProperties,
  right: { display: "flex", flexDirection: "column", minWidth: 0 } satisfies CSSProperties,
  rightHead: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "14px 20px", borderBottom: "1px solid var(--border)" } satisfies CSSProperties,
  docName: { fontSize: 14, fontWeight: 600, margin: 0 } satisfies CSSProperties,
  docPath: { fontSize: 12, color: "var(--text-muted)", margin: "2px 0 0" } satisfies CSSProperties,
  usedBy: { fontSize: 13, color: "var(--text-secondary)", whiteSpace: "nowrap" } satisfies CSSProperties,
  body: { padding: 20, overflowY: "auto" } satisfies CSSProperties,
  centered: { padding: 24, color: "var(--text-secondary)", fontSize: 13 } satisfies CSSProperties,
} as const;
