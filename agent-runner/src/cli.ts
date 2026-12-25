/**
 * ncc entry point: runs `main()` unconditionally (no `import.meta.url` guard),
 * so the bundle executes the same way as ESM or CJS output. Tests import
 * `main` from `index.ts` instead.
 */
import { main } from './index.js';

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    console.error(`[agent-runner] FAILED: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  },
);
