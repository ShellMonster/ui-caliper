import { defineConfig } from 'vitest/config';
import { benchmarks, performanceFiles, rounds } from './test/performance-gate.js';
import { performanceGate } from './test/performance-reporter.js';

const gate = performanceGate('five-rounds');

export default defineConfig({
  test: {
    fileParallelism: false,
    testNamePattern: new RegExp(benchmarks.map(b => b.pattern.source).join('|')),
    projects: rounds.map((name, groupOrder) => ({
      plugins: [gate],
      test: { name, include: performanceFiles, sequence: { groupOrder } },
    })),
    reporters: ['default'],
  },
});
