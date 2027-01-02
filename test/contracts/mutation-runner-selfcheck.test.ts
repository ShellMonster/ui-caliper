import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- pure Node ESM shard routing SSOT without .d.ts
import { isChromiumTestFile, normalizeRelPath } from '../../scripts/lib/shard-weights.mjs';
import {
  classifyProcessOutcome,
  cleanupSandbox,
  evaluateMutationReport,
  prepareSandbox,
  resolveTestTargets,
  runMutationVerification,
// @ts-expect-error -- pure Node ESM verification script without .d.ts
} from '../../scripts/verify-mutations.mjs';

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
  readonly invalid: number;
  readonly killRatePercent: number;
  readonly verdict: 'passed' | 'failed' | 'incomplete';
  readonly exitCode: number;
  readonly reasons: ReadonlyArray<string>;
  readonly sandboxPath: string;
  readonly tests: ReadonlyArray<string>;
  readonly results: ReadonlyArray<{
    readonly kind: string;
    readonly direction: string;
    readonly status: string;
    readonly exitCode: number | null;
    readonly signal?: string;
    readonly reason?: string;
    readonly failedTest?: string;
    readonly diagnostic?: string;
  }>;
}

interface ProcessClassification {
  readonly status: 'killed' | 'survived' | 'compile-error' | 'timeout' | 'invalid';
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly reason: string;
  readonly failedTest?: string;
  readonly outputSnippet: string;
}

interface GateEvaluation {
  readonly verdict: 'dry-run' | 'passed' | 'failed' | 'incomplete';
  readonly exitCode: number;
  readonly reasons: ReadonlyArray<string>;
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
      expect(report.invalid).toBe(0);
      expect(report.survived).toBeGreaterThanOrEqual(1);
      expect(report.verdict).toBe('failed');
      expect(report.exitCode).toBe(1);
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
      expect(report.invalid).toBe(0);
      expect(report.verdict).toBe('incomplete');
      expect(report.exitCode).toBe(1);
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
    expect(report.invalid).toBe(0);
    expect(report.killed).toBe(1);
    expect(report.survived).toBe(0);
    expect(report.killRatePercent).toBe(100);
    expect(report.verdict).toBe('passed');
    expect(report.exitCode).toBe(0);
    expect(report.results[0].status).toBe('killed');
    expect(report.results[0].exitCode).toBe(1);
    expect(report.results[0].failedTest).toContain('textLineRects');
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

