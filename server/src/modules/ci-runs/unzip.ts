import { strFromU8, unzipSync } from 'fflate';
import { CI_MAX_ARTIFACT_BYTES, CI_RESULT_FILE, type CiRejectReason } from '@devdigest/shared';

export type UnzipResult =
  | { ok: true; rawJson: string; sizeBytes: number }
  | { ok: false; reason: CiRejectReason };

/**
 * Reads `devdigest-result.json` from an untrusted artifact zip. The `filter` runs
 * on the entry header BEFORE anything is inflated, so a zip bomb is never
 * expanded: only the result file within the size cap is selected.
 */
export function readResultFile(zip: Uint8Array): UnzipResult {
  let oversized = false;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(zip, {
      filter: (f) => {
        if (f.name !== CI_RESULT_FILE) return false;
        if (f.originalSize > CI_MAX_ARTIFACT_BYTES) {
          oversized = true;
          return false;
        }
        return true;
      },
    });
  } catch {
    return { ok: false, reason: 'schema' };
  }
  if (oversized) return { ok: false, reason: 'too_large' };
  const bytes = files[CI_RESULT_FILE];
  if (!bytes) return { ok: false, reason: 'schema' };
  return { ok: true, rawJson: strFromU8(bytes), sizeBytes: bytes.byteLength };
}
