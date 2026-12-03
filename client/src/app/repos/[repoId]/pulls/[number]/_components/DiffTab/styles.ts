import type { CSSProperties } from "react";

export const s = {
  toolbar: { display: "flex", alignItems: "center", gap: 12 } satisfies CSSProperties,
  switchLabel: {
    display: "inline-flex",
    alignItems: "center",
    gap: 8,
    fontSize: 12,
    color: "var(--text-muted)",
    cursor: "pointer",
  } satisfies CSSProperties,
  notice: { fontSize: 12, color: "var(--text-muted)", margin: "8px 0" } satisfies CSSProperties,
  skeleton: { display: "flex", flexDirection: "column", gap: 8 } satisfies CSSProperties,
};
