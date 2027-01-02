#!/usr/bin/env node
/**
 * Zero-new-dependency TypeScript AST domain-semantic mutation verifier.
 * - MUT-THRESH: ±10% looser/stricter thresholds & `<`<->`<=` / `>`<->`>=` flips
 * - MUT-EXEMPT: disables false-positive exemption early returns (`if (cond) return ...`)
 * - MUT-SIGN:   flips sign on unary negations / signed delta subtractions
 * - MUT-TRUNC:  forces truncation/budget flags to `false`
 * Runs incremental TS semantic/type diagnostics before tests so type errors (e.g. TS2322)
 * are classified as `compile-error` and NEVER counted as behavioral `killed`.
 */

import { spawnSync } from 'node:child_process';
import {
  cpSync, existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync,
  realpathSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { compareAscii, isChromiumTestFile, normalizeRelPath } from './lib/shard-weights.mjs';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = realpathSync(resolve(dirname(__filename), '..'));
const VALID_KINDS = new Set(['MUT-THRESH', 'MUT-EXEMPT', 'MUT-SIGN', 'MUT-TRUNC']);
const THRESH_NAME_RE = /(?:TOL|MIN|MAX|THRESH|GAP|RATIO|PX|LIMIT|CAP|BUDGET|RADIUS|EPS|DIST|DELTA|BOUND|OFFSET)/i;
const MIN_THRESH_NAME_RE = /(?:^MIN_|_MIN(?:_|$)|FLOOR)/i;
const TRUNC_NAME_RE = /(?:truncat|budgetExceeded|overflow|exhausted)/i;
const DELTA_IDENT_RE = /(?:delta|offset|asym|diff|gap|shift|drift|margin|pad|inset|coord|top|bottom|left|right|mid)/i;
const ANSI_ESCAPE_RE = /\u001b\[[0-9;]*m/g;
const NO_TESTS_FOUND_RE = /(?:No test files found|No tests found in suite|No test suite found)/i;
const COMPILE_ERROR_RE =
  /(?:(?:^|[\r\n])\s*(?:FAIL\b.*|Error:\s*)?SyntaxError\b|\bSyntaxError\s*:|Transform failed|\bTSError\b|\bTS\d{4}:|Failed to parse source|\bERR_MODULE_NOT_FOUND\b|Cannot find module|Cannot find package|Failed to load url\b)/;
const RUNTIME_CRASH_RE =
  /(?:(?:^|[\r\n])\s*(?:[×✕✖]\s*)?(?:Uncaught\s+)?(ReferenceError|TypeError|URIError|EvalError|InternalError)\b|\b(ReferenceError|TypeError|URIError|EvalError|InternalError)\s*:|\b(ERR_UNHANDLED_REJECTION|ERR_UNKNOWN_FILE_EXTENSION|ERR_INVALID_MODULE_SPECIFIER|ERR_REQUIRE_ESM|ENOMEM|EMFILE|EACCES|ENOENT)\b|FATAL ERROR|Allocation failed|Segmentation fault|Vitest caught \d+ unhandled error|Unhandled (?:Rejection|Error))/;
const ASSERTION_EVIDENCE_RE = /(?:\bAssertionError\b|\bERR_ASSERTION\b|\bAssertion failed\b)/;
const VITEST_FAIL_HEADER_RE = /(?:^|[\r\n])\s*FAIL\s+\S+/;
const VITEST_FAIL_DETAIL_RE =
  /(?:(?:^|[\r\n])\s*(?:Tests\s+\d+\s+failed|Test Files\s+\d+\s+failed)|(?:^|[\r\n])\s*-\s+Expected\b|(?:^|[\r\n])\s*Expected:\s)/;
const SANDBOX_READONLY_LINKS = [
  'node_modules', 'package.json', 'tsconfig.json', 'tsconfig.typecheck.json',
  'vitest.config.ts', 'AGENTS.md', 'evaluation', 'docs', 'dist',
];

function shiftNumeric(value, originalText, ratio) {
  const isInt = !originalText.includes('.') && !/e/i.test(originalText);
  let next = value * (1 + ratio);
  if (isInt) {
    const rounded = Math.round(next);
    next = rounded === value ? value + (ratio > 0 ? 1 : -1) : rounded;
    return String(Math.round(next));
  }
  if (Math.abs(next - value) < 1e-6) next = value + (ratio > 0 ? 0.1 : -0.1);
  return String(Math.round(next * 10000) / 10000);
}

function isSimpleExemptionBranch(stmt) {
  if (ts.isReturnStatement(stmt)) {
    if (!stmt.expression) return true;
    const e = stmt.expression;
    return (
      e.kind === ts.SyntaxKind.NullKeyword ||
      e.kind === ts.SyntaxKind.FalseKeyword ||
      e.kind === ts.SyntaxKind.TrueKeyword ||
      ts.isNumericLiteral(e) ||
      ts.isObjectLiteralExpression(e) ||
      (ts.isIdentifier(e) && e.text === 'undefined') ||
      (ts.isArrayLiteralExpression(e) && e.elements.length === 0)
    );
  }
  if (ts.isContinueStatement(stmt)) return true;
  return ts.isBlock(stmt) && stmt.statements.length === 1 && isSimpleExemptionBranch(stmt.statements[0]);
}

function hasDeltaIdentifier(node) {
  let matched = false;
  const walk = (n) => {
    if (matched) return;
    if (ts.isIdentifier(n) && DELTA_IDENT_RE.test(n.text)) { matched = true; return; }
    ts.forEachChild(n, walk);
  };
  walk(node);
  return matched;
}

export function collectMutants(sourceText, filePath = 'target.ts', allowedKinds = VALID_KINDS) {
  const sf = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true);
  const mutants = [];
  const seenSpan = new Set();

  const add = (kind, direction, node, replacement, description) => {
    if (!allowedKinds.has(kind)) return;
    const start = node.getStart(sf);
    const end = node.getEnd();
    const original = sourceText.slice(start, end);
    if (original === replacement) return;
    const dedupe = `${kind}:${direction}:${start}:${end}:${replacement}`;
    if (seenSpan.has(dedupe)) return;
    seenSpan.add(dedupe);
    const { line, character } = sf.getLineAndCharacterOfPosition(start);
    mutants.push({
      id: `M-${String(mutants.length + 1).padStart(3, '0')}`,
      kind, direction, line: line + 1, column: character + 1, start, end, original, replacement, description,
    });
  };

  const flips = new Map([
    [ts.SyntaxKind.LessThanToken, ['<=', 'looser']],
    [ts.SyntaxKind.LessThanEqualsToken, ['<', 'stricter']],
    [ts.SyntaxKind.GreaterThanToken, ['>=', 'looser']],
    [ts.SyntaxKind.GreaterThanEqualsToken, ['>', 'stricter']],
  ]);

  const visit = (node) => {
    if (
      ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) &&
      THRESH_NAME_RE.test(node.name.text) && node.initializer && ts.isNumericLiteral(node.initializer)
    ) {
      const val = Number(node.initializer.text);
      if (Number.isFinite(val) && val > 0) {
        const isMin = MIN_THRESH_NAME_RE.test(node.name.text);
        const up = shiftNumeric(val, node.initializer.text, +0.1);
        const down = shiftNumeric(val, node.initializer.text, -0.1);
        add('MUT-THRESH', isMin ? 'stricter' : 'looser', node.initializer, up, `shift ${node.name.text} +10% (${val}->${up})`);
        if (Number(down) > 0) {
          add('MUT-THRESH', isMin ? 'looser' : 'stricter', node.initializer, down, `shift ${node.name.text} -10% (${val}->${down})`);
        }
      }
    }

    if (ts.isBinaryExpression(node)) {
      const opKind = node.operatorToken.kind;
      const flip = flips.get(opKind);
      if (flip && !(ts.isForStatement(node.parent) && node.parent.condition === node)) {
        add('MUT-THRESH', flip[1], node.operatorToken, flip[0], `flip ${node.operatorToken.getText(sf)}->${flip[0]}`);
        if (ts.isNumericLiteral(node.right)) {
          const val = Number(node.right.text);
          if (Number.isFinite(val) && val > 0 && !(val === 1 && /length/.test(node.left.getText(sf)))) {
            const isUpper = opKind === ts.SyntaxKind.LessThanToken || opKind === ts.SyntaxKind.LessThanEqualsToken;
            const up = shiftNumeric(val, node.right.text, +0.1);
            const down = shiftNumeric(val, node.right.text, -0.1);
            add('MUT-THRESH', isUpper ? 'looser' : 'stricter', node.right, up, `shift RHS +10% (${val}->${up})`);
            if (Number(down) >= 0) {
              add('MUT-THRESH', isUpper ? 'stricter' : 'looser', node.right, down, `shift RHS -10% (${val}->${down})`);
            }
          }
        }
      }

      if (
        opKind === ts.SyntaxKind.MinusToken && hasDeltaIdentifier(node) &&
        !ts.isForStatement(node.parent) && !/\.length\s*-\s*1$/.test(node.getText(sf))
      ) {
        add('MUT-SIGN', 'negate', node, `(-(${node.getText(sf)}))`, `flip sign of ${node.getText(sf)}`);
      }

      if (
        opKind === ts.SyntaxKind.EqualsToken && node.right.kind === ts.SyntaxKind.TrueKeyword &&
        TRUNC_NAME_RE.test(node.left.getText(sf))
      ) {
        add('MUT-TRUNC', 'disable', node.right, 'false', `force ${node.left.getText(sf)} = false`);
      }
    }

    if (
      ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken &&
      !ts.isNumericLiteral(node.operand)
    ) {
      add('MUT-SIGN', 'negate', node, `(+${node.operand.getText(sf)})`, `flip unary ${node.getText(sf)}`);
    }

    if (ts.isIfStatement(node) && !node.elseStatement && isSimpleExemptionBranch(node.thenStatement)) {
      add('MUT-EXEMPT', 'remove-guard', node.expression, 'false', `disable guard if (${node.expression.getText(sf)})`);
    }

    if (
      ts.isPropertyAssignment(node) && TRUNC_NAME_RE.test(node.name.getText(sf)) &&
      node.initializer.kind !== ts.SyntaxKind.FalseKeyword
    ) {
      add('MUT-TRUNC', 'disable', node.initializer, 'false', `force ${node.name.getText(sf)}: false`);
    }
    if (
      ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && TRUNC_NAME_RE.test(node.name.text) &&
      node.initializer && node.initializer.kind !== ts.SyntaxKind.FalseKeyword
    ) {
      add('MUT-TRUNC', 'disable', node.initializer, 'false', `force ${node.name.text} = false`);
    }

    ts.forEachChild(node, visit);
  };

  visit(sf);
  return mutants;
}

