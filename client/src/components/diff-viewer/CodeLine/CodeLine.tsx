/* CodeLine — one rendered diff line: gutter number, +/- sign, text, plus the
   hover "+" affordance, any anchored comment threads, and an inline composer. */
"use client";

import React from "react";
import { commentTargetFor, type CommentThread, type DiffCommentApi, cs } from "../comments";
import { type Line } from "../helpers";
import { SEVERITY_STRIPE } from "../constants";
import type { Severity } from "@devdigest/shared";
import { SeverityBadge } from "@devdigest/ui";
import { s, lineRowFor, lineSignFor } from "../styles";
import { CommentThreadView } from "../CommentThreadView";
import { InlineComposer } from "../InlineComposer";

export function CodeLine({
  ln,
  path,
  threads,
  commenting,
  stripe,
  annotationNodes,
  badge,
  focused,
  focusSeq,
}: {
  ln: Line;
  path: string;
  threads: CommentThread[];
  commenting?: DiffCommentApi;
  /** Highest severity covering this line (3px left border). */
  stripe?: Severity;
  /** Rendered finding cards shown under the line. */
  annotationNodes?: React.ReactNode[];
  /** Severity label shown on the anchor line. */
  badge?: Severity;
  /** Highlight this line and scroll it to the centre (focus navigation). */
  focused?: boolean;
  /** Changes on every new focus request, so the same line scrolls again. */
  focusSeq?: number;
}) {
  const rowRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (focused) rowRef.current?.scrollIntoView({ block: "center" });
  }, [focused, focusSeq]);
  const [hover, setHover] = React.useState(false);
  const [composing, setComposing] = React.useState(false);

  if (ln.kind === "hunk") {
    return (
      <div className="mono" style={s.hunk}>
        {ln.text}
      </div>
    );
  }

  const sign = ln.kind === "add" ? "+" : ln.kind === "del" ? "−" : "";
  const target = commenting?.canComment ? commentTargetFor(ln) : null;
  const showAdd = hover && !!target && !composing;

  return (
    <div
      ref={rowRef}
      data-new-line={ln.newNo}
      data-focused={focused ? "true" : undefined}
      style={cs.rowWrap}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <div
        style={{
          ...lineRowFor(ln.kind),
          ...(stripe ? { borderLeft: `3px solid ${SEVERITY_STRIPE[stripe]}` } : null),
          ...(focused ? { outline: "2px solid var(--accent)", outlineOffset: -2 } : null),
        }}
      >
        <span className="mono tnum" style={{ ...s.lineNo, position: "relative" }}>
          {showAdd && target && (
            <button
              type="button"
              title="Add a comment on this line"
              aria-label="Add a comment on this line"
              onClick={() => setComposing(true)}
              style={cs.addBtn}
            >
              +
            </button>
          )}
          {ln.newNo ?? ln.oldNo ?? ""}
        </span>
        <span className="mono" style={lineSignFor(ln.kind)}>
          {sign}
        </span>
        <span className="mono" style={s.lineText}>
          {ln.text || " "}
        </span>
        {badge && (
          <span style={{ padding: "0 8px", flexShrink: 0 }}>
            <SeverityBadge severity={badge} />
          </span>
        )}
      </div>

      {commenting &&
        commenting.showComments &&
        threads.map((th) => (
          <CommentThreadView key={th.rootId} thread={th} commenting={commenting} path={path} />
        ))}

      {annotationNodes?.map((node, i) => (
        <React.Fragment key={i}>{node}</React.Fragment>
      ))}

      {commenting && composing && target && (
        <InlineComposer
          commenting={commenting}
          path={path}
          line={target.line}
          side={target.side}
          onClose={() => setComposing(false)}
        />
      )}
    </div>
  );
}
