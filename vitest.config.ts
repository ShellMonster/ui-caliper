import { configDefaults, defineConfig } from 'vitest/config';
import { performanceFiles, performanceReporter } from './test/performance-reporter.js';

// Vitest awaits each group. Keep native file/name filters and parallel discovery for the rest.
export default defineConfig({
  test: {
    projects: [
      ...performanceFiles.map((file, groupOrder) => ({
        test: { name: file, include: [file], sequence: { groupOrder } },
      })),
      {
        test: {
          name: 'parallel',
          exclude: [...configDefaults.exclude, ...performanceFiles],
          sequence: { groupOrder: performanceFiles.length },
        },
      },
    ],
    reporters: ['default', performanceReporter()],
  },
});
