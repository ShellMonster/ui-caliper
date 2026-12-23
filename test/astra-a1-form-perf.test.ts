import { loadavg } from 'node:os';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { makeBoxRect, median, round2 } from '../src/core/geometry.js';
import { analyzeSpacingAndGeometry } from '../src/core/rules/spacing/analyze.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { Sample } from './performance-gate.js';

const wide = { width: 7680, height: 4320 };
const budgetMs = 50;

function control(id: string, x: number, y: number, extra: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id, kind: 'control', subKind: 'button', tag: 'button', label: id, selector: '#' + id,
    regionId: 'main', ancestorAtomIds: [], rect: makeBoxRect(x, y, x + 32, y + 22),
    ...extra,
  };
}

describe('indexed form matching performance', () => {
  it('keeps 5,000 atoms below 50ms for explicit and implicit association', ({ task }) => {
    const project = task.file.projectName ?? '';
    const record = task.meta as { measurements?: Sample[] };
    record.measurements = [];
    for (const [scenario, explicit] of [
      ['form.explicit', true],
      ['form.implicit', false],
    ] as const) {
      const atoms = Array.from({ length: 5000 }, (_, i) => control(String(i), (i % 100) * 68, Math.floor(i / 100) * 52, {
        subKind: i % 2 ? 'field' : 'label',
        ...(explicit && !(i % 2) ? { associatedControlId: String(i + 1) } : {}),
      }));
      const measure = () => {
        const start = performance.now();
        const result = analyzeSpacingAndGeometry(atoms, wide, { maxAtoms: 5000 });
        const ms = performance.now() - start;
        expect.soft(result.findings, scenario).toHaveLength(0);
        return ms;
      };
      const priorErrors = task.result?.errors?.length ?? 0;
      measure();
      const samples = Array.from({ length: 5 }, measure);
      const analysisTimeMs = round2(median(samples));
      console.info('form 5k', explicit ? 'explicit' : 'implicit', samples.map(round2));
      expect.soft(analysisTimeMs, scenario).toBeLessThan(budgetMs);
      record.measurements.push({
        scenario,
        project,
        analysisTimeMs,
        budgetMs,
        load1m: loadavg()[0],
        atomsExtracted: atoms.length,
        passed: (task.result?.errors?.length ?? 0) === priorErrors,
      } as Sample);
    }
  });
});
