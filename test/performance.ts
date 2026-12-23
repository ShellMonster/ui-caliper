import { loadavg } from 'node:os';
import { afterEach, expect, type TestContext } from 'vitest';
import type { RailGridAnalysis } from '../src/core/types/analysis.js';
import { benchmarks, type Sample } from './performance-gate.js';

// Keep missing or duplicate measurements visible as assertion failures in Vitest JSON.
afterEach(({ task }) => {
  const benchmark = benchmarks.find(b => b.pattern.test(task.name));
  if (!benchmark) return;
  const { measurements = [] } = task.meta as { measurements?: Sample[] };
  expect(measurements.map(s => s.scenario).sort()).toEqual([...benchmark.scenarios].sort());
});

export function checkPerformance(
  task: TestContext['task'],
  scenario: Sample['scenario'],
  analysis: RailGridAnalysis,
  budgetMs: number,
) {
  const { perf, metrics, decisions, findings } = analysis;
  const { analysisTimeMs, atomsExtracted, extractTimeMs, virtualItemsSampled, prunedSubtrees, domNodesVisited } = perf;
  // Soft assertions still fail the run, but a slow grid must not suppress the dense sample.
  const priorErrors = task.result?.errors?.length ?? 0;
  expect.soft(analysisTimeMs, scenario).toBeGreaterThanOrEqual(0);
  expect.soft(analysisTimeMs, scenario).toBeLessThan(budgetMs);
  expect.soft(decisions, scenario).toHaveLength(atomsExtracted);
  expect.soft(metrics.totalAtoms, scenario).toBe(atomsExtracted);
  if (scenario !== 'browser.virtual') {
    const grid = scenario.endsWith('.grid');
    expect.soft(atomsExtracted, scenario).toBe(grid ? 2000 : 1200);
    expect.soft(metrics.alignedEdgeCount, scenario).toBe(grid ? 8000 : 4800);
    expect.soft(findings, scenario).toHaveLength(grid ? 0 : 300);
    if (scenario === 'combined.dense') {
      expect.soft(findings.some(f => f.rule === 'element-overlap')).toBe(true);
    }
  }
  const record = task.meta as { measurements?: Sample[] };
  const sample = {
    scenario, project: task.file.projectName ?? '', analysisTimeMs, budgetMs, load1m: loadavg()[0], atomsExtracted,
    decisions: decisions.length, findings: findings.length,
    extractTimeMs, virtualItemsSampled, prunedSubtrees, domNodesVisited,
    passed: (task.result?.errors?.length ?? 0) === priorErrors,
  };
  (record.measurements ??= []).push(sample);
}
