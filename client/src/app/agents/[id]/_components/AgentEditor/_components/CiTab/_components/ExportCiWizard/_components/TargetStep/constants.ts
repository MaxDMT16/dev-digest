import type { CiTarget } from "@devdigest/shared";

/** Target cards in display order. Only GitHub Actions can be exported today (AC-8). */
export const TARGETS: readonly { key: CiTarget; disabled: boolean; recommended: boolean }[] = [
  { key: "gha", disabled: false, recommended: true },
  { key: "circle", disabled: true, recommended: false },
  { key: "jenkins", disabled: true, recommended: false },
  { key: "cli", disabled: true, recommended: false },
];
