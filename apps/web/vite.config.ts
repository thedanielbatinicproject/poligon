import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const backend = process.env.POLIGON_DEV_BACKEND ?? 'http://127.0.0.1:5000';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, 'src') },
    conditions: ['@poligon/source'],
  },
  server: {
    port: 5173,
    // In development the frontend and backend still share one origin through this proxy.
    proxy: {
      '/api': backend,
      '/socket.io': { target: backend, ws: true },
      '/yjs': { target: backend, ws: true },
    },
  },
  build: { outDir: 'dist', sourcemap: true },
});
