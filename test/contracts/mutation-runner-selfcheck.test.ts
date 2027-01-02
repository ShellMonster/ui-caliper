import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- pure Node ESM verification script without .d.ts
import { resolveTestTargets, runMutationVerification } from '../../scripts/verify-mutations.mjs';

const REPO_ROOT = resolve(__dirname, '../..');
const SCRIPT_PATH = join(REPO_ROOT, 'scripts/verify-mutations.mjs');

interface DryRunReport {
  readonly mode: 'dry-run';
  readonly totalMutants: number;
  readonly byKind: Record<string, number>;
  readonly mutants: ReadonlyArray<{ readonly kind: string; readonly direction: string }>;
}

interface ExecReport {
  readonly mode: 'execute';
  readonly totalMutants: number;
  readonly killed: number;
  readonly survived: number;
  readonly compileErrors: number;
  readonly timeouts: number;
  readonly killRatePercent: number;
  readonly sandboxPath: string;
  readonly tests: ReadonlyArray<string>;
  readonly results: ReadonlyArray<{
    readonly kind: string;
    readonly direction: string;
    readonly status: string;
    readonly exitCode: number | null;
    readonly diagnostic?: string;
  }>;
}

describe('L-F Zero-Dependency AST Domain Mutation Runner Self-Check', () => {
  it('discovers all domain mutant classes via CLI --dry-run --json on real core source', () => {
    const stdout = execFileSync(
      process.execPath,
      [SCRIPT_PATH, '--target', 'src/core/evidence/bounds.ts', '--dry-run', '--json'],
      { cwd: REPO_ROOT, encoding: 'utf8', timeout: 15_000 },
    );
    const report = JSON.parse(stdout) as DryRunReport;
    expect(report.mode).toBe('dry-run');
    expect(report.totalMutants).toBeGreaterThan(0);
    expect(report.byKind['MUT-THRESH']).toBeGreaterThan(0);
    expect(report.byKind['MUT-EXEMPT']).toBeGreaterThan(0);
    expect(report.byKind['MUT-TRUNC']).toBeGreaterThan(0);
    expect(report.mutants.some((m) => m.kind === 'MUT-THRESH' && m.direction === 'looser')).toBe(true);
    expect(report.mutants.some((m) => m.kind === 'MUT-THRESH' && m.direction === 'stricter')).toBe(true);
  });

  it('kills bidirectional looser/stricter threshold, exemption, sign, and truncation mutants by behavioral assertion failure and cleans /tmp', () => {
    const workDir = mkdtempSync(join(tmpdir(), 'caliper-mut-selfcheck-'));
    try {
      const targetSrc = `
export function evaluateAlignmentDelta(
  subjectLeft: number,
  anchorLeft: number,
  isExempt: boolean,
  count: number,
): { readonly aligned: boolean; readonly deltaPx: number; readonly truncated: boolean } {
  if (isExempt) return { aligned: true, deltaPx: 0, truncated: false };
  const deltaPx = subjectLeft - anchorLeft;
  const truncated = count > 20;
  const aligned = Math.abs(deltaPx) <= 10;
  return { aligned, deltaPx, truncated };
}
`;
      const testSrc = `
import assert from 'node:assert/strict';
import { evaluateAlignmentDelta } from './target.ts';

const ex = evaluateAlignmentDelta(500, 10, true, 5);
assert.equal(ex.aligned, true);
assert.equal(ex.deltaPx, 0);
assert.equal(evaluateAlignmentDelta(15, 10, false, 5).deltaPx, 5);
assert.equal(evaluateAlignmentDelta(20, 10, false, 5).aligned, true);
assert.equal(evaluateAlignmentDelta(21, 10, false, 5).aligned, false);
assert.equal(evaluateAlignmentDelta(10, 10, false, 20).truncated, false);
assert.equal(evaluateAlignmentDelta(10, 10, false, 21).truncated, true);
`;
      const targetFile = join(workDir, 'target.ts');
      const testFile = join(workDir, 'target.check.mjs');
      writeFileSync(targetFile, targetSrc);
      writeFileSync(testFile, testSrc);

      const report = runMutationVerification({
        target: targetFile,
        test: testFile,
      }) as ExecReport;

      expect(report.mode).toBe('execute');
      expect(report.totalMutants).toBeGreaterThanOrEqual(8);
      expect(report.compileErrors).toBe(0);
      expect(report.timeouts).toBe(0);
      expect(report.survived).toBe(0);
      expect(report.killed).toBe(report.totalMutants);
      expect(report.killRatePercent).toBe(100);
      expect(report.results.every((r) => r.status === 'killed' && r.exitCode === 1)).toBe(true);
      expect(report.results.some((r) => r.kind === 'MUT-THRESH' && r.direction === 'looser')).toBe(true);
      expect(report.results.some((r) => r.kind === 'MUT-THRESH' && r.direction === 'stricter')).toBe(true);
      expect(report.results.some((r) => r.kind === 'MUT-EXEMPT')).toBe(true);
      expect(report.results.some((r) => r.kind === 'MUT-SIGN')).toBe(true);
      expect(report.results.some((r) => r.kind === 'MUT-TRUNC')).toBe(true);
      expect(readFileSync(targetFile, 'utf8')).toBe(targetSrc);
      expect(existsSync(report.sandboxPath)).toBe(false);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 20_000);

  it('detects surviving mutants when tests omit a guard check', () => {
    const workDir = mkdtempSync(join(tmpdir(), 'caliper-mut-survive-'));
    try {
      const targetFile = join(workDir, 'mini.ts');
      const testFile = join(workDir, 'mini.check.mjs');
      writeFileSync(
        targetFile,
        `export function clampGap(gap: number, skip: boolean): number {\n  if (skip) return 0;\n  return gap > 10 ? 10 : gap;\n}\n`,
      );
      writeFileSync(
        testFile,
        `import assert from 'node:assert/strict';\nimport { clampGap } from './mini.ts';\nassert.equal(clampGap(5, false), 5);\n`,
      );

      const report = runMutationVerification({
        target: targetFile,
        test: testFile,
        kinds: ['MUT-EXEMPT'],
      }) as ExecReport;

      expect(report.compileErrors).toBe(0);
      expect(report.survived).toBeGreaterThanOrEqual(1);
      expect(existsSync(report.sandboxPath)).toBe(false);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 15_000);

  it('classifies TypeScript type errors (TS2322) as compile-error and NEVER counts them as killed', () => {
    const workDir = mkdtempSync(join(tmpdir(), 'caliper-mut-ts2322-'));
    try {
      const targetFile = join(workDir, 'typed.ts');
      const testFile = join(workDir, 'typed.check.mjs');
      writeFileSync(
        targetFile,
        `export function sumOverflow(xs: number[]): number {\n  const overflowList: number[] = xs;\n  return overflowList.reduce((a, b) => a + b, 0);\n}\n`,
      );
      writeFileSync(
        testFile,
        `import assert from 'node:assert/strict';\nimport { sumOverflow } from './typed.ts';\nassert.equal(sumOverflow([1, 2]), 3);\n`,
      );

      const report = runMutationVerification({
        target: targetFile,
        test: testFile,
        kinds: ['MUT-TRUNC'],
      }) as ExecReport;

      expect(report.totalMutants).toBe(1);
      expect(report.compileErrors).toBe(1);
      expect(report.killed).toBe(0);
      expect(report.survived).toBe(0);
      expect(report.results[0].status).toBe('compile-error');
      expect(report.results[0].diagnostic).toMatch(/TS2322/);
      expect(existsSync(report.sandboxPath)).toBe(false);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 15_000);

  it('runs a real in-repo src/ target against a real Vitest test/ file in a realpath-resolved sandbox and kills MUT-TRUNC', () => {
    const report = runMutationVerification({
      target: join(REPO_ROOT, 'src/core/evidence/bounds.ts'),
      test: join(REPO_ROOT, 'test/properties/budgets-and-scaling.test.ts'),
      kinds: ['MUT-TRUNC'],
      maxMutants: 1,
    }) as ExecReport;

    expect(report.mode).toBe('execute');
    expect(report.totalMutants).toBe(1);
    expect(report.compileErrors).toBe(0);
    expect(report.timeouts).toBe(0);
    expect(report.killed).toBe(1);
    expect(report.survived).toBe(0);
    expect(report.killRatePercent).toBe(100);
    expect(report.results[0].status).toBe('killed');
    expect(report.results[0].exitCode).toBe(1);
    expect(existsSync(report.sandboxPath)).toBe(false);
  }, 30_000);

  it('expands directory arguments to pure-Node *.test.ts files and kills mutants across comma-separated multi-file suites with zero /tmp residue', () => {
    const resolvedDir = resolveTestTargets(join(REPO_ROOT, 'test/matrix/l0-rails')) as string[];
    expect(resolvedDir.length).toBeGreaterThanOrEqual(3);
    expect(resolvedDir.every((p) => p.endsWith('.test.ts') && !p.endsWith('.chromium.test.ts'))).toBe(true);

    const workDir = mkdtempSync(join(tmpdir(), 'caliper-mut-multi-'));
    try {
      const targetFile = join(workDir, 'multi.ts');
      const testA = join(workDir, 'part-a.check.mjs');
      const testB = join(workDir, 'part-b.check.mjs');
      writeFileSync(
        targetFile,
        `export function checkPair(x: number, exempt: boolean): number {\n  if (exempt) return 0;\n  return x > 10 ? x - 5 : 0;\n}\n`,
      );
      writeFileSync(
        testA,
        `import assert from 'node:assert/strict';\nimport { checkPair } from './multi.ts';\nassert.equal(checkPair(50, true), 0);\n`,
      );
      writeFileSync(
        testB,
        `import assert from 'node:assert/strict';\nimport { checkPair } from './multi.ts';\nassert.equal(checkPair(10, false), 0);\nassert.equal(checkPair(11, false), 6);\n`,
      );

      // Individually testA misses threshold/sign mutants, while testA,testB jointly kill 100%
      const soloReport = runMutationVerification({
        target: targetFile,
        test: testA,
      }) as ExecReport;
      expect(soloReport.survived).toBeGreaterThan(0);
      expect(existsSync(soloReport.sandboxPath)).toBe(false);

      const jointReport = runMutationVerification({
        target: targetFile,
        test: `${testA},${testB}`,
      }) as ExecReport;
      expect(jointReport.tests).toHaveLength(2);
      expect(jointReport.compileErrors).toBe(0);
      expect(jointReport.survived).toBe(0);
      expect(jointReport.killed).toBe(jointReport.totalMutants);
      expect(jointReport.killRatePercent).toBe(100);
      expect(existsSync(jointReport.sandboxPath)).toBe(false);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 30_000);

  it('executes directory + explicit file comma-separated Vitest suites against real in-repo src/ and cleans /tmp', () => {
    const report = runMutationVerification({
      target: join(REPO_ROOT, 'src/core/evidence/bounds.ts'),
      test: `${join(REPO_ROOT, 'test/properties')},${join(REPO_ROOT, 'test/matrix/l0-spacing/mobile-and-grid.test.ts')}`,
      kinds: ['MUT-TRUNC'],
      maxMutants: 1,
    }) as ExecReport;

    expect(report.mode).toBe('execute');
    expect(report.tests.length).toBeGreaterThanOrEqual(2);
    expect(report.compileErrors).toBe(0);
    expect(report.killed).toBe(1);
    expect(report.survived).toBe(0);
    expect(existsSync(report.sandboxPath)).toBe(false);
  }, 45_000);
});
