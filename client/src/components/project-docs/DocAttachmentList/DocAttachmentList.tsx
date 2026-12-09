/* DocAttachmentList — rows for attaching project documents to an agent or a
   skill. With `reorderable`, attached rows can be dragged and moved with the
   ↑/↓ buttons (the keyboard path); order is the order in the prompt. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Button, Checkbox, Icon, IconBtn } from "@devdigest/ui";
import type { AttachmentRow } from "../../../lib/project-context";
import { DocTypeBadge } from "../DocTypeBadge";
import { s } from "./styles";

export interface DocAttachmentListProps {
  rows: AttachmentRow[];
  onToggle: (path: string) => void;
  onPreview: (path: string) => void;
  reorderable?: boolean;
  onMove?: (path: string, delta: -1 | 1) => void;
  onMoveTo?: (from: string, to: string) => void;
}

export function DocAttachmentList({ rows, onToggle, onPreview, reorderable, onMove, onMoveTo }: DocAttachmentListProps) {
  const t = useTranslations("context");
  const dragPath = React.useRef<string | null>(null);
  const [overPath, setOverPath] = React.useState<string | null>(null);
  const attached = rows.filter((r) => r.attached);

  return (
    <div style={s.list} role="list">
      {rows.map((r) => {
        const idx = attached.findIndex((x) => x.path === r.path);
        const canReorder = !!reorderable && r.attached;
        return (
          <div
            key={r.path}
            role="listitem"
            draggable={canReorder}
            onDragStart={(e) => {
              dragPath.current = r.path;
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", r.path);
            }}
            onDragOver={(e) => {
              if (dragPath.current && canReorder) {
                e.preventDefault();
                setOverPath(r.path);
              }
            }}
            onDragLeave={() => setOverPath(null)}
            onDrop={(e) => {
              e.preventDefault();
              if (dragPath.current && canReorder) onMoveTo?.(dragPath.current, r.path);
              dragPath.current = null;
              setOverPath(null);
            }}
            onDragEnd={() => {
              dragPath.current = null;
              setOverPath(null);
            }}
            style={s.row(r.attached, overPath === r.path)}
          >
            {reorderable && (
              <span style={s.grip(r.attached)} title={t("list.dragHandle")} aria-hidden>
                <Icon.Menu size={14} />
              </span>
            )}
            <Checkbox
              checked={r.attached}
              onChange={() => onToggle(r.path)}
              label={<span style={s.srOnly}>{t("list.toggleDoc", { path: r.path })}</span>}
            />
            <div style={s.nameCol}>
              <span className="mono" style={s.name}>{r.name}</span>
              {r.dir && <span className="mono" style={s.dir}>{r.dir}/</span>}
              {r.missing && (
                <Badge color="var(--crit)" bg="var(--crit-bg, rgba(239,68,68,0.12))">
                  {t("list.missing")}
                </Badge>
              )}
            </div>
            {r.type && <DocTypeBadge type={r.type} />}
            {canReorder && (
              <span style={s.moves}>
                <IconBtn
                  icon="ArrowUp"
                  label={`${t("list.moveUp")}: ${r.path}`}
                  size={24}
                  onClick={() => idx > 0 && onMove?.(r.path, -1)}
                />
                <IconBtn
                  icon="ArrowDown"
                  label={`${t("list.moveDown")}: ${r.path}`}
                  size={24}
                  onClick={() => idx < attached.length - 1 && onMove?.(r.path, 1)}
                />
              </span>
            )}
            {!r.missing && (
              <Button
                kind="secondary"
                size="sm"
                icon="Eye"
                aria-label={t("list.previewDoc", { path: r.path })}
                onClick={() => onPreview(r.path)}
              >
                {t("list.preview")}
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}
