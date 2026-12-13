import { createRequire } from 'node:module';
import { cpus, platform, arch } from 'node:os';
import type { Reporter } from 'vitest/reporters';

export const performanceFiles = [
  'test/rails.test.ts',
  'test/spacing-and-mobile-rules.test.ts',
  'test/browser.integration.test.ts',
];

const scenarios = ['rails.grid', 'rails.dense', 'combined.grid', 'combined.dense', 'browser.virtual'] as const;
export interface Sample {
  scenario: typeof scenarios[number];
  analysisTimeMs: number;
  budgetMs: number;
  passed: boolean;
}

export function performanceReporter(rounds?: number): Reporter {
  return {
    onTestRunEnd(modules) {
      const samples = modules.flatMap(m => [...m.children.allTests()].flatMap(test => {
        const { measurements = [] } = test.meta() as { measurements?: Sample[] };
        return measurements.map(sample => ({
          ...sample, project: m.project.name,
          passed: sample.passed && (sample.scenario !== 'browser.virtual' || test.result().state === 'passed'),
        }));
      }));
      if (!rounds && !samples.length) return;
      const require = createRequire(import.meta.url);
      console.log('[perf]', JSON.stringify({
        node: process.version, vitest: require('vitest/package.json').version,
        playwright: require('playwright/package.json').version, ci: Boolean(process.env.CI),
        platform: platform(), arch: arch(), cpus: cpus().length,
      }));
      for (const sample of samples) console.log('[perf]', JSON.stringify(sample));
      console.log(`[perf] passed ${samples.filter(s => s.passed).length}/${rounds ? rounds * scenarios.length : samples.length} samples`);
      if (!rounds) return;

      for (const scenario of scenarios) {
        const series = samples.filter(s => s.scenario === scenario);
        const times = series.map(s => s.analysisTimeMs).sort((a, b) => a - b);
        if (series.length !== rounds || new Set(series.map(s => s.project)).size !== rounds) {
          console.error(`[perf] Expected exactly one ${scenario} sample per round, received ${series.length}`);
          process.exitCode = 1;
          continue;
        }
        console.log(`[perf] ${scenario} passed ${series.filter(s => s.passed).length}/${rounds}, ` +
          `analysisTimeMs median=${times[Math.floor(rounds / 2)]} range=[${times[0]}, ${times.at(-1)}]`);
      }
    },
  };
}
