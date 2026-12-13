import { defineConfig } from 'vitest/config';
import { benchmarks, performanceFiles, performanceGate, rounds } from './test/performance-gate.js';
import { performanceReporter } from './test/performance-reporter.js';

export default defineConfig({
  test: {
    fileParallelism: false,
    testNamePattern: new RegExp(benchmarks.map(b => b.pattern.source).join('|')),
    projects: rounds.map((name, groupOrder) => ({
      plugins: [performanceGate('five-rounds')],
      test: { name, include: performanceFiles, sequence: { groupOrder } },
    })),
    reporters: ['default', performanceReporter('five-rounds')],
  },
});
