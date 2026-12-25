import type { TestModule, Vitest } from 'vitest/node';

export const benchmarks = [
  { file: 'test/rails.test.ts', pattern: /scales cleanly for 2,000/, scenarios: ['rails.grid', 'rails.dense'] },
  { file: 'test/spacing-and-mobile-rules.test.ts', pattern: /keeps combined rail \+ spacing analysis/, scenarios: ['combined.grid', 'combined.dense'] },
  { file: 'test/browser.integration.test.ts', pattern: /caps div virtual lists/, scenarios: ['browser.virtual'] },
  { file: 'test/astra-a1-form-perf.test.ts', pattern: /keeps 5,000 atoms below 50ms/, scenarios: ['form.explicit', 'form.implicit'] },
  { file: 'test/track2/node/compare-perf.test.ts', pattern: /keeps 5,000 grid cards below 40ms/, scenarios: ['compare.grid5k'] },
] as const;

export const performanceFiles = benchmarks.map(b => b.file);
export const scenarios = benchmarks.flatMap(b => [...b.scenarios]);
export const rounds = Array.from({ length: 5 }, (_, i) => `round-${i + 1}`);

export type PerformanceMode = 'suite' | 'five-rounds';

export interface Sample {
  scenario: typeof scenarios[number];
  project: string;
  analysisTimeMs: number;
  budgetMs: number;
  passed: boolean;
}

export function summarize(modules: readonly TestModule[], mode: PerformanceMode, vitest: Vitest) {
  const expected = new Map<string, Sample['scenario'][]>();
  // Vitest 3 sets filenamePattern in start(filters), after reporter initialization.
  // It is not exposed in the public Vitest type or populated in config.filters.
  const { filenamePattern } = vitest as Vitest & { filenamePattern?: string[] };
  if (mode === 'five-rounds') {
    for (const round of rounds) expected.set(round, scenarios);
  } else if (!filenamePattern?.length && !vitest.config.testNamePattern) {
    // Discovery can lose an entire file. Only an explicit project filter may narrow this list.
    for (const { file, scenarios } of benchmarks) {
      if (vitest.matchesProjectFilter(file)) expected.set(file, [...scenarios]);
    }
  } else {
    for (const m of modules) {
      const benchmark = benchmarks.find(b => b.file === m.project.name);
      if (!benchmark) continue;
      if (!vitest.config.testNamePattern || [...m.children.allTests()].some(t =>
        benchmark.pattern.test(t.name) && t.result().state !== 'skipped')) {
        expected.set(benchmark.file, [...benchmark.scenarios]);
      }
    }
  }

  const samples = modules.flatMap(m => {
    const project = m.project.name;
    const tests = [...m.children.allTests()];
    return tests.flatMap(test => {
      const { measurements = [] } = test.meta() as { measurements?: Sample[] };
      return measurements.map(sample => ({
        ...sample,
        passed: sample.passed && sample.project === project && (sample.scenario !== 'browser.virtual' || test.result().state === 'passed'),
      }));
    });
  });

  const errors: string[] = [];
  const slots = [...expected].flatMap(([project, required]) => required.map(scenario => {
    const matches = samples.filter(s => s.project === project && s.scenario === scenario);
    if (matches.length !== 1) errors.push(`${project}: expected one ${scenario} sample, received ${matches.length}`);
    else if (!matches[0].passed) errors.push(`${project}: ${scenario} failed`);
    return { scenario, sample: matches.length === 1 ? matches[0] : undefined };
  }));
  for (const { project, scenario } of samples) {
    if (!expected.get(project)?.includes(scenario)) errors.push(`${project}: unexpected ${scenario} sample`);
  }
  return { samples, slots, errors };
}
