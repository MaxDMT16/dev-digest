/* DiffLine — one line of the system prompt diff (added, removed or unchanged). */
import React from "react";
import type { DiffLine as DiffLineData } from "./lineDiff";
import { diffAdd, diffDel } from "./styles";

export function DiffLine({ line }: { line: DiffLineData }) {
  if (line.kind === "add") return <ins style={diffAdd}>{"+ "}{line.text}</ins>;
  if (line.kind === "del") return <del style={diffDel}>{"− "}{line.text}</del>;
  return <div>{"  "}{line.text}</div>;
}
