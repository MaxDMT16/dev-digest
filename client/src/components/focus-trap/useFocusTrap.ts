/* useFocusTrap — keeps Tab/Shift+Tab inside `ref`, calls `onEscape` on Escape, focuses the first
   focusable (or `initialFocusRef`) on mount and returns focus to the previously focused element on
   unmount. A module-level stack makes only the innermost trap react (nested dialogs). */
"use client";

import React from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const stack: symbol[] = [];

export interface FocusTrapOptions {
  onEscape?: () => void;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
}

export function useFocusTrap(ref: React.RefObject<HTMLElement | null>, opts: FocusTrapOptions = {}) {
  const escapeRef = React.useRef(opts.onEscape);
  escapeRef.current = opts.onEscape;
  const initialRef = opts.initialFocusRef;

  React.useEffect(() => {
    const id = Symbol("focus-trap");
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    stack.push(id);

    const focusables = () => Array.from(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    (initialRef?.current ?? focusables()[0] ?? ref.current)?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== id) return;
      if (e.key === "Escape") {
        if (escapeRef.current) {
          e.preventDefault();
          escapeRef.current();
        }
        return;
      }
      if (e.key !== "Tab") return;
      const items = focusables();
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      const inside = !!ref.current && ref.current.contains(active);
      if (e.shiftKey && (!inside || active === first)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || active === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    // Capture on window: runs before any element or window bubble listener, including ones the
    // wrapper later silences with stopPropagation.
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      const i = stack.indexOf(id);
      if (i >= 0) stack.splice(i, 1);
      if (trigger && trigger.isConnected) trigger.focus();
    };
  }, [ref, initialRef]);
}
