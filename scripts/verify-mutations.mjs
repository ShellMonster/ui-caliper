#!/usr/bin/env node
/**
 * Zero-new-dependency TypeScript AST domain-semantic mutation verifier.
 *
 * Uses the existing `typescript` compiler API to generate bidirectional domain mutants:
 * - MUT-THRESH: ±10% looser/stricter numeric thresholds & `<` <-> `<=` / `>` <-> `>=` flips
 * - MUT-EXEMPT: disables false-positive exemption early returns (`if (cond) return ...`)
 * - MUT-SIGN:   flips sign on unary negations / signed delta subtractions
 * - MUT-TRUNC:  forces truncation/budget flags (`truncated = true` / `truncated: true`) to `false`
 *
 * Executes every mutant in an isolated `/tmp` sandbox and distinguishes true behavioral kills
 * (test assertion failure, exit code != 0 without compile/syntax errors) from compile errors.
 */

import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..');
const VALID_KINDS = new Set(['MUT-THRESH', 'MUT-EXEMPT', 'MUT-SIGN', 'MUT-TRUNC']);
const THRESH_NAME_RE =
  /(?:TOL|MIN|MAX|THRESH|GAP|RATIO|PX|LIMIT|CAP|BUDGET|RADIUS|EPS|DIST|DELTA|BOUND|OFFSET)/i;
const TRUNC_NAME_RE = /(?:truncat|budgetExceeded|overflow|exhausted)/i;
const DELTA_IDENT_RE = /(?:delta|offset|asym|diff|gap|shift|drift|margin|pad|inset|coord|top|bottom|left|right|mid)/i;
const COMPILE_ERROR_RE =
  /(?:SyntaxError|Transform failed|TSError|TS\d{4}:|Failed to parse source|ERR_MODULE_NOT_FOUND|Cannot find module)/;

function formatNumber(n, originalText) {
  const isInt = !originalText.includes('.') && !/e/i.test(originalText);
  if (isInt) {
    return String(Math.round(n));
  }
  return String(Math.round(n * 10000) / 10000);
}

function shiftNumeric(value, originalText, ratio) {
  const isInt = !originalText.includes('.') && !/e/i.test(originalText);
  let next = value * (1 + ratio);
  if (isInt) {
    const rounded = Math.round(next);
    next = rounded === value ? value + (ratio > 0 ? 1 : -1) : rounded;
  } else if (Math.abs(next - value) < 1e-6) {
    next = value + (ratio > 0 ? 0.1 : -0.1);
  }
  return formatNumber(next, originalText);
}

function isSimpleExemptionBranch(stmt) {
  if (ts.isReturnStatement(stmt)) {
    if (!stmt.expression) return true;
    const e = stmt.expression;
    if (
      e.kind === ts.SyntaxKind.NullKeyword ||
      e.kind === ts.SyntaxKind.FalseKeyword ||
      e.kind === ts.SyntaxKind.TrueKeyword ||
      ts.isNumericLiteral(e) ||
      ts.isObjectLiteralExpression(e) ||
      (ts.isIdentifier(e) && e.text === 'undefined') ||
      (ts.isArrayLiteralExpression(e) && e.elements.length === 0)
    ) {
      return true;
    }
    return false;
  }
  if (ts.isContinueStatement(stmt)) return true;
  if (ts.isBlock(stmt) && stmt.statements.length === 1) {
    return isSimpleExemptionBranch(stmt.statements[0]);
  }
  return false;
}

