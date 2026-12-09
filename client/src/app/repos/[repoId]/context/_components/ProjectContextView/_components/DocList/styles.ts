import type { CSSProperties } from "react";

/** Co-located styles for DocList. */
export const s = {
  list: { listStyle: "none", margin: 0, padding: "0 8px", flex: 1, overflowY: "auto" } satisfies CSSProperties,
  row: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    width: "100%",
    padding: "8px 10px",
    border: "none",
    borderRadius: 6,
    background: "transparent",
    color: "var(--text-primary)",
    textAlign: "left",
    cursor: "pointer",
  } satisfies CSSProperties,
  rowSelected: { background: "var(--bg-elevated)" } satisfies CSSProperties,
  rowText: { display: "flex", flexDirection: "column", minWidth: 0, flex: 1 } satisfies CSSProperties,
  rowName: { fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } satisfies CSSProperties,
  rowDir: { fontSize: 11, color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } satisfies CSSProperties,
  centered: { padding: 24, color: "var(--text-secondary)", fontSize: 13 } satisfies CSSProperties,
} as const;