export function applyMutant(sourceText, mutant) {
  return sourceText.slice(0, mutant.start) + mutant.replacement + sourceText.slice(mutant.end);
}

function createIncrementalTypeChecker(sandboxRoot, sandboxTarget, targetInsideRepo) {
  const normTarget = resolve(sandboxTarget);
  let compilerOptions;
  let rootNames;

  if (targetInsideRepo && existsSync(join(sandboxRoot, 'tsconfig.json'))) {
    const cfg = ts.readConfigFile(join(sandboxRoot, 'tsconfig.json'), ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(cfg.config, ts.sys, sandboxRoot);
    compilerOptions = { ...parsed.options, noEmit: true, skipLibCheck: true };
    rootNames = parsed.fileNames.includes(normTarget) ? parsed.fileNames : [...parsed.fileNames, normTarget];
  } else {
    compilerOptions = {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      strict: true,
      noEmit: true,
      skipLibCheck: true,
    };
    rootNames = [normTarget];
  }

  const baseHost = ts.createCompilerHost(compilerOptions, true);
  const sfCache = new Map();
  let currentTargetSource = null;
  let prevProgram;

  const host = {
    ...baseHost,
    getCurrentDirectory: () => sandboxRoot,
    getSourceFile(fileName, languageVersion, onError, shouldCreate) {
      const resolved = resolve(fileName);
      if (resolved === normTarget && currentTargetSource !== null) {
        return ts.createSourceFile(fileName, currentTargetSource, languageVersion, true);
      }
      const key = `${resolved}:${languageVersion}`;
      if (sfCache.has(key)) return sfCache.get(key);
      const sf = baseHost.getSourceFile(fileName, languageVersion, onError, shouldCreate);
      if (sf) sfCache.set(key, sf);
      return sf;
    },
    readFile(fileName) {
      return resolve(fileName) === normTarget && currentTargetSource !== null
        ? currentTargetSource
        : baseHost.readFile(fileName);
    },
  };

  return (sourceText) => {
    currentTargetSource = sourceText;
    const program = ts.createProgram(rootNames, compilerOptions, host, prevProgram);
    prevProgram = program;
    const targetSf = program.getSourceFile(normTarget);
    if (!targetSf) return [{ code: 'TS0000', message: `Missing source file ${normTarget}` }];
    return ts
      .getPreEmitDiagnostics(program, targetSf)
      .filter((d) => d.category === ts.DiagnosticCategory.Error)
      .map((d) => ({ code: `TS${d.code}`, message: ts.flattenDiagnosticMessageText(d.messageText, ' ') }));
  };
}

const VITEST_FILE_RE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

function collectPureNodeTestsInDir(absDir, out = []) {
  const entries = readdirSync(absDir, { withFileTypes: true }).sort((a, b) => compareAscii(a.name, b.name));
  for (const entry of entries) {
    const full = join(absDir, entry.name);
    if (entry.isDirectory()) {
      collectPureNodeTestsInDir(full, out);
    } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
      const realFull = realpathSync(full);
      const rel = normalizeRelPath(relative(REPO_ROOT, realFull));
      if (!isChromiumTestFile(rel)) out.push(realFull);
    }
  }
  return out;
}

