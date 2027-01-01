import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const server = process.env.SONOVAVI_SERVER ?? 'http://127.0.0.1:8096';

/** Was zur App gehört, damit sie auch ohne Server startet. */
const assetList: Plugin = {
  name: 'sonovavi-assets',
  // Erst danach: Vite streicht leere Bausteine noch aus dem Bündel.
  enforce: 'post',
  generateBundle(_options, bundle) {
    const files = Object.keys(bundle)
      .filter((name) => !name.endsWith('.map') && name !== 'index.html')
      .map((name) => `/${name}`);
    this.emitFile({
      type: 'asset',
      fileName: 'assets.json',
      source: JSON.stringify(files),
    });
  },
};

export default defineConfig({
  root: here,
  plugins: [react(), assetList],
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
