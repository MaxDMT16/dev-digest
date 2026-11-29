import type { CSSProperties } from "react";

export const s = {
  wrap: { display: "flex", flexDirection: "column", gap: 12 } satisfies CSSProperties,
  header: {
    position: "sticky",
    top: "var(--pr-detail-header-h, 0px)",
    zIndex: 4,
    display: "flex",
    alignItems: "center",
    gap: 8,
    width: "100%",
    padding: "8px 12px",
    background: "var(--bg-secondary)",
    border: "1px solid var(--border)",
    borderRadius: 8,
    color: "var(--text-primary)",
    fontSize: 13,
    textAlign: "left",
    cursor: "pointer",
  } satisfies CSSProperties,
  headerEmpty: { cursor: "default", opacity: 0.6 } satisfies CSSProperties,
  label: { fontWeight: 600 } satisfies CSSProperties,
  meta: { color: "var(--text-muted)", fontSize: 12 } satisfies CSSProperties,
  spacer: { flex: 1 } satisfies CSSProperties,
  chevron: (open: boolean): CSSProperties => ({
    transform: open ? "rotate(90deg)" : "none",
    transition: "transform .15s",
    flexShrink: 0,
  }),
  body: { marginTop: 8 } satisfies CSSProperties,
};
