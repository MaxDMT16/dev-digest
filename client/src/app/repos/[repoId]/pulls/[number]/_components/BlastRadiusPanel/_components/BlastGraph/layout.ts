import type { DownstreamImpact } from "@devdigest/shared";
import { CHAR_WIDTH, COL_X, NODE_HEIGHT, NODE_PAD_X, NODE_WIDTH, PAD_Y, ROW_HEIGHT } from "./constants";
import { hiddenCallers, symbolLabel } from "../../helpers";

export interface GraphNode {
  id: string;
  label: string;
  title: string;
  x: number;
  y: number;
}
export interface TargetNode extends GraphNode {
  kind: "endpoint" | "cron";
}
export interface GraphEdge {
  id: string;
  from: GraphNode;
  to: GraphNode;
  kind: "caller" | "endpoint" | "cron";
}
export interface GraphLayout {
  symbols: GraphNode[];
  callers: GraphNode[];
  targets: TargetNode[];
  edges: GraphEdge[];
  height: number;
  hidden: number;
}

const rowY = (i: number) => PAD_Y + i * ROW_HEIGHT;

export function truncate(label: string, width = NODE_WIDTH): string {
  const max = Math.max(1, Math.floor((width - NODE_PAD_X * 2) / CHAR_WIDTH));
  return label.length > max ? `${label.slice(0, max - 1)}…` : label;
}

/** Deterministic three-column layout: symbols → unique callers → endpoints/crons. */
export function layoutGraph(downstream: DownstreamImpact[]): GraphLayout {
  const symbols: GraphNode[] = [];
  const callers: GraphNode[] = [];
  const targets: TargetNode[] = [];
  const edges: GraphEdge[] = [];
  const targetById = new Map<string, TargetNode>();
  let callerRow = 0;
  let hidden = 0;

  for (const d of downstream) {
    const names = new Map<string, string>();
    for (const c of d.callers) if (!names.has(c.name)) names.set(c.name, `${c.file}:${c.line}`);
    const start = callerRow;
    const own: GraphNode[] = [];
    for (const [name, loc] of names) {
      const n: GraphNode = {
        id: `c:${d.symbol}:${name}`,
        label: truncate(name),
        title: loc,
        x: COL_X.caller,
        y: rowY(callerRow++),
      };
      own.push(n);
      callers.push(n);
    }
    if (own.length === 0) callerRow++;
    const end = callerRow;
    hidden += hiddenCallers(d);
    const symbol: GraphNode = {
      id: `s:${d.file ?? ""}:${d.symbol}`,
      label: truncate(symbolLabel(d.symbol, d.kind)),
      title: d.symbol,
      x: COL_X.symbol,
      y: (rowY(start) + rowY(end - 1)) / 2,
    };
    symbols.push(symbol);
    own.forEach((n) => edges.push({ id: `${symbol.id}>${n.id}`, from: symbol, to: n, kind: "caller" }));

    const addTargets = (labels: string[], kind: "endpoint" | "cron") => {
      for (const label of labels) {
        const id = `${kind}:${label}`;
        let t = targetById.get(id);
        if (!t) {
          t = { id, kind, label: truncate(label), title: label, x: COL_X.target, y: rowY(targets.length) };
          targetById.set(id, t);
          targets.push(t);
        }
        // From the symbol's callers when it has any, otherwise from the symbol itself.
        const sources = own.length > 0 ? own : [symbol];
        for (const from of sources) edges.push({ id: `${from.id}>${id}`, from, to: t, kind });
      }
    };
    addTargets(d.endpoints_affected, "endpoint");
    addTargets(d.crons_affected, "cron");
  }

  const rows = Math.max(callerRow, targets.length, 1);
  return { symbols, callers, targets, edges, height: PAD_Y * 2 + (rows - 1) * ROW_HEIGHT + NODE_HEIGHT, hidden };
}
