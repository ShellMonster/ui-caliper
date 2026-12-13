import { createRequire } from 'node:module';
import { cpus, platform, arch } from 'node:os';
import type { Plugin } from 'vitest/config';
import type { Vitest } from 'vitest/node';
import { rounds, scenarios, summarize, type PerformanceMode } from './performance-gate.js';

// Share one plugin across all projects, including the parallel group. Vitest resolves
// CLI reporters before configureVitest, so replacing the display cannot bypass the gate.
export function performanceGate(mode: PerformanceMode): Plugin {
  const registered = new WeakSet<Vitest>();
  return {
    name: 'performance-gate',
    configureVitest({ vitest }) {
      if (registered.has(vitest)) return;
      registered.add(vitest);
      const reporters = vitest.config.reporters;
      const display = reporters.some(r => Array.isArray(r) && r[0] === 'default');
      reporters.push({
        onTestRunEnd(modules) {
          const summary = summarize(modules, mode, vitest);
          const { samples, slots, errors } = summary;
          if (!slots.length && !samples.length) return;
          const passed = slots.filter(slot => slot.sample?.passed).length;
          const result = `[perf] passed ${passed}/${slots.length} samples${errors.length ? ' (failed)' : ''}`;
          if (display) printMeasurements(summary, mode, result);
          if (!errors.length) return;
          process.exitCode = 1;
          if (!display) console.error(result);
          for (const error of errors) console.error('[perf]', error);
        },
      });
    },
  };
}

function printMeasurements({ samples, slots }: ReturnType<typeof summarize>, mode: PerformanceMode, result: string) {
  const require = createRequire(import.meta.url);
  console.log('[perf]', JSON.stringify({
    node: process.version, vitest: require('vitest/package.json').version,
    playwright: require('playwright/package.json').version, ci: Boolean(process.env.CI),
    platform: platform(), arch: arch(), cpus: cpus().length,
  }));
  for (const sample of samples) console.log('[perf]', JSON.stringify(sample));
  console.log(result);
  if (mode === 'suite') return;

  for (const scenario of scenarios) {
    const series = slots.filter(s => s.scenario === scenario).flatMap(s => s.sample ?? []);
    if (series.length !== rounds.length) continue;
    const times = series.map(s => s.analysisTimeMs).sort((a, b) => a - b);
    console.log(`[perf] ${scenario} passed ${series.filter(s => s.passed).length}/${rounds.length}, ` +
      `analysisTimeMs median=${times[Math.floor(rounds.length / 2)]} range=[${times[0]}, ${times.at(-1)}]`);
  }
}
