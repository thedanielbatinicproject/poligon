import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { conditions: ['@poligon/source'] },
  ssr: { resolve: { conditions: ['@poligon/source'] } },
  test: { environment: 'node' },
});