  it('classifies all 6 process/runner fault classes strictly without awarding infrastructure crashes as killed', () => {
    // 1. AssertionError (exit 1) -> killed
    const assertKilled = classifyProcessOutcome(
      { status: 1, signal: null, stdout: '', stderr: 'AssertionError [ERR_ASSERTION]: 5 !== 6' },
      { runner: 'node' },
    ) as ProcessClassification;
    expect(assertKilled.status).toBe('killed');
    expect(assertKilled.exitCode).toBe(1);
    expect(assertKilled.reason).toBe('assertion-failure');

    // Structured Vitest JSON failure -> killed with failedTest attribution
    const vitestKilled = classifyProcessOutcome(
      { status: 1, signal: null, stdout: 'FAIL test/a.test.ts', stderr: '' },
      {
        runner: 'vitest',
        vitestReport: {
          numTotalTests: 3,
          numFailedTests: 1,
          testResults: [
            {
              name: 'test/a.test.ts',
              assertionResults: [
                { fullName: 'suite > enforces threshold', status: 'failed', failureMessages: ['AssertionError: expected 1 to be 2'] },
              ],
            },
          ],
        },
      },
    ) as ProcessClassification;
    expect(vitestKilled.status).toBe('killed');
    expect(vitestKilled.failedTest).toBe('suite > enforces threshold');

    // 2. ReferenceError (exit 1) -> invalid (even if Vitest formatted a FAIL header)
    const refErr = classifyProcessOutcome(
      { status: 1, signal: null, stdout: 'FAIL test/a.test.ts > case\nTests 1 failed', stderr: 'ReferenceError: foo is not defined' },
      { runner: 'vitest' },
    ) as ProcessClassification;
    expect(refErr.status).toBe('invalid');
    expect(refErr.exitCode).toBe(1);
    expect(refErr.reason).toBe('runtime-crash:ReferenceError');

    // TypeError -> invalid; ERR_MODULE_NOT_FOUND / SyntaxError -> compile-error
    const typeErr = classifyProcessOutcome(
      { status: 1, signal: null, stdout: '', stderr: 'TypeError: Cannot read properties of undefined' },
      { runner: 'vitest' },
    ) as ProcessClassification;
    expect(typeErr.status).toBe('invalid');
    expect(typeErr.reason).toBe('runtime-crash:TypeError');

    const modErr = classifyProcessOutcome(
      { status: 1, signal: null, stdout: '', stderr: "Error [ERR_MODULE_NOT_FOUND]: Cannot find module './missing.js'" },
      { runner: 'vitest' },
    ) as ProcessClassification;
    expect(modErr.status).toBe('compile-error');

    // Silent non-zero exit & Vitest "No test files found" -> invalid
    const silentExit = classifyProcessOutcome({ status: 1, signal: null, stdout: '', stderr: '' }, { runner: 'vitest' }) as ProcessClassification;
    expect(silentExit.status).toBe('invalid');
    expect(silentExit.reason).toBe('missing-assertion-evidence');

    const noTests = classifyProcessOutcome(
      { status: 1, signal: null, stdout: 'No test files found, exiting with code 1', stderr: '' },
      { runner: 'vitest' },
    ) as ProcessClassification;
    expect(noTests.status).toBe('invalid');
    expect(noTests.reason).toBe('no-test-files-found');

    // 3. status: null + SIGKILL -> invalid (status === null must never be coerced to 1/killed)
    const sigkill = classifyProcessOutcome(
      { status: null, signal: 'SIGKILL', stdout: '', stderr: '' },
      { runner: 'vitest' },
    ) as ProcessClassification;
    expect(sigkill.status).toBe('invalid');
    expect(sigkill.exitCode).toBeNull();
    expect(sigkill.signal).toBe('SIGKILL');
    expect(sigkill.reason).toBe('signal:SIGKILL');

    // 4. status: null + ENOENT -> invalid
    const enoentErr = Object.assign(new Error('spawnSync vitest ENOENT'), { code: 'ENOENT' });
    const enoent = classifyProcessOutcome(
      { status: null, signal: null, error: enoentErr, stdout: '', stderr: '' },
      { runner: 'vitest' },
    ) as ProcessClassification;
    expect(enoent.status).toBe('invalid');
    expect(enoent.exitCode).toBeNull();
    expect(enoent.reason).toBe('spawn-error:ENOENT');

    // status: null with neither error nor signal -> invalid
    const nullStatus = classifyProcessOutcome(
      { status: null, signal: null, stdout: '', stderr: '' },
      { runner: 'vitest' },
    ) as ProcessClassification;
    expect(nullStatus.status).toBe('invalid');
    expect(nullStatus.exitCode).toBeNull();
    expect(nullStatus.reason).toBe('missing-exit-code');

    // 5. ETIMEDOUT -> timeout, and all-timeout report MUST fail with incomplete + non-zero exit
    const timedOutErr = Object.assign(new Error('spawnSync vitest ETIMEDOUT'), { code: 'ETIMEDOUT' });
    const timedOut = classifyProcessOutcome(
      { status: null, signal: 'SIGTERM', error: timedOutErr, stdout: '', stderr: '' },
      { runner: 'vitest' },
    ) as ProcessClassification;
    expect(timedOut.status).toBe('timeout');
    expect(timedOut.exitCode).toBeNull();
    expect(timedOut.reason).toBe('ETIMEDOUT');

    const allTimeoutGate = evaluateMutationReport({
      mode: 'execute',
      totalMutants: 5,
      killed: 0,
      survived: 0,
      compileErrors: 0,
      timeouts: 5,
      invalid: 0,
    }) as GateEvaluation;
    expect(allTimeoutGate.verdict).toBe('incomplete');
    expect(allTimeoutGate.exitCode).toBe(1);
    expect(allTimeoutGate.reasons).toContain('no-effective-behavioral-mutants');
    expect(allTimeoutGate.reasons).toContain('timeouts:5');

    // 6. Zero effective candidates -> incomplete + non-zero exit (pure function + real CLI)
    const zeroCandidateGate = evaluateMutationReport({
      mode: 'execute',
      totalMutants: 0,
      killed: 0,
      survived: 0,
      compileErrors: 0,
      timeouts: 0,
      invalid: 0,
    }) as GateEvaluation;
    expect(zeroCandidateGate.verdict).toBe('incomplete');
    expect(zeroCandidateGate.exitCode).toBe(1);
    expect(zeroCandidateGate.reasons).toContain('zero-executable-mutants');

    const partialInvalidGate = evaluateMutationReport({
      mode: 'execute',
      totalMutants: 3,
      killed: 2,
      survived: 0,
      compileErrors: 0,
      timeouts: 0,
      invalid: 1,
    }) as GateEvaluation;
    expect(partialInvalidGate.verdict).toBe('incomplete');
    expect(partialInvalidGate.exitCode).toBe(1);

    const passedGate = evaluateMutationReport({
      mode: 'execute',
      totalMutants: 3,
      killed: 3,
      survived: 0,
      compileErrors: 0,
      timeouts: 0,
      invalid: 0,
    }) as GateEvaluation;
    expect(passedGate.verdict).toBe('passed');
    expect(passedGate.exitCode).toBe(0);
  });

