import { createRequire } from 'node:module';
import { cpus, platform, arch } from 'node:os';
import type { Reporter } from 'vitest/reporters';
import { rounds, scenarios, summarize, type PerformanceMode } from './performance-gate.js';

export function performanceReporter(mode: PerformanceMode): Reporter {
  return {
    onTestRunEnd(modules) {
      const { samples, slots, errors } = summarize(modules, mode);
      if (!slots.length && !samples.length) return;
      const require = createRequire(import.meta.url);
      console.log('[perf]', JSON.stringify({
        node: process.version, vitest: require('vitest/package.json').version,
        playwright: require('playwright/package.json').version, ci: Boolean(process.env.CI),
        platform: platform(), arch: arch(), cpus: cpus().length,
      }));
      for (const sample of samples) console.log('[perf]', JSON.stringify(sample));
      const passed = slots.filter(slot => slot.sample?.passed).length;
      console.log(`[perf] passed ${passed}/${slots.length} samples${errors.length ? ' (failed)' : ''}`);
      if (mode === 'suite') return;

      for (const scenario of scenarios) {
        const series = slots.filter(s => s.scenario === scenario).flatMap(s => s.sample ?? []);
        if (series.length !== rounds.length) continue;
        const times = series.map(s => s.analysisTimeMs).sort((a, b) => a - b);
        console.log(`[perf] ${scenario} passed ${series.filter(s => s.passed).length}/${rounds.length}, ` +
          `analysisTimeMs median=${times[Math.floor(rounds.length / 2)]} range=[${times[0]}, ${times.at(-1)}]`);
      }
    },
  };
}
