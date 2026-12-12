import type { CSSProperties } from "react";

/** Co-located styles for the agent EvalsTab. */
export const s = {
  wrap: { maxWidth: 1000 } satisfies CSSProperties,
  metricsHead: { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 } satisfies CSSProperties,
  sectionLabel: {
    fontSize: 12,
    fontWeight: 600,
    letterSpacing: "0.06em",
    textTransform: "uppercase",
    color: "var(--text-muted)",
  } satisfies CSSProperties,
  link: { fontSize: 12.5, color: "var(--text-secondary)" } satisfies CSSProperties,
  casesHead: { display: "flex", alignItems: "center", gap: 12, margin: "28px 0 14px" } satisfies CSSProperties,
  h2: { fontSize: 18, fontWeight: 700 } satisfies CSSProperties,
  actions: { marginLeft: "auto", display: "flex", gap: 8 } satisfies CSSProperties,
  list: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 10 } satisfies CSSProperties,
} as const;