export function resolveTestTargets(rawTest) {
  const rawList = Array.isArray(rawTest)
    ? rawTest.flatMap((item) => String(item).split(','))
    : String(rawTest).split(',');
  const entries = rawList.map((s) => s.trim()).filter(Boolean);
  if (entries.length === 0) throw new Error('--test must specify at least one test file or directory');
  const resolved = [];
  const seen = new Set();
  const pushUnique = (p) => { if (!seen.has(p)) { seen.add(p); resolved.push(p); } };
  for (const entry of entries) {
    const abs = realpathSync(resolve(entry));
    if (statSync(abs).isDirectory()) {
      const found = collectPureNodeTestsInDir(abs);
      if (found.length === 0) throw new Error(`No pure-Node *.test.ts files found in directory: ${entry}`);
      for (const f of found) pushUnique(f);
    } else pushUnique(abs);
  }
  return resolved;
}

function findCommonAncestorDir(paths) {
  const partsList = paths.map((p) => resolve(p).split(sep));
  let commonLen = partsList[0].length;
  for (let i = 1; i < partsList.length; i++) {
    let j = 0;
    while (j < commonLen && j < partsList[i].length && partsList[0][j] === partsList[i][j]) j++;
    commonLen = j;
  }
  return partsList[0].slice(0, commonLen).join(sep) || sep;
}

