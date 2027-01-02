import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- pure Node ESM verification script without .d.ts
import { runMutationVerification } from '../../scripts/verify-mutations.mjs';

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
  readonly results: ReadonlyArray<{
    readonly kind: string;
    readonly direction: string;
    readonly status: string;
    readonly exitCode: number | null;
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

// Kills MUT-EXEMPT: exempt item with large drift must stay aligned with 0 delta
const ex = evaluateAlignmentDelta(500, 10, true, 5);
assert.equal(ex.aligned, true);
assert.equal(ex.deltaPx, 0);

// Kills MUT-SIGN: signed delta direction must be subjectLeft - anchorLeft
assert.equal(evaluateAlignmentDelta(15, 10, false, 5).deltaPx, 5);

// Kills MUT-THRESH bidirectional on <= 10 (9 / 10 / 11) and <= -> <
assert.equal(evaluateAlignmentDelta(20, 10, false, 5).aligned, true);
assert.equal(evaluateAlignmentDelta(21, 10, false, 5).aligned, false);

// Kills MUT-THRESH bidirectional on > 20 (18 / 20 / 21 / 22) and MUT-TRUNC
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

      // Verify all 4 classes + bidirectional looser/stricter were actually killed
      expect(report.results.some((r) => r.kind === 'MUT-THRESH' && r.direction === 'looser')).toBe(true);
      expect(report.results.some((r) => r.kind === 'MUT-THRESH' && r.direction === 'stricter')).toBe(true);
      expect(report.results.some((r) => r.kind === 'MUT-EXEMPT')).toBe(true);
      expect(report.results.some((r) => r.kind === 'MUT-SIGN')).toBe(true);
      expect(report.results.some((r) => r.kind === 'MUT-TRUNC')).toBe(true);

      // Original target file untouched and temporary sandbox automatically deleted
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
      // Intentionally weak test that NEVER exercises skip=true -> MUT-EXEMPT mutant MUST survive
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
});
