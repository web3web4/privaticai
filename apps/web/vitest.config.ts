import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // The server modules are Node-only (they build the engine); the browser
    // modules are tested where they are used, in the browser.
    environment: 'node',
  },
});