function nonAssertionLines(text) {
  return text.split(/\r?\n/)
    .filter((line) => !/^\s*(?:AssertionError\b|Expected:|Received:|[+-]\s)/.test(line))
    .join('\n');
}

function inspectVitestReport(report) {
  if (!report || typeof report !== 'object') return null;
  const testResults = Array.isArray(report.testResults) ? report.testResults : [];
  const failedCases = [];
  const failureTexts = [];
  for (const suite of testResults) {
    if (typeof suite?.message === 'string' && suite.message.trim()) failureTexts.push(suite.message);
    for (const item of Array.isArray(suite?.assertionResults) ? suite.assertionResults : []) {
      if (item?.status !== 'failed') continue;
      failedCases.push(item.fullName || item.title || suite?.name || 'unknown-test');
      if (Array.isArray(item.failureMessages)) failureTexts.push(...item.failureMessages.map(String));
    }
  }
  return {
    executed: Number(report.numTotalTests ?? 0),
    failed: Math.max(Number(report.numFailedTests ?? 0), failedCases.length),
    failedTest: failedCases[0] ?? null,
    failureText: failureTexts.join('\n'),
  };
}

export function classifyProcessOutcome(proc, options = {}) {
  const runner = options.runner ?? 'vitest';
  const exitCode = typeof proc?.status === 'number' ? proc.status : null;
  const signal = typeof proc?.signal === 'string' && proc.signal.length > 0 ? proc.signal : null;
  const errorCode = typeof proc?.error?.code === 'string' ? proc.error.code : null;
  const errorMessage = typeof proc?.error?.message === 'string' ? proc.error.message : '';
  const stdout = typeof proc?.stdout === 'string' ? proc.stdout : (proc?.stdout ? String(proc.stdout) : '');
  const stderr = typeof proc?.stderr === 'string' ? proc.stderr : (proc?.stderr ? String(proc.stderr) : '');
  const combined = `${stdout}\n${stderr}`.replace(ANSI_ESCAPE_RE, '').trim();
  const snippet = combined.slice(-400);
  const vitestInfo = inspectVitestReport(options.vitestReport);
  const res = (status, reason, outputSnippet, extra = {}) => ({ status, exitCode, signal: null, reason, outputSnippet, ...extra });

  if (errorCode === 'ETIMEDOUT' || signal === 'SIGTERM') {
    return res('timeout', errorCode === 'ETIMEDOUT' ? 'ETIMEDOUT' : 'SIGTERM', snippet || 'Test timed out', { signal });
  }
  if (proc?.error) {
    return res('invalid', errorCode ? `spawn-error:${errorCode}` : 'spawn-error', errorMessage || snippet || 'Process failed to spawn', { signal });
  }
  if (signal !== null) return res('invalid', `signal:${signal}`, snippet || `Process terminated by signal ${signal}`, { signal });
  if (exitCode === null) return res('invalid', 'missing-exit-code', snippet || 'Process exited without numeric status');
  if (exitCode === 0) {
    if (NO_TESTS_FOUND_RE.test(combined) || (vitestInfo && vitestInfo.executed === 0)) {
      return res('invalid', 'no-tests-executed', snippet || 'Test runner exited 0 with zero executed tests');
    }
    return res('survived', 'passed', '');
  }

  const evidenceText = vitestInfo?.failureText
    ? `${vitestInfo.failureText.replace(ANSI_ESCAPE_RE, '')}\n${combined}`.trim()
    : combined;
  if (NO_TESTS_FOUND_RE.test(combined)) return res('invalid', 'no-test-files-found', snippet);
  const crashScope = nonAssertionLines(evidenceText);
  if (COMPILE_ERROR_RE.test(crashScope)) return res('compile-error', 'compile-error', snippet);
  const crashMatch = RUNTIME_CRASH_RE.exec(crashScope);
  if (crashMatch) {
    const tag = crashMatch[1] || crashMatch[2] || crashMatch[3] || 'runner-crash';
    return res('invalid', `runtime-crash:${tag}`, snippet);
  }
  if (vitestInfo) {
    if (vitestInfo.executed === 0) return res('invalid', 'no-tests-executed', snippet);
    if (vitestInfo.failed > 0) {
      return res(
        'killed',
        ASSERTION_EVIDENCE_RE.test(evidenceText) ? 'vitest-assertion-failure' : 'vitest-test-failure',
        snippet.slice(-300),
        vitestInfo.failedTest ? { failedTest: vitestInfo.failedTest } : {},
      );
    }
    return res('invalid', 'vitest-no-failed-tests', snippet);
  }
  if (ASSERTION_EVIDENCE_RE.test(combined)) return res('killed', 'assertion-failure', snippet.slice(-300));
  if (runner !== 'node' && VITEST_FAIL_HEADER_RE.test(combined) && VITEST_FAIL_DETAIL_RE.test(combined)) {
    return res('killed', 'vitest-failure-output', snippet.slice(-300));
  }
  return res('invalid', 'missing-assertion-evidence', snippet || 'Non-zero exit without assertion failure evidence');
}

