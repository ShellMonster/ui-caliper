import { loadavg } from 'node:os';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { analyzeGridUnexpectedHoles } from '../../../src/core/dynamic/grid.js';
import { median, round2 } from '../../../src/core/geometry.js';
import type { Sample } from '../../performance-gate.js';
import { makeBoxRect, makeFrozenAtom } from '../../support/step-b-fixtures.js';

const budgetMs = 40;

describe('grid hole detection performance', () => {
  it('keeps 5,000 grid cards below 40ms in O(n log n)', ({ task }) => {
    const project = task.file.projectName ?? '';
    const record = task.meta as { measurements?: Sample[] };
    record.measurements = [];

    const cards5k = Array.from({ length: 5000 }, (_, i) =>
      makeFrozenAtom(`G-${i}`, makeBoxRect((i % 5) * 100, Math.floor(i / 5) * 60, 80, 48), {
        kind: 'card',
        directParentId: 'huge-grid',
      }),
    );

    const measure = () => {
      const start = performance.now();
      const holes = analyzeGridUnexpectedHoles(cards5k, 'en');
      const ms = performance.now() - start;
      expect.soft(holes, 'compare.grid5k').toEqual([]);
      return ms;
    };

    const priorErrors = task.result?.errors?.length ?? 0;
    measure();
    const samples = Array.from({ length: 5 }, measure);
    const analysisTimeMs = round2(median(samples));
    expect.soft(analysisTimeMs, 'compare.grid5k').toBeLessThan(budgetMs);
    record.measurements.push({
      scenario: 'compare.grid5k',
      project,
      analysisTimeMs,
      budgetMs,
      load1m: loadavg()[0],
      atomsExtracted: cards5k.length,
      passed: (task.result?.errors?.length ?? 0) === priorErrors,
    } as Sample);
  });
});
