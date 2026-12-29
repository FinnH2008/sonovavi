import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const server = process.env.SONOVAVI_SERVER ?? 'http://127.0.0.1:8096';

export default defineConfig({
  root: here,
  plugins: [react()],
  resolve: {
    alias: {
      '@sonovavi/core/browser': path.resolve(here, '../core/src/browser.ts'),
    },
  },
  build: {
    outDir: path.resolve(here, 'dist'),
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 700,
  },
  server: {
    port: 5173,
    host: '0.0.0.0',
    proxy: { '/api': { target: server, changeOrigin: false } },
  },
});
