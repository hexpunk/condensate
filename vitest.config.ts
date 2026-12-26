import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts, so that the tests don't need any gold data.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'] },
});
