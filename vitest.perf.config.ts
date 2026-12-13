import { defineConfig } from 'vitest/config';
import { performanceFiles, performanceReporter } from './test/performance-reporter.js';

const rounds = 5;

export default defineConfig({
  test: {
    fileParallelism: false,
    testNamePattern: /scales cleanly for 2,000|keeps combined rail \+ spacing analysis|caps div virtual lists/,
    projects: Array.from({ length: rounds }, (_, i) => ({
      test: { name: `round-${i + 1}`, include: performanceFiles, sequence: { groupOrder: i } },
    })),
    reporters: ['default', performanceReporter(rounds)],
  },
});