export function evaluateMutationReport(report) {
  if (!report || report.mode === 'dry-run') return { verdict: 'dry-run', exitCode: 0, reasons: [] };
  const total = Number(report.totalMutants ?? 0);
  const killed = Number(report.killed ?? 0);
  const survived = Number(report.survived ?? 0);
  const compileErrors = Number(report.compileErrors ?? 0);
  const timeouts = Number(report.timeouts ?? 0);
  const invalid = Number(report.invalid ?? 0);
  const behavioralCount = killed + survived;
  const reasons = [];
  if (total === 0) reasons.push('zero-executable-mutants');
  else if (behavioralCount === 0) reasons.push('no-effective-behavioral-mutants');
  if (timeouts > 0) reasons.push(`timeouts:${timeouts}`);
  if (invalid > 0) reasons.push(`invalid:${invalid}`);
  if (compileErrors > 0) reasons.push(`compile-errors:${compileErrors}`);
  if (survived > 0) reasons.push(`survived:${survived}`);
  if (total === 0 || behavioralCount === 0 || timeouts > 0 || invalid > 0 || compileErrors > 0) {
    return { verdict: 'incomplete', exitCode: 1, reasons };
  }
  return survived > 0 ? { verdict: 'failed', exitCode: 1, reasons } : { verdict: 'passed', exitCode: 0, reasons: [] };
}

