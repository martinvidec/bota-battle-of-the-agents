import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Packages start out with no tests; real suites arrive with issues #2+.
    passWithNoTests: true,
    include: ['packages/*/test/**/*.test.ts', 'test/**/*.test.ts'],
  },
});
