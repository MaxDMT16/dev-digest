/* Install (open a PR) and zip download for the last wizard step. Errors stay in the mutations, so the
   wizard state (edits, options) is never lost. */
"use client";

import type { CiInstallInput } from "@devdigest/shared";
import { useDownloadCiZip, useInstallCi } from "@/lib/hooks/ci";

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function useInstallFlow(agentId: string, zipFilename: string) {
  const install = useInstallCi(agentId);
  const zip = useDownloadCiZip(agentId);
  const reset = () => {
    install.reset();
    zip.reset();
  };
  return {
    pending: install.isPending || zip.isPending,
    error: install.error ?? zip.error,
    pr: install.data ?? null,
    zipDone: zip.isSuccess,
    done: install.isSuccess || zip.isSuccess,
    openPr: (body: CiInstallInput) => {
      reset();
      install.mutate(body);
    },
    downloadZip: (body: CiInstallInput) => {
      reset();
      zip.mutate(body, { onSuccess: (blob) => saveBlob(blob, zipFilename) });
    },
  };
}

export type InstallFlow = ReturnType<typeof useInstallFlow>;
