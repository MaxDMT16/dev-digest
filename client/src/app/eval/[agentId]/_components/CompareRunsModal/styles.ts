import type React from "react";

export const card: React.CSSProperties = {
  flex: "1 1 180px",
  minWidth: 0,
  padding: "14px 16px",
  background: "var(--bg-surface)",
  border: "1px solid var(--border)",
  borderRadius: 9,
};

export const cap: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  letterSpacing: "0.07em",
  textTransform: "uppercase",
  color: "var(--text-muted)",
};

export const body: React.CSSProperties = {
  padding: "18px 24px",
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr)",
  gap: 16,
  overflowWrap: "anywhere",
};

export const cardRow: React.CSSProperties = { display: "flex", flexWrap: "wrap", gap: 12 };

export const mismatch: React.CSSProperties = {
  padding: "10px 14px",
  borderRadius: 8,
  border: "1px solid var(--warn)",
  background: "rgba(245,158,11,0.08)",
  fontSize: 13,
};

export const metricRow: React.CSSProperties = { display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "4px 8px", marginTop: 8 };
export const fromValue: React.CSSProperties = { color: "var(--text-muted)" };
export const toValue: React.CSSProperties = { fontSize: 22, fontWeight: 700 };
export const note: React.CSSProperties = { fontSize: 13 };
export const noteText: React.CSSProperties = { fontSize: 13, color: "var(--text-secondary)" };
export const legend: React.CSSProperties = { display: "flex", gap: 14, fontSize: 12, color: "var(--text-secondary)", marginBottom: 8 };

export const diffBox: React.CSSProperties = {
  maxHeight: 260,
  overflow: "auto",
  padding: 14,
  background: "var(--bg-base, #0a0a0a)",
  border: "1px solid var(--border)",
  borderRadius: 9,
  fontFamily: "var(--font-mono, monospace)",
  fontSize: 13,
  lineHeight: 1.6,
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
};

const diffMark: React.CSSProperties = { display: "block", textDecoration: "none" };
export const diffAdd: React.CSSProperties = { ...diffMark, background: "rgba(34,197,94,0.15)" };
export const diffDel: React.CSSProperties = { ...diffMark, background: "rgba(239,68,68,0.15)" };

export const loadingBox: React.CSSProperties = { padding: "18px 24px", display: "grid", gap: 12 };
export const errorBox: React.CSSProperties = {
  padding: "18px 24px",
  fontSize: 13,
  color: "var(--crit)",
  display: "flex",
  alignItems: "center",
  gap: 12,
};
export const footerRow: React.CSSProperties = { display: "flex", alignItems: "center", gap: 10 };
export const driftList: React.CSSProperties = { margin: "6px 0 0", paddingLeft: 18, maxHeight: 140, overflowY: "auto", overflowWrap: "anywhere" };