function readJsonIfExists(filePath) {
  if (!existsSync(filePath)) return null;
  try { return JSON.parse(readFileSync(filePath, 'utf8')); } catch { return null; }
}

function runTestCommand(sandboxRoot, sandboxTests, timeoutMs) {
  const vitestFlags = sandboxTests.map((p) => VITEST_FILE_RE.test(p));
  const allVitest = vitestFlags.every(Boolean);
  if (vitestFlags.some(Boolean) && !allVitest) {
    throw new Error('Cannot mix Vitest test files and standalone Node scripts in --test');
  }
  const runEnv = { ...process.env, CI: '1', NO_COLOR: '1' };
  if (allVitest) {
    const relTestsPosix = sandboxTests.map((p) => relative(sandboxRoot, p).split('\\').join('/'));
    const reportPath = join(sandboxRoot, '.caliper-vitest-result.json');
    if (existsSync(reportPath)) unlinkSync(reportPath);
    const args = [
      'run', '--no-file-parallelism', '--bail', '1',
      '--reporter=default', '--reporter=json', `--outputFile.json=${reportPath}`,
      ...relTestsPosix,
    ];
    const proc = spawnSync(join(REPO_ROOT, 'node_modules/.bin/vitest'), args, {
      cwd: sandboxRoot, encoding: 'utf8', timeout: timeoutMs, env: runEnv,
    });
    const vitestReport = readJsonIfExists(reportPath);
    if (existsSync(reportPath)) { try { unlinkSync(reportPath); } catch { /* ignore */ } }
    return classifyProcessOutcome(proc, { runner: 'vitest', vitestReport });
  }
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  for (const testPathInSandbox of sandboxTests) {
    const args = nodeMajor >= 22 ? [testPathInSandbox] : ['--import', 'tsx', testPathInSandbox];
    const proc = spawnSync(process.execPath, args, {
      cwd: sandboxRoot, encoding: 'utf8', timeout: timeoutMs, env: runEnv,
    });
    const outcome = classifyProcessOutcome(proc, { runner: 'node' });
    if (outcome.status !== 'survived') return outcome;
  }
  return { status: 'survived', exitCode: 0, signal: null, reason: 'passed', outputSnippet: '' };
}

export function cleanupSandbox(sandboxRoot, createdLinks = []) {
  if (!sandboxRoot || !existsSync(sandboxRoot)) return;
  const unlinked = new Set();
  for (const linkPath of createdLinks) {
    try { if (lstatSync(linkPath).isSymbolicLink()) { unlinkSync(linkPath); unlinked.add(linkPath); } } catch { /* ignore */ }
  }
  try {
    for (const entry of readdirSync(sandboxRoot, { withFileTypes: true })) {
      const full = join(sandboxRoot, entry.name);
      if (!unlinked.has(full) && entry.isSymbolicLink()) { try { unlinkSync(full); } catch { /* ignore */ } }
    }
  } catch { /* ignore */ }
  rmSync(sandboxRoot, { recursive: true, force: true });
}

