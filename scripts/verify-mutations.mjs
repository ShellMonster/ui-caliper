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
  cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = realpathSync(resolve(dirname(__filename), '..'));
const VALID_KINDS = new Set(['MUT-THRESH', 'MUT-EXEMPT', 'MUT-SIGN', 'MUT-TRUNC']);
const THRESH_NAME_RE = /(?:TOL|MIN|MAX|THRESH|GAP|RATIO|PX|LIMIT|CAP|BUDGET|RADIUS|EPS|DIST|DELTA|BOUND|OFFSET)/i;
const MIN_THRESH_NAME_RE = /(?:^MIN_|_MIN(?:_|$)|FLOOR)/i;
const TRUNC_NAME_RE = /(?:truncat|budgetExceeded|overflow|exhausted)/i;
const DELTA_IDENT_RE = /(?:delta|offset|asym|diff|gap|shift|drift|margin|pad|inset|coord|top|bottom|left|right|mid)/i;
const COMPILE_ERROR_RE =
  /(?:SyntaxError|Transform failed|TSError|TS\d{4}:|Failed to parse source|ERR_MODULE_NOT_FOUND|Cannot find module)/;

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
const NON_NODE_TEST_RE = /\.(?:chromium|integration)\.test\.ts$/;
const TRACK_CHROMIUM_DIR_RE = /^test\/track[123]\/(?:integration|layers|reliability|ipc|layout|interfaces)\//;

