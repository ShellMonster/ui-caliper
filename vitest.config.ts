import { resolve } from 'node:path';
import { configDefaults, defineConfig, type ViteUserConfig } from 'vitest/config';
import { performanceFiles } from './test/performance-gate.js';
import { performanceGate } from './test/performance-reporter.js';

// Vitest awaits each group. Keep native file/name filters and parallel discovery for the rest.
const gate = performanceGate('suite');

const BROWSER_LEAF_RE =
  /(?:^|\/)(?:src\/adapters\/web\/(?:[^/]+\/page\/|page-shared\/|extractor\/wire\/limits\.ts$)|scripts\/link-browser\.cjs$)/;

const BROWSER_PROGRAM_TRIGGERS = [
  '**/src/adapters/web/**/page/**/*.ts',
  '**/src/adapters/web/page-shared/**/*.ts',
  '**/src/adapters/web/extractor/wire/limits.ts',
  '**/scripts/link-browser.cjs',
];

type VitePlugin = NonNullable<ViteUserConfig['plugins']>[number];

function browserProgramWatchInvalidation(): VitePlugin {
  const programsDir = resolve(__dirname, 'src/adapters/web/programs').replace(/\\/g, '/') + '/';
  return {
    name: 'caliper-browser-program-watch-invalidation',
    configureServer(server) {
      server.watcher.on('change', (file: string) => {
        const normalized = file.replace(/\\/g, '/');
        if (!BROWSER_LEAF_RE.test(normalized)) return;
        for (const [id, mod] of server.moduleGraph.idToModuleMap) {
          if (id.replace(/\\/g, '/').startsWith(programsDir)) {
            server.moduleGraph.invalidateModule(mod);
          }
        }
      });
    },
  };
}

const watchPlugin = browserProgramWatchInvalidation();

export default defineConfig({
  plugins: [watchPlugin],
  test: {
    forceRerunTriggers: [...configDefaults.forceRerunTriggers, ...BROWSER_PROGRAM_TRIGGERS],
    projects: [
      ...performanceFiles.map((file, groupOrder) => ({
        plugins: [watchPlugin, gate],
        test: { name: file, include: [file], sequence: { groupOrder } },
      })),
      {
        plugins: [watchPlugin, gate],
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