function hasDeltaIdentifier(node) {
  let matched = false;
  const walk = (n) => {
    if (matched) return;
    if (ts.isIdentifier(n) && DELTA_IDENT_RE.test(n.text)) {
      matched = true;
      return;
    }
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
      kind,
      direction,
      line: line + 1,
      column: character + 1,
      start,
      end,
      original,
      replacement,
      description,
    });
  };

  const visit = (node) => {
    // 1. MUT-THRESH: threshold constants (`const MIN_GAP = 8`)
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      THRESH_NAME_RE.test(node.name.text) &&
      node.initializer &&
      ts.isNumericLiteral(node.initializer)
    ) {
      const val = Number(node.initializer.text);
      if (Number.isFinite(val) && val > 0) {
        const up = shiftNumeric(val, node.initializer.text, +0.1);
        const down = shiftNumeric(val, node.initializer.text, -0.1);
        add('MUT-THRESH', 'looser', node.initializer, up, `raise threshold ${node.name.text} by +10% (${val} -> ${up})`);
        if (Number(down) > 0) {
          add('MUT-THRESH', 'stricter', node.initializer, down, `tighten threshold ${node.name.text} by -10% (${val} -> ${down})`);
        }
      }
    }

    // 2. MUT-THRESH: relational comparisons (`<`, `<=`, `>`, `>=`)
    if (ts.isBinaryExpression(node)) {
      const opKind = node.operatorToken.kind;
      const flips = new Map([
        [ts.SyntaxKind.LessThanToken, ['<=', 'looser']],
        [ts.SyntaxKind.LessThanEqualsToken, ['<', 'stricter']],
        [ts.SyntaxKind.GreaterThanToken, ['>=', 'looser']],
        [ts.SyntaxKind.GreaterThanEqualsToken, ['>', 'stricter']],
      ]);
      const flip = flips.get(opKind);
      if (flip) {
        // Avoid trivial loop counter `i < arr.length`
        const inForCond = ts.isForStatement(node.parent) && node.parent.condition === node;
        if (!inForCond) {
          add(
            'MUT-THRESH',
            flip[1],
            node.operatorToken,
            flip[0],
            `flip boundary operator ${node.operatorToken.getText(sf)} -> ${flip[0]}`,
          );
          if (ts.isNumericLiteral(node.right)) {
            const val = Number(node.right.text);
            if (Number.isFinite(val) && val > 0 && !(val === 1 && /length/.test(node.left.getText(sf)))) {
              const isUpper =
                opKind === ts.SyntaxKind.LessThanToken ||
                opKind === ts.SyntaxKind.LessThanEqualsToken;
              const up = shiftNumeric(val, node.right.text, +0.1);
              const down = shiftNumeric(val, node.right.text, -0.1);
              add(
                'MUT-THRESH',
                isUpper ? 'looser' : 'stricter',
                node.right,
                up,
                `shift comparison RHS +10% (${val} -> ${up})`,
              );
              if (Number(down) >= 0) {
                add(
                  'MUT-THRESH',
                  isUpper ? 'stricter' : 'looser',
                  node.right,
                  down,
                  `shift comparison RHS -10% (${val} -> ${down})`,
                );
              }
            }
          }
        }
      }

      // 3. MUT-SIGN: delta subtraction `a - b` -> `-(a - b)`
      if (
        opKind === ts.SyntaxKind.MinusToken &&
        hasDeltaIdentifier(node) &&
        !ts.isForStatement(node.parent) &&
        !/\.length\s*-\s*1$/.test(node.getText(sf))
      ) {
        add('MUT-SIGN', 'negate', node, `(-(${node.getText(sf)}))`, `flip sign of delta expression ${node.getText(sf)}`);
      }

      // 4. MUT-TRUNC: assignment `truncated = true` -> `truncated = false`
      if (
        opKind === ts.SyntaxKind.EqualsToken &&
        node.right.kind === ts.SyntaxKind.TrueKeyword &&
        TRUNC_NAME_RE.test(node.left.getText(sf))
      ) {
        add('MUT-TRUNC', 'disable', node.right, 'false', `force ${node.left.getText(sf)} = false`);
      }
    }

    // 5. MUT-SIGN: unary minus `-expr` -> `+(expr)` (excluding negative numeric literal `-1` in comparators)
    if (
      ts.isPrefixUnaryExpression(node) &&
      node.operator === ts.SyntaxKind.MinusToken &&
      !ts.isNumericLiteral(node.operand)
    ) {
      add('MUT-SIGN', 'negate', node, `(+${node.operand.getText(sf)})`, `flip unary negation ${node.getText(sf)}`);
    }

    // 6. MUT-EXEMPT: disable early-return exemption guard `if (cond) return ...`
    if (ts.isIfStatement(node) && !node.elseStatement && isSimpleExemptionBranch(node.thenStatement)) {
      add(
        'MUT-EXEMPT',
        'remove-guard',
        node.expression,
        'false',
        `disable early-return exemption if (${node.expression.getText(sf)})`,
      );
    }

    // 7. MUT-TRUNC: object literal `truncated: true` or `let truncated = <expr>`
    if (
      ts.isPropertyAssignment(node) &&
      TRUNC_NAME_RE.test(node.name.getText(sf)) &&
      node.initializer.kind !== ts.SyntaxKind.FalseKeyword
    ) {
      add(
        'MUT-TRUNC',
        'disable',
        node.initializer,
        'false',
        `force property ${node.name.getText(sf)}: false`,
      );
    }
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      TRUNC_NAME_RE.test(node.name.text) &&
      node.initializer &&
      node.initializer.kind !== ts.SyntaxKind.FalseKeyword
    ) {
      add(
        'MUT-TRUNC',
        'disable',
        node.initializer,
        'false',
        `force ${node.name.text} initializer to false`,
      );
    }

    ts.forEachChild(node, visit);
  };

  visit(sf);
  return mutants;
}