function compareAscii(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function collectPureNodeTestsInDir(absDir, out = []) {
  const entries = readdirSync(absDir, { withFileTypes: true }).sort((a, b) => compareAscii(a.name, b.name));
  for (const entry of entries) {
    const full = join(absDir, entry.name);
    if (entry.isDirectory()) {
      collectPureNodeTestsInDir(full, out);
    } else if (entry.isFile() && entry.name.endsWith('.test.ts') && !NON_NODE_TEST_RE.test(entry.name)) {
      const rel = relative(REPO_ROOT, full).split(sep).join('/');
      if (!TRACK_CHROMIUM_DIR_RE.test(rel)) out.push(realpathSync(full));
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
  const pushUnique = (p) => {
    if (!seen.has(p)) {
      seen.add(p);
      resolved.push(p);
    }
  };
  for (const entry of entries) {
    const abs = realpathSync(resolve(entry));
    if (statSync(abs).isDirectory()) {
      const found = collectPureNodeTestsInDir(abs);
      if (found.length === 0) {
        throw new Error(`No pure-Node *.test.ts files found in directory: ${entry}`);
      }
      for (const f of found) pushUnique(f);
    } else {
      pushUnique(abs);
    }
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

function runTestCommand(sandboxRoot, sandboxTests, timeoutMs) {
  const vitestFlags = sandboxTests.map((p) => VITEST_FILE_RE.test(p));
  const allVitest = vitestFlags.every(Boolean);
  const anyVitest = vitestFlags.some(Boolean);
  if (anyVitest && !allVitest) {
    throw new Error('Cannot mix Vitest test files and standalone Node scripts in --test');
  }

  if (allVitest) {
    const relTestsPosix = sandboxTests.map((p) => relative(sandboxRoot, p).split('\\').join('/'));
    const cmd = join(REPO_ROOT, 'node_modules/.bin/vitest');
    const args = ['run', '--no-file-parallelism', '--bail', '1', ...relTestsPosix];
    const proc = spawnSync(cmd, args, {
      cwd: sandboxRoot, encoding: 'utf8', timeout: timeoutMs, env: { ...process.env, CI: '1' },
    });
    const combined = `${proc.stdout ?? ''}\n${proc.stderr ?? ''}`;
    if (proc.error && proc.error.code === 'ETIMEDOUT') {
      return { status: 'timeout', exitCode: null, outputSnippet: 'Test timed out' };
    }
    const exitCode = proc.status ?? 1;
    if (exitCode === 0) return { status: 'survived', exitCode: 0, outputSnippet: '' };
    if (COMPILE_ERROR_RE.test(combined) || /No test files found/i.test(combined)) {
      return { status: 'compile-error', exitCode, outputSnippet: combined.trim().slice(-400) };
    }
    return { status: 'killed', exitCode, outputSnippet: combined.trim().slice(-300) };
  }

  const nodeMajor = Number(process.versions.node.split('.')[0]);
  for (const testPathInSandbox of sandboxTests) {
    const args = nodeMajor >= 22 ? [testPathInSandbox] : ['--import', 'tsx', testPathInSandbox];
    const proc = spawnSync(process.execPath, args, {
      cwd: sandboxRoot, encoding: 'utf8', timeout: timeoutMs, env: { ...process.env, CI: '1' },
    });
    const combined = `${proc.stdout ?? ''}\n${proc.stderr ?? ''}`;
    if (proc.error && proc.error.code === 'ETIMEDOUT') {
      return { status: 'timeout', exitCode: null, outputSnippet: 'Test timed out' };
    }
    const exitCode = proc.status ?? 1;
    if (exitCode !== 0) {
      if (COMPILE_ERROR_RE.test(combined)) {
        return { status: 'compile-error', exitCode, outputSnippet: combined.trim().slice(-400) };
      }
      return { status: 'killed', exitCode, outputSnippet: combined.trim().slice(-300) };
    }
  }
  return { status: 'survived', exitCode: 0, outputSnippet: '' };
}

function prepareSandbox(absTarget, absTests) {
  const sandbox = realpathSync(mkdtempSync(join(tmpdir(), 'caliper-mut-')));
  const relTarget = relative(REPO_ROOT, absTarget);
  const targetInsideRepo = !relTarget.startsWith('..') && !isAbsolute(relTarget);

  if (targetInsideRepo) {
    for (const linkName of ['node_modules', 'package.json', 'tsconfig.json', 'tsconfig.typecheck.json', 'vitest.config.ts']) {
      const srcPath = join(REPO_ROOT, linkName);
      if (existsSync(srcPath)) symlinkSync(srcPath, join(sandbox, linkName));
    }
    // Real copies of src/, scripts/, and test/ prevent symlink escape to REPO_ROOT and preserve
    // cross-directory test helpers, fixtures, vitest config imports, and scripts/link-browser.cjs.
    cpSync(join(REPO_ROOT, 'src'), join(sandbox, 'src'), { recursive: true });
    cpSync(join(REPO_ROOT, 'scripts'), join(sandbox, 'scripts'), { recursive: true });
    cpSync(join(REPO_ROOT, 'test'), join(sandbox, 'test'), { recursive: true });

    const sandboxTests = absTests.map((absTest, idx) => {
      const relTest = relative(REPO_ROOT, absTest);
      const testInsideRepo = !relTest.startsWith('..') && !isAbsolute(relTest);
      if (testInsideRepo) return join(sandbox, relTest);
      const copied = join(sandbox, `mut-test-${idx}${extname(absTest) || '.mjs'}`);
      cpSync(absTest, copied);
      return copied;
    });
    return { sandbox, sandboxTarget: join(sandbox, relTarget), sandboxTests, targetInsideRepo: true };
  }

  symlinkSync(join(REPO_ROOT, 'node_modules'), join(sandbox, 'node_modules'));
  writeFileSync(join(sandbox, 'package.json'), '{"type":"module"}\n');
  const commonBase = findCommonAncestorDir([dirname(absTarget), ...absTests.map((p) => dirname(p))]);
  cpSync(commonBase, join(sandbox, 'work'), { recursive: true });
  return {
    sandbox,
    sandboxTarget: join(sandbox, 'work', relative(commonBase, absTarget)),
    sandboxTests: absTests.map((absTest) => join(sandbox, 'work', relative(commonBase, absTest))),
    targetInsideRepo: false,
  };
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
      mode: 'dry-run',
      target: absTarget,
      totalMutants: mutants.length,
      byKind: Object.fromEntries([...VALID_KINDS].map((k) => [k, mutants.filter((m) => m.kind === k).length])),
      mutants,
    };
  }
  if (absTests.length === 0) throw new Error('--test <test-file[,...]> is required unless --dry-run is specified');

  const timeoutMs = options.timeoutMs ?? 30_000;
  const { sandbox, sandboxTarget, sandboxTests, targetInsideRepo } = prepareSandbox(absTarget, absTests);
  try {
    const checkTypes = createIncrementalTypeChecker(sandbox, sandboxTarget, targetInsideRepo);
    const baselineTypeErrors = checkTypes(sourceText);
    if (baselineTypeErrors.length > 0) {
      throw new Error(`Baseline TypeScript errors: ${baselineTypeErrors.map((d) => `${d.code} ${d.message}`).join('; ')}`);
    }
    const baseline = runTestCommand(sandbox, sandboxTests, timeoutMs);
    if (baseline.exitCode !== 0) {
      throw new Error(`Baseline test failed before mutation (exit=${baseline.exitCode}): ${baseline.outputSnippet}`);
    }

    const results = [];
    for (const mutant of mutants) {
      const mutatedSource = applyMutant(sourceText, mutant);
      const typeErrors = checkTypes(mutatedSource);
      if (typeErrors.length > 0) {
        results.push({
          id: mutant.id, kind: mutant.kind, direction: mutant.direction, line: mutant.line,
          original: mutant.original, replacement: mutant.replacement, description: mutant.description,
          status: 'compile-error', exitCode: null, diagnostic: `${typeErrors[0].code}: ${typeErrors[0].message}`,
        });
        continue;
      }
      writeFileSync(sandboxTarget, mutatedSource, 'utf8');
      const outcome = runTestCommand(sandbox, sandboxTests, timeoutMs);
      results.push({
        id: mutant.id, kind: mutant.kind, direction: mutant.direction, line: mutant.line,
        original: mutant.original, replacement: mutant.replacement, description: mutant.description,
        status: outcome.status, exitCode: outcome.exitCode,
      });
    }
    writeFileSync(sandboxTarget, sourceText, 'utf8');

    const killed = results.filter((r) => r.status === 'killed').length;
    const survived = results.filter((r) => r.status === 'survived').length;
    const compileErrors = results.filter((r) => r.status === 'compile-error').length;
    const timeouts = results.filter((r) => r.status === 'timeout').length;
    const denom = killed + survived;
    return {
      mode: 'execute',
      target: absTarget,
      test: absTests.length === 1 ? absTests[0] : absTests.join(','),
      tests: absTests,
      totalMutants: results.length,
      killed,
      survived,
      compileErrors,
      timeouts,
      killRatePercent: denom > 0 ? Math.round((killed / denom) * 10000) / 100 : 0,
      sandboxCleaned: true,
      sandboxPath: sandbox,
      results,
    };
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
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
  console.log(`Mutation verification: killed=${report.killed}/${report.killed + report.survived} (${report.killRatePercent}%), compileErrors=${report.compileErrors}, timeouts=${report.timeouts}`);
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
    if (opts.json) console.log(JSON.stringify(report, null, 2));
    else printTable(report);
    if (report.mode === 'execute' && (report.survived > 0 || report.compileErrors > 0)) process.exitCode = 1;
  } catch (err) {
    console.error('[verify-mutations] error:', err instanceof Error ? err.message : String(err));
    process.exitCode = 2;
  }
}
