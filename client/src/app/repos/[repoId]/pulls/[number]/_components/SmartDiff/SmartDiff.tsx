"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { PrFile, SmartDiffGroup, SmartDiffRole } from "@devdigest/shared";
import { DiffViewer, type DiffAnnotationApi, type DiffCommentApi, type DiffFocus } from "@/components/diff-viewer";
import { DEFAULT_COLLAPSED_ROLES, ROLE_COLOR, ROLE_LABEL_KEY } from "./constants";
import { flaggedFileCount, joinGroups } from "./helpers";
import { s } from "./styles";

interface SmartDiffProps {
  groups: readonly SmartDiffGroup[];
  files: PrFile[];
  /** True once a review exists; otherwise headers show "Review not run yet". */
  reviewed: boolean;
  flagged: ReadonlySet<string>;
  commenting?: DiffCommentApi;
  annotations?: DiffAnnotationApi;
  focus?: DiffFocus | null;
}

export function SmartDiff({ groups, files, reviewed, flagged, commenting, annotations, focus }: SmartDiffProps) {
  const t = useTranslations("prReview");
  const joined = React.useMemo(() => joinGroups(groups, files), [groups, files]);
  const [collapsed, setCollapsed] = React.useState<Record<string, boolean>>(() =>
    Object.fromEntries(DEFAULT_COLLAPSED_ROLES.map((r) => [r, true])),
  );
  const focusRole = focus ? joined.find((g) => g.files.some((f) => f.path === focus.path))?.role : undefined;
  // A focus request expands the collapsed group holding the file (on mount and on every new seq).
  React.useEffect(() => {
    if (focusRole) setCollapsed((c) => ({ ...c, [focusRole]: false }));
  }, [focusRole, focus?.seq]);
  const toggle = (role: SmartDiffRole) => setCollapsed((c) => ({ ...c, [role]: !c[role] }));

  return (
    <div style={s.wrap}>
      {joined.map((g) => {
        const empty = g.files.length === 0;
        const open = !empty && !collapsed[g.role];
        return (
          <section key={g.role}>
            <button
              type="button"
              aria-expanded={open}
              disabled={empty}
              onClick={() => toggle(g.role)}
              style={{ ...s.header, ...s.headerAccent(ROLE_COLOR[g.role]), ...(empty ? s.headerEmpty : null) }}
            >
              <Icon.ChevronRight size={13} style={s.chevron(open)} />
              <span aria-hidden style={s.marker(ROLE_COLOR[g.role])} />
              <span style={s.label}>{t(`smartDiff.${ROLE_LABEL_KEY[g.role]}`)}</span>
              <span style={s.meta}>{t("smartDiff.filesCount", { count: g.files.length })}</span>
              <span style={s.spacer} />
              <span style={s.meta}>
                {reviewed
                  ? t("smartDiff.filesWithFindings", { count: flaggedFileCount(g.files, flagged) })
                  : t("smartDiff.reviewNotRun")}
              </span>
            </button>
            {open && (
              <div style={s.body}>
                <DiffViewer files={g.files} commenting={commenting} annotations={annotations} focus={focus} />
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
