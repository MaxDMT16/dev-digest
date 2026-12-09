/** Focus request for the diff: open `path`, highlight `line` (new side) and scroll to it. */
export interface DiffFocus {
  path: string;
  line: number | null;
  /** Changes on every request, so the same target can be applied again. */
  seq: number;
  /** Shown in the file when `line` is not rendered (text comes from the caller: i18n). */
  missingLineNotice: string;
}
