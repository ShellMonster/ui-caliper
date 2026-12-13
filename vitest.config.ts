import { configDefaults, defineConfig } from 'vitest/config';
import { performanceFiles } from './test/performance-gate.js';
import { performanceGate } from './test/performance-reporter.js';

// Vitest awaits each group. Keep native file/name filters and parallel discovery for the rest.
const gate = performanceGate('suite');

export default defineConfig({
  test: {
    projects: [
      ...performanceFiles.map((file, groupOrder) => ({
        plugins: [gate],
        test: { name: file, include: [file], sequence: { groupOrder } },
      })),
      {
        plugins: [gate],
        test: {
          name: 'parallel',
          exclude: [...configDefaults.exclude, ...performanceFiles],
          sequence: { groupOrder: performanceFiles.length },
        },
      },
    ],
    reporters: ['default'],
  },
});
