import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const pkg = (name: string) =>
  path.resolve(rootDir, `packages/${name}/src/index.ts`);

export default defineConfig({
  resolve: {
    alias: {
      // Vor dem Paket selbst, sonst greift dessen Kurzname.
      '@sonovavi/core/browser': path.resolve(
        rootDir,
        'packages/core/src/browser.ts',
      ),
      '@sonovavi/core': pkg('core'),
      '@sonovavi/db': pkg('db'),
      '@sonovavi/media': pkg('media'),
      '@sonovavi/metadata': pkg('metadata'),
      '@sonovavi/jellyfin': pkg('jellyfin'),
      '@sonovavi/server': pkg('server'),
    },
  },
  test: {
    include: ['packages/*/src/__tests__/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