export function prepareSandbox(absTarget, absTests) {
  const sandbox = realpathSync(mkdtempSync(join(tmpdir(), 'caliper-mut-')));
  const createdLinks = [];
  const linkReadonly = (srcPath, dstPath) => {
    if (!existsSync(srcPath)) return;
    symlinkSync(srcPath, dstPath);
    createdLinks.push(dstPath);
  };
  try {
    const relTarget = relative(REPO_ROOT, absTarget);
    if (!relTarget.startsWith('..') && !isAbsolute(relTarget)) {
      for (const linkName of SANDBOX_READONLY_LINKS) linkReadonly(join(REPO_ROOT, linkName), join(sandbox, linkName));
      // Real copies of src/, scripts/, and test/ prevent symlink escape to REPO_ROOT and preserve
      // cross-directory test helpers, fixtures, vitest config imports, and scripts/link-browser.cjs.
      for (const dir of ['src', 'scripts', 'test']) cpSync(join(REPO_ROOT, dir), join(sandbox, dir), { recursive: true });
      const sandboxTests = absTests.map((absTest, idx) => {
        const relTest = relative(REPO_ROOT, absTest);
        if (!relTest.startsWith('..') && !isAbsolute(relTest)) return join(sandbox, relTest);
        const copied = join(sandbox, `mut-test-${idx}${extname(absTest) || '.mjs'}`);
        cpSync(absTest, copied);
        return copied;
      });
      return { sandbox, sandboxTarget: join(sandbox, relTarget), sandboxTests, targetInsideRepo: true, createdLinks };
    }
    linkReadonly(join(REPO_ROOT, 'node_modules'), join(sandbox, 'node_modules'));
    writeFileSync(join(sandbox, 'package.json'), '{"type":"module"}\n');
    const commonBase = findCommonAncestorDir([dirname(absTarget), ...absTests.map((p) => dirname(p))]);
    cpSync(commonBase, join(sandbox, 'work'), { recursive: true });
    return {
      sandbox, targetInsideRepo: false, createdLinks,
      sandboxTarget: join(sandbox, 'work', relative(commonBase, absTarget)),
      sandboxTests: absTests.map((absTest) => join(sandbox, 'work', relative(commonBase, absTest))),
    };
  } catch (err) {
    cleanupSandbox(sandbox, createdLinks);
    throw err;
  }
}

function finalizeExecuteReport(absTarget, absTests, sandboxPath, results) {
  const count = (st) => results.filter((r) => r.status === st).length;
  const killed = count('killed');
  const survived = count('survived');
  const compileErrors = count('compile-error');
  const timeouts = count('timeout');
  const invalid = count('invalid');
  const denom = killed + survived;
  const report = {
    mode: 'execute', target: absTarget,
    test: absTests.length === 1 ? absTests[0] : absTests.join(','), tests: absTests,
    totalMutants: results.length, killed, survived, compileErrors, timeouts, invalid,
    killRatePercent: denom > 0 ? Math.round((killed / denom) * 10000) / 100 : 0,
    sandboxCleaned: true, sandboxPath, results,
  };
  const { verdict, exitCode, reasons } = evaluateMutationReport(report);
  return { ...report, verdict, exitCode, reasons };
}

export function runMutationVerification(options) {
  const absTarget = realpathSync(resolve(options.target));
  const absTests = options.test ? resolveTestTargets(options.test) : [];
  const sourceText = readFileSync(absTarget, 'utf8');
  const allowedKinds = options.kinds?.length ? new Set(options.kinds) : VALID_KINDS;

  let mutants = collectMutants(sourceText, absTarget, allowedKinds);
  if (options.maxMutants > 0) mutants = mutants.slice(0, options.maxMutants);
  if (options.dryRun) {
    return {
      mode: 'dry-run', target: absTarget, totalMutants: mutants.length,
      byKind: Object.fromEntries([...VALID_KINDS].map((k) => [k, mutants.filter((m) => m.kind === k).length])),
      mutants,
    };
  }
  if (absTests.length === 0) throw new Error('--test <test-file[,...]> is required unless --dry-run is specified');
  if (mutants.length === 0) return finalizeExecuteReport(absTarget, absTests, '', []);

  const timeoutMs = options.timeoutMs ?? 30_000;
  const { sandbox, sandboxTarget, sandboxTests, targetInsideRepo, createdLinks } = prepareSandbox(absTarget, absTests);
  try {
    const checkTypes = createIncrementalTypeChecker(sandbox, sandboxTarget, targetInsideRepo);
    const baselineTypeErrors = checkTypes(sourceText);
    if (baselineTypeErrors.length > 0) {
      throw new Error(`Baseline TypeScript errors: ${baselineTypeErrors.map((d) => `${d.code} ${d.message}`).join('; ')}`);
    }
    const baseline = runTestCommand(sandbox, sandboxTests, timeoutMs);
    if (baseline.status !== 'survived') {
      throw new Error(
        `Baseline test failed before mutation (status=${baseline.status}, exit=${baseline.exitCode ?? 'null'}, reason=${baseline.reason ?? 'unknown'}): ${baseline.outputSnippet}`,
      );
    }

    const results = [];
    for (const mutant of mutants) {
      const base = {
        id: mutant.id, kind: mutant.kind, direction: mutant.direction, line: mutant.line,
        original: mutant.original, replacement: mutant.replacement, description: mutant.description,
      };
      const mutatedSource = applyMutant(sourceText, mutant);
      const typeErrors = checkTypes(mutatedSource);
      if (typeErrors.length > 0) {
        results.push({ ...base, status: 'compile-error', exitCode: null, diagnostic: `${typeErrors[0].code}: ${typeErrors[0].message}` });
        continue;
      }
      writeFileSync(sandboxTarget, mutatedSource, 'utf8');
      const outcome = runTestCommand(sandbox, sandboxTests, timeoutMs);
      results.push({
        ...base, status: outcome.status, exitCode: outcome.exitCode,
        ...(outcome.signal ? { signal: outcome.signal } : {}),
        ...(outcome.reason ? { reason: outcome.reason } : {}),
        ...(outcome.failedTest ? { failedTest: outcome.failedTest } : {}),
      });
    }
    writeFileSync(sandboxTarget, sourceText, 'utf8');
    return finalizeExecuteReport(absTarget, absTests, sandbox, results);
  } finally {
    cleanupSandbox(sandbox, createdLinks);
  }
}