export function applyMutant(sourceText, mutant) {
  return sourceText.slice(0, mutant.start) + mutant.replacement + sourceText.slice(mutant.end);
}

function hasSyntaxDiagnostic(sourceText, filePath) {
  const result = ts.transpileModule(sourceText, {
    fileName: filePath,
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.NodeNext,
    },
  });
  return Boolean(result.diagnostics && result.diagnostics.some((d) => d.category === ts.DiagnosticCategory.Error));
}

function runTestCommand(sandboxRoot, testPathInSandbox, timeoutMs) {
  const isVitest = /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(testPathInSandbox);
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  const cmd = isVitest ? join(REPO_ROOT, 'node_modules/.bin/vitest') : process.execPath;
  const args = isVitest
    ? ['run', '--no-file-parallelism', testPathInSandbox]
    : nodeMajor >= 22
      ? [testPathInSandbox]
      : ['--import', 'tsx', testPathInSandbox];

  const proc = spawnSync(cmd, args, {
    cwd: sandboxRoot,
    encoding: 'utf8',
    timeout: timeoutMs,
    env: { ...process.env, CI: '1' },
  });
  const combined = `${proc.stdout ?? ''}\n${proc.stderr ?? ''}`;
  if (proc.error && proc.error.code === 'ETIMEDOUT') {
    return { status: 'timeout', exitCode: null, outputSnippet: 'Test timed out' };
  }
  const exitCode = proc.status ?? 1;
  if (exitCode === 0) {
    return { status: 'survived', exitCode: 0, outputSnippet: '' };
  }
  if (COMPILE_ERROR_RE.test(combined)) {
    return {
      status: 'compile-error',
      exitCode,
      outputSnippet: combined.trim().slice(-400),
    };
  }
  return {
    status: 'killed',
    exitCode,
    outputSnippet: combined.trim().slice(-300),
  };
}

function prepareSandbox(absTarget, absTest) {
  const sandbox = mkdtempSync(join(tmpdir(), 'caliper-mut-'));
  const relTarget = relative(REPO_ROOT, absTarget);
  const targetInsideRepo = !relTarget.startsWith('..') && !isAbsolute(relTarget);

  if (targetInsideRepo) {
    for (const linkName of [
      'node_modules',
      'package.json',
      'tsconfig.json',
      'tsconfig.typecheck.json',
      'vitest.config.ts',
      'scripts',
    ]) {
      const srcPath = join(REPO_ROOT, linkName);
      if (existsSync(srcPath)) symlinkSync(srcPath, join(sandbox, linkName));
    }
    cpSync(join(REPO_ROOT, 'src'), join(sandbox, 'src'), { recursive: true });
    const relTest = relative(REPO_ROOT, absTest);
    const testInsideRepo = !relTest.startsWith('..') && !isAbsolute(relTest);
    const sandboxTest = testInsideRepo ? join(sandbox, relTest) : join(sandbox, 'mut-test.mjs');
    mkdirSync(dirname(sandboxTest), { recursive: true });
    if (testInsideRepo) {
      cpSync(dirname(absTest), dirname(sandboxTest), { recursive: true });
    } else {
      cpSync(absTest, sandboxTest);
    }
    return {
      sandbox,
      sandboxTarget: join(sandbox, relTarget),
      sandboxTest,
    };
  }

  // External standalone target & test (used by self-check mini targets)
  symlinkSync(join(REPO_ROOT, 'node_modules'), join(sandbox, 'node_modules'));
  writeFileSync(join(sandbox, 'package.json'), '{"type":"module"}\n');
  const commonBase = dirname(absTarget);
  cpSync(commonBase, join(sandbox, 'work'), { recursive: true });
  return {
    sandbox,
    sandboxTarget: join(sandbox, 'work', relative(commonBase, absTarget)),
    sandboxTest: join(sandbox, 'work', relative(commonBase, absTest)),
  };
}

