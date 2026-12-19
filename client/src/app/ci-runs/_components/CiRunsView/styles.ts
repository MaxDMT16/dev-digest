import type { CSSProperties } from "react";

/** Co-located styles for CiRunsView. */
export const s = {
  page: { padding: "24px 32px 44px", maxWidth: 1200, margin: "0 auto" } satisfies CSSProperties,
  header: { display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16, marginBottom: 20 } satisfies CSSProperties,
  h1: { fontSize: 24, fontWeight: 700, letterSpacing: "-0.02em" } satisfies CSSProperties,
  subtitle: { fontSize: 14, color: "var(--text-secondary)", margin: "4px 0 0" } satisfies CSSProperties,
  actions: { display: "flex", alignItems: "center", gap: 12 } satisfies CSSProperties,
  auto: { fontSize: 12, color: "var(--text-muted)" } satisfies CSSProperties,
  banners: { display: "grid", gap: 8, marginBottom: 16 } satisfies CSSProperties,
  banner: {
    display: "flex",
    alignItems: "flex-start",
    gap: 8,
    padding: "10px 14px",
    borderRadius: 8,
    border: "1px solid var(--border)",
    background: "var(--warn-soft, rgba(245,158,11,0.08))",
    fontSize: 13,
  } satisfies CSSProperties,
  bannerMuted: { color: "var(--text-muted)", fontSize: 12 } satisfies CSSProperties,
  error: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    padding: "14px 16px",
    borderRadius: 8,
    border: "1px solid var(--crit)",
    color: "var(--crit)",
  } satisfies CSSProperties,
  loading: { display: "grid", gap: 12 } satisfies CSSProperties,
} as const;
