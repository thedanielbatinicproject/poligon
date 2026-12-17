import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { conditions: ['@poligon/source'] },
  ssr: { resolve: { conditions: ['@poligon/source'] } },
  test: {
    environment: 'node',
    globalSetup: ['./test/global-setup.ts'],
    // All test files share one database.
    fileParallelism: false,
    testTimeout: 15_000,
  },
});