export function runMutationVerification(options) {
  const absTarget = resolve(options.target);
  const absTest = options.test ? resolve(options.test) : undefined;
  const sourceText = readFileSync(absTarget, 'utf8');
  const allowedKinds =
    options.kinds && options.kinds.length > 0 ? new Set(options.kinds) : VALID_KINDS;

  let mutants = collectMutants(sourceText, absTarget, allowedKinds);
  if (options.maxMutants && options.maxMutants > 0) {
    mutants = mutants.slice(0, options.maxMutants);
  }

  if (options.dryRun) {
    return {
      mode: 'dry-run',
      target: absTarget,
      totalMutants: mutants.length,
      byKind: Object.fromEntries(
        [...VALID_KINDS].map((k) => [k, mutants.filter((m) => m.kind === k).length]),
      ),
      mutants,
    };
  }

  if (!absTest) {
    throw new Error('--test <test-file> is required unless --dry-run is specified');
  }

  const timeoutMs = options.timeoutMs ?? 30_000;
  const { sandbox, sandboxTarget, sandboxTest } = prepareSandbox(absTarget, absTest);
  try {
    const baseline = runTestCommand(sandbox, sandboxTest, timeoutMs);
    if (baseline.exitCode !== 0) {
      throw new Error(
        `Baseline test failed before mutation (exit=${baseline.exitCode}): ${baseline.outputSnippet}`,
      );
    }

    const results = [];
    for (const mutant of mutants) {
      const mutatedSource = applyMutant(sourceText, mutant);
      if (hasSyntaxDiagnostic(mutatedSource, sandboxTarget)) {
        results.push({ ...mutant, status: 'compile-error', exitCode: null });
        continue;
      }
      writeFileSync(sandboxTarget, mutatedSource, 'utf8');
      const outcome = runTestCommand(sandbox, sandboxTest, timeoutMs);
      results.push({
        id: mutant.id,
        kind: mutant.kind,
        direction: mutant.direction,
        line: mutant.line,
        original: mutant.original,
        replacement: mutant.replacement,
        description: mutant.description,
        status: outcome.status,
        exitCode: outcome.exitCode,
      });
    }
    writeFileSync(sandboxTarget, sourceText, 'utf8');

    const killed = results.filter((r) => r.status === 'killed').length;
    const survived = results.filter((r) => r.status === 'survived').length;
    const compileErrors = results.filter((r) => r.status === 'compile-error').length;
    const timeouts = results.filter((r) => r.status === 'timeout').length;
    const scoreDenominator = killed + survived;
    const killRate = scoreDenominator > 0 ? Math.round((killed / scoreDenominator) * 10000) / 100 : 0;

    return {
      mode: 'execute',
      target: absTarget,
      test: absTest,
      totalMutants: results.length,
      killed,
      survived,
      compileErrors,
      timeouts,
      killRatePercent: killRate,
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
      console.log(
        'Usage: node scripts/verify-mutations.mjs --target <src-file> [--test <test-file>] [--dry-run] [--json] [--kinds MUT-THRESH,MUT-EXEMPT,MUT-SIGN,MUT-TRUNC] [--max-mutants N]',
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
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
    `Mutation verification: killed=${report.killed}/${report.killed + report.survived} (${report.killRatePercent}%), compileErrors=${report.compileErrors}, timeouts=${report.timeouts}`,
  );
  console.log('| ID | Kind | Direction | Line | Status | Exit | Description |');
  console.log('| --- | --- | --- | ---: | --- | ---: | --- |');
  for (const r of report.results) {
    console.log(
      `| ${r.id} | ${r.kind} | ${r.direction} | ${r.line} | ${r.status} | ${r.exitCode ?? '-'} | ${r.description} |`,
    );
  }
}

if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const report = runMutationVerification(opts);
    if (opts.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      printTable(report);
    }
    if (report.mode === 'execute' && (report.survived > 0 || report.compileErrors > 0)) {
      process.exitCode = 1;
    }
  } catch (err) {
    console.error('[verify-mutations] error:', err instanceof Error ? err.message : String(err));
    process.exitCode = 2;
  }
}
