import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Vision stubs bind ephemeral ports; keep files isolated so module-level
    // logger/sink state never leaks between suites.
    isolate: true,
  },
});