function parseArgs(argv) {
  const out = { dryRun: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--target') out.target = argv[++i];
    else if (arg === '--test') out.test = argv[++i];
    else if (arg === '--dry-run') out.dryRun = true;
    else if (arg === '--json') out.json = true;
    else if (arg === '--max-mutants') out.maxMutants = Number(argv[++i]);
    else if (arg === '--timeout-ms') out.timeoutMs = Number(argv[++i]);
    else if (arg === '--kinds') out.kinds = String(argv[++i]).split(',').map((s) => s.trim()).filter(Boolean);
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/verify-mutations.mjs --target <src-file> [--test <path1[,path2...]>] [--dry-run] [--json] [--kinds ...] [--max-mutants N]');
      process.exit(0);
    } else throw new Error(`Unknown option: ${arg}`);
  }
  if (!out.target) throw new Error('--target <src-file> is required');
  return out;
}

function printTable(report) {
  if (report.mode === 'dry-run') {
    console.log(`Dry-run mutation scan: ${report.target} (${report.totalMutants} mutants)`);
    console.log('| ID | Kind | Direction | Line | Original -> Replacement |');
    console.log('| --- | --- | --- | ---: | --- |');
    for (const m of report.mutants) {
      console.log(`| ${m.id} | ${m.kind} | ${m.direction} | ${m.line} | \`${m.original}\` -> \`${m.replacement}\` |`);
    }
    return;
  }
  console.log(
    `Mutation verification [${report.verdict}]: killed=${report.killed}/${report.killed + report.survived} (${report.killRatePercent}%), survived=${report.survived}, compileErrors=${report.compileErrors}, timeouts=${report.timeouts}, invalid=${report.invalid}`,
  );
  if (report.verdict === 'incomplete' && report.reasons?.length) {
    console.log(`Incomplete reasons: ${report.reasons.join(', ')}`);
  }
  console.log('| ID | Kind | Direction | Line | Status | Exit | Description |');
  console.log('| --- | --- | --- | ---: | --- | ---: | --- |');
  for (const r of report.results) {
    console.log(`| ${r.id} | ${r.kind} | ${r.direction} | ${r.line} | ${r.status} | ${r.exitCode ?? '-'} | ${r.description} |`);
  }
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(__filename)) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const report = runMutationVerification(opts);
    const evaluation = evaluateMutationReport(report);
    if (opts.json) console.log(JSON.stringify(report, null, 2));
    else printTable(report);
    process.exitCode = evaluation.exitCode;
  } catch (err) {
    console.error('[verify-mutations] error:', err instanceof Error ? err.message : String(err));
    process.exitCode = 2;
  }
}
