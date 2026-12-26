import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts, so that the tests don't need a search index.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'] },
});
