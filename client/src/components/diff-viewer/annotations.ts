/** Finding annotations for the generic DiffViewer (no imports from `src/app`). */
import type { ReactNode } from "react";
import type { Severity } from "@devdigest/shared";
import { SEVERITY_RANK } from "./constants";
import type { Line } from "./helpers";

export interface DiffAnnotation {
  id: string;
  severity: Severity;
  startLine: number;
  endLine: number;
}

export interface DiffAnnotationApi {
  byPath: ReadonlyMap<string, DiffAnnotation[]>;
  flaggedPaths: ReadonlySet<string>;
  /** Everything finding-related renders only when true. */
  show: boolean;
  render(id: string): ReactNode;
  outsideDiffLabel(count: number): string;
  flaggedLabel: string;
}

export interface PlacedAnnotations {
  anchors: Map<number, DiffAnnotation[]>;
  stripes: Map<number, Severity>;
  outside: DiffAnnotation[];
}

/**
 * Place annotations on rendered lines. An annotation covers add/ctx lines whose
 * newNo is in [startLine, endLine]; it is anchored under the LAST covered line,
 * every covered line gets a stripe of the highest severity, and annotations
 * covering nothing (or on an empty patch) go to `outside`.
 */
export function placeAnnotations(lines: readonly Line[], anns: readonly DiffAnnotation[]): PlacedAnnotations {
  const anchors = new Map<number, DiffAnnotation[]>();
  const stripes = new Map<number, Severity>();
  const outside: DiffAnnotation[] = [];

  for (const a of anns) {
    let last = -1;
    lines.forEach((ln, i) => {
      if ((ln.kind !== "add" && ln.kind !== "ctx") || ln.newNo === undefined) return;
      if (ln.newNo < a.startLine || ln.newNo > a.endLine) return;
      last = i;
      const cur = stripes.get(i);
      if (!cur || SEVERITY_RANK[a.severity] > SEVERITY_RANK[cur]) stripes.set(i, a.severity);
    });
    if (last < 0) {
      outside.push(a);
    } else {
      const list = anchors.get(last);
      if (list) list.push(a);
      else anchors.set(last, [a]);
    }
  }
  return { anchors, stripes, outside };
}
