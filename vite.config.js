import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    target: 'chrome80',
    outDir: 'dist',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 2500,
  },
});
