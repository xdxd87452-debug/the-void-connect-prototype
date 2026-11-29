import { defineConfig } from 'vite';

// Pure static SPA prototype. No backend, no environment secrets, no external APIs.
export default defineConfig({
  base: './',
  server: {
    port: 5173,
    open: false,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
