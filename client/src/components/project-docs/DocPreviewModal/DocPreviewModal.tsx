/* DocPreviewModal — DocPreview in a dialog. Closes on Escape and returns
   focus to the element that opened it. */
"use client";

import React from "react";
import { Modal } from "@devdigest/ui";
import { DocPreview } from "../DocPreview";

export function DocPreviewModal({ repoId, path, onClose }: { repoId: string; path: string; onClose: () => void }) {
  const opener = React.useRef<HTMLElement | null>(null);
  const closeRef = React.useRef(onClose);
  closeRef.current = onClose;

  React.useEffect(() => {
    opener.current = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      opener.current?.focus?.();
    };
  }, []);

  return (
    <Modal title={<span className="mono">{path}</span>} onClose={onClose}>
      <div style={{ padding: "18px 24px" }}>
        <DocPreview repoId={repoId} path={path} />
      </div>
    </Modal>
  );
}
