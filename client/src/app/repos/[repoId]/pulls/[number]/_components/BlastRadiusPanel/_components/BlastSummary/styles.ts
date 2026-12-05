import type { CSSProperties } from "react";

export const s = {
  row: { display: "flex", flexWrap: "wrap", gap: 18, fontSize: 13.5, color: "var(--text-secondary)" } satisfies CSSProperties,
  num: { fontWeight: 700, color: "var(--text-primary)", marginRight: 4 } satisfies CSSProperties,
} as const;