  it('exits non-zero with incomplete verdict via CLI when a target produces zero executable mutants', () => {
    const workDir = mkdtempSync(join(tmpdir(), 'caliper-mut-zero-'));
    try {
      const targetFile = join(workDir, 'constant.ts');
      const testFile = join(workDir, 'constant.check.mjs');
      writeFileSync(targetFile, `export const TAG = 'static-label';\n`);
      writeFileSync(testFile, `import assert from 'node:assert/strict';\nimport { TAG } from './constant.ts';\nassert.equal(TAG, 'static-label');\n`);

      const proc = spawnSync(
        process.execPath,
        [SCRIPT_PATH, '--target', targetFile, '--test', testFile, '--json'],
        { cwd: REPO_ROOT, encoding: 'utf8', timeout: 15_000 },
      );
      expect(proc.status).toBe(1);
      const report = JSON.parse(proc.stdout) as ExecReport;
      expect(report.totalMutants).toBe(0);
      expect(report.verdict).toBe('incomplete');
      expect(report.exitCode).toBe(1);
      expect(report.reasons).toContain('zero-executable-mutants');
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  it('excludes 100% of CI Chromium test files from resolveTestTargets("test") using shard-weights SSOT', () => {
    const targets = resolveTestTargets(join(REPO_ROOT, 'test')) as string[];
    expect(targets.length).toBeGreaterThanOrEqual(250);
    const relTargets = targets.map((absPath) => normalizeRelPath(relative(REPO_ROOT, absPath)) as string);
    const misroutedChromium = relTargets.filter((relPath) => Boolean(isChromiumTestFile(relPath)));
    expect(misroutedChromium).toEqual([]);
    expect(relTargets).not.toContain('test/astra-a3-dom-extractor-ipc-budget.test.ts');
    expect(relTargets).not.toContain('test/browser.integration.test.ts');
    expect(relTargets).not.toContain('test/track1/ipc/coverage-regressions-browser.test.ts');
    expect(relTargets).toContain('test/track3/ipc/standards-browser-vm.test.ts');
    expect(relTargets).toContain('test/contracts/mutation-runner-selfcheck.test.ts');
  });

  it('symlinks read-only evaluation/docs/dist dirs into the sandbox and unlinks them before rmSync without touching repo files', () => {
    const prep = prepareSandbox(
      join(REPO_ROOT, 'src/core/evidence/bounds.ts'),
      [join(REPO_ROOT, 'test/contracts/mutation-runner-selfcheck.test.ts')],
    ) as {
      readonly sandbox: string;
      readonly createdLinks: ReadonlyArray<string>;
      readonly targetInsideRepo: boolean;
    };
    try {
      expect(prep.targetInsideRepo).toBe(true);
      expect(lstatSync(join(prep.sandbox, 'evaluation')).isSymbolicLink()).toBe(true);
      expect(existsSync(join(prep.sandbox, 'evaluation/real-corpus'))).toBe(true);
      expect(lstatSync(join(prep.sandbox, 'docs')).isSymbolicLink()).toBe(true);
      expect(existsSync(join(prep.sandbox, 'docs/corpus/sites.json'))).toBe(true);
      expect(lstatSync(join(prep.sandbox, 'AGENTS.md')).isSymbolicLink()).toBe(true);
      expect(existsSync(join(prep.sandbox, 'dist'))).toBe(existsSync(join(REPO_ROOT, 'dist')));
      expect(lstatSync(join(prep.sandbox, 'src')).isSymbolicLink()).toBe(false);
      expect(lstatSync(join(prep.sandbox, 'test')).isSymbolicLink()).toBe(false);
    } finally {
      cleanupSandbox(prep.sandbox, prep.createdLinks);
    }
    expect(existsSync(prep.sandbox)).toBe(false);
    expect(existsSync(join(REPO_ROOT, 'evaluation/real-corpus'))).toBe(true);
    expect(existsSync(join(REPO_ROOT, 'docs/corpus/sites.json'))).toBe(true);
    expect(existsSync(join(REPO_ROOT, 'AGENTS.md'))).toBe(true);
  });
});
