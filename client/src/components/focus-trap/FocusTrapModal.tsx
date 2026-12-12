/* FocusTrapModal — the vendored Modal plus a focus trap. The wrapper stops keydown and click
   propagation (React synthetic events also bubble through portals), so a dialog opened from a
   clickable row or under global shortcuts does not trigger them. */
"use client";

import React from "react";
import { Modal } from "@devdigest/ui";
import { useFocusTrap } from "./useFocusTrap";

type ModalProps = React.ComponentProps<typeof Modal>;

export interface FocusTrapModalProps extends ModalProps {
  /** Escape handler; defaults to `onClose`. Pass `null` to ignore Escape (e.g. while saving). */
  onEscape?: (() => void) | null;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
}

const stop = (e: React.SyntheticEvent) => e.stopPropagation();

export function FocusTrapModal({ onEscape, initialFocusRef, ...modal }: FocusTrapModalProps) {
  const ref = React.useRef<HTMLDivElement>(null);
  useFocusTrap(ref, {
    onEscape: onEscape === null ? undefined : (onEscape ?? modal.onClose),
    initialFocusRef,
  });
  return (
    <div ref={ref} tabIndex={-1} onKeyDown={stop} onClick={stop} style={{ outline: "none" }}>
      <Modal {...modal} />
    </div>
  );
}
