import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // Use @citewise/shared's TypeScript source, so tests don't need a prior build.
    alias: { '@citewise/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)) },
  },
  test: {
    environment: 'node',
    // Integration tests share one Postgres database, so run files sequentially.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    setupFiles: ['./test/setup-env.ts'],
  },
});
