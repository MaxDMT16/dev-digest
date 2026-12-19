/* CiAutoSync — renders nothing; keeps CI runs fresh by asking the server to check GitHub every 60 s
   while the browser tab is visible (SPEC-04 AC-115). Mounted by AppShell (inside QueryClientProvider). */
"use client";

import { useCiAutoSync } from "@/lib/hooks/ci";

export function CiAutoSync(): null {
  useCiAutoSync();
  return null;
}

export default CiAutoSync;
