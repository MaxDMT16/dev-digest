"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { ReviewFocusItem } from "@devdigest/shared";
import { s } from "../../styles";

interface ReviewFocusListProps {
  items: readonly ReviewFocusItem[];
  /** Returns false (without navigating) when the file is not in the PR's diff. */
  onOpenFile: (path: string, line: number | null) => boolean;
}

export function ReviewFocusList({ items, onOpenFile }: ReviewFocusListProps) {
  const t = useTranslations("brief");
  const [missing, setMissing] = React.useState<number | null>(null);

  return (
    <div style={s.col}>
      <h3 style={s.heading}>
        {t("focus.title")}
        {items.length > 0 && <span style={s.count}>{t("focus.count", { count: items.length })}</span>}
      </h3>
      {items.length === 0 ? (
        <p style={s.muted}>{t("focus.empty")}</p>
      ) : (
        <ul style={s.list}>
          {items.map((item, i) => {
            const label = `${item.file}:${item.line}`;
            return (
              <li key={`${label}-${i}`} style={s.item}>
                <button
                  type="button"
                  style={s.linkBtn}
                  title={label}
                  onClick={() => setMissing(onOpenFile(item.file, item.line) ? null : i)}
                >
                  <span style={s.path}>{label}</span>
                  <span style={s.reason}>{item.reason}</span>
                </button>
                {missing === i && (
                  <span role="status" style={s.notice}>
                    {t("focus.notInDiff")}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
