import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Mirrors the `@/*` path alias in tsconfig.json. Route handlers import the
  // server through it, so tests of those handlers need the same mapping.
  resolve: {
    alias: {
      '@/': fileURLToPath(new URL('./src/', import.meta.url)),
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    // The server modules are Node-only (they build the engine); the browser
    // modules are tested where they are used, in the browser.
    environment: 'node',
  },
});
