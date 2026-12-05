import type { CSSProperties } from "react";

export const s = {
  wrap: { display: "flex", flexDirection: "column", gap: 6, overflowX: "auto" } satisfies CSSProperties,
  svg: { display: "block", minWidth: 560 } satisfies CSSProperties,
  muted: { fontSize: 13.5, color: "var(--text-secondary)" } satisfies CSSProperties,
} as const;
