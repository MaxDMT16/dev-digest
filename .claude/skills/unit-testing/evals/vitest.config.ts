import { defineConfig } from 'vitest/config';
import path from 'node:path';

// Staging config for eval runs. eval.sh copies it to reviewer-core/.eval/.
export default defineConfig({
  root: path.resolve(__dirname, '..'),
  resolve: {
    alias: {
      '@devdigest/shared': path.resolve(__dirname, '../../server/src/vendor/shared'),
    },
  },
  test: { globals: true, environment: 'node', include: ['.eval/**/*.test.ts'] },
});
