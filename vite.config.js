import { defineConfig } from 'vite';
export default defineConfig({
  build: { target: 'es2020', chunkSizeWarningLimit: 2000, assetsInlineLimit: 0 },
  server: { proxy: { '/ws': { target: 'ws://localhost:8080', ws: true } } },
});
