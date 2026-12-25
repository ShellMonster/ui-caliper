import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { benchmarks, rounds, scenarios as allScenarios } from './performance-gate.js';

const names = {
  'test/rails.test.ts': 'scales cleanly for 2,000 grid atoms',
  'test/spacing-and-mobile-rules.test.ts': 'keeps combined rail + spacing analysis under budget',
  'test/browser.integration.test.ts': 'caps div virtual lists',
  'test/astra-a1-form-perf.test.ts': 'keeps 5,000 atoms below 50ms for explicit and implicit association',
  'test/track2/node/compare-perf.test.ts': 'keeps 5,000 grid cards below 40ms in O(n log n)',
};

// Exercise real discovery and reporter replacement without running any timed workloads.
function runFixture(missing: keyof typeof names | undefined, ...args: string[]) {
  const cwd = mkdtempSync(join(tmpdir(), 'caliper-gate-'));
  try {
    symlinkSync(resolve('node_modules'), join(cwd, 'node_modules'), 'junction');
    mkdirSync(join(cwd, 'test'));
    for (const file of ['package.json', 'vitest.config.ts', 'vitest.perf.config.ts',
      'test/performance-gate.ts', 'test/performance-reporter.ts']) {
      copyFileSync(file, join(cwd, file));
    }
    for (const { file, scenarios } of benchmarks) {
      if (file === missing) continue;
      mkdirSync(dirname(join(cwd, file)), { recursive: true });
      writeFileSync(join(cwd, file), `
        import { it } from 'vitest';
        it(${JSON.stringify(names[file])}, ({ task }) => {
          task.meta.measurements = ${JSON.stringify(scenarios)}.map(scenario => ({
            project: task.file.projectName, scenario, passed: true, analysisTimeMs: 1, budgetMs: 50,
          }));
        });
      `);
    }
    return spawnSync(process.execPath, [resolve('node_modules/vitest/vitest.mjs'), 'run', ...args],
      { cwd, encoding: 'utf8', timeout: 30_000 });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

it.each(benchmarks)('requires all suite samples without $file', ({ file, scenarios }) => {
  for (const json of [false, true]) {
    const run = runFixture(file, ...(json ? ['--reporter=json'] : []));
    expect(run.status, run.stderr).toBe(1);
    if (json) expect(JSON.parse(run.stdout).numPassedTests).toBe(benchmarks.length - 1);
    const result = `[perf] passed ${allScenarios.length - scenarios.length}/${allScenarios.length} samples (failed)`;
    expect((json ? run.stderr : run.stdout).split('\n').filter(line => line.includes(result))).toHaveLength(1);
    for (const scenario of scenarios) {
      expect(run.stderr).toContain(`${file}: expected one ${scenario} sample, received 0`);
    }
  }
}, 65_000);

it.each([
  { filter: 'file', args: ['test/rails.test.ts'], count: 2 },
  { filter: 'name', args: ['-t', 'caps div'], count: 1 },
  { filter: 'project', args: ['--project', 'test/spacing-and-mobile-rules.test.ts'], count: 2 },
])('honors an explicit $filter filter', ({ args, count }) => {
  const run = runFixture(undefined, ...args);
  expect(run.status, run.stderr).toBe(0);
  expect(run.stdout).toContain(`[perf] passed ${count}/${count} samples`);
}, 35_000);

it('requires all five-round samples even when the first round is filtered out', () => {
  const run = runFixture(undefined, '--config', 'vitest.perf.config.ts', '--project', 'round-3', '--reporter=json');
  expect(run.status, run.stderr).toBe(1);
  expect(JSON.parse(run.stdout).numPassedTests).toBe(benchmarks.length);
  expect(run.stderr).toContain(`[perf] passed ${allScenarios.length}/${allScenarios.length * rounds.length} samples (failed)`);
}, 35_000);
