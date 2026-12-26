import { defineConfig } from 'vitest/config';

// Tests of the whole site in a real browser. They take longer than the others, so they're separate.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['browser/**/*.browser.ts'],
    globalSetup: 'browser/clearFailures.ts',
    // Each file runs its own browser. Only a few run at once, to go easy on the computer.
    maxWorkers: 4,
    // Report each test as it finishes.
    reporters: ['verbose'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
