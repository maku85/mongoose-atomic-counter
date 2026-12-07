import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: './test/global-setup.mjs',
    testTimeout: 30_000,
    hookTimeout: 60_000,
    coverage: {
      provider: 'v8',
      include: ['index.js', 'lib/**/*.js'],
      reporter: ['text', 'html', 'lcov'],
      // The library is small: every new line should come with a test.
      thresholds: { lines: 100, branches: 100, functions: 100, statements: 100 },
    },
  },
});
