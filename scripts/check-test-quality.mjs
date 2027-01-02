#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { compareAscii, isChromiumTestFile, normalizeRelPath } from './lib/shard-weights.mjs';

export const QUALITY_RULES = Object.freeze([
  'NO_SKIP_OR_ONLY',
  'NO_HARD_SLEEP',
  'NO_CONDITIONAL_ASSERT',
  'NO_HOLLOW_TEST',
  'NO_LARGE_SNAPSHOT',
  'NO_UNROUTED_CHROMIUM_LAUNCH',
  'NEW_TEST_MAX_550_LINES',
]);

export const MAX_NEW_TEST_LINES = 550;

/** Frozen whitelist for the single legacy file using `it.runIf(process.platform !== 'win32')`. */
export const LEGACY_RUNIF_WHITELIST = Object.freeze(
  new Set(['test/astra-a4-web-reliability-mcp.test.ts']),
);

const STRICT_TEST_DOMAIN_RE =
  /^(?:test\/(?:kit|matrix|properties|contracts|optics-gt)\/|evaluation\/real-corpus\/)/;
const STRICT_FILE_SUFFIX_RE = /\.chromium\.test\.ts$/;
const TEST_FILE_RE = /\.test\.ts$/;
const BROWSER_POOL_IMPORT_RE = /(?:^|\/)browser-pool(?:\/.*|\.[cm]?[jt]s)?$/;
const PLAYWRIGHT_LAUNCH_METHODS = new Set(['launch', 'launchPersistentContext', 'launchServer']);
const SUITE_ROOTS = new Set(['it', 'test', 'describe', 'suite']);
const FORBIDDEN_MODIFIERS = new Set(['skip', 'only', 'todo', 'skipIf']);
const WEAK_ASSERT_MATCHERS = new Set(['toBeDefined', 'toBeTruthy']);

export function countLines(text) {
  if (text.length === 0) return 0;
  return text.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n|\r|\n/).length;
}

export function isStrictTestDomain(relPath) {
  const p = normalizeRelPath(relPath);
  return STRICT_TEST_DOMAIN_RE.test(p) || STRICT_FILE_SUFFIX_RE.test(p);
}

const lineOf = (sf, node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

function unwrapExpr(expr) {
  let cur = expr;
  while (
    cur &&
    (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) ||
      ts.isSatisfiesExpression(cur) || ts.isTypeAssertionExpression(cur) ||
      ts.isNonNullExpression(cur))
  ) {
    cur = cur.expression;
  }
  return cur;
}

function containsOptionalChain(node) {
  let found = false;
  const walk = (n) => {
    if (found) return;
    if ((ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n) || ts.isCallExpression(n)) && n.questionDotToken) {
      found = true;
      return;
    }
    ts.forEachChild(n, walk);
  };
  walk(node);
  return found;
}

function unwrapSuiteCallChain(expr) {
  const modifiers = [];
  let cur = expr;
  while (cur) {
    if (ts.isPropertyAccessExpression(cur)) { modifiers.unshift(cur.name.text); cur = cur.expression; }
    else if (ts.isCallExpression(cur)) { cur = cur.expression; }
    else break;
  }
  return cur && ts.isIdentifier(cur) && SUITE_ROOTS.has(cur.text)
    ? { rootName: cur.text, modifiers }
    : null;
}

function getTestCallback(callExpr) {
  const chain = unwrapSuiteCallChain(callExpr.expression);
  if (!chain || (chain.rootName !== 'it' && chain.rootName !== 'test')) return null;
  if (chain.modifiers.some((m) => FORBIDDEN_MODIFIERS.has(m))) return null;
  if (ts.isPropertyAccessExpression(callExpr.expression) &&
      (callExpr.expression.name.text === 'each' || callExpr.expression.name.text === 'for')) {
    return null;
  }
  return callExpr.arguments.find((a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a)) ?? null;
}

function inspectExpectChain(callExpr) {
  if (!ts.isPropertyAccessExpression(callExpr.expression)) return null;
  const matcher = callExpr.expression.name.text;
  let cur = callExpr.expression.expression;
  let negated = false;
  while (ts.isPropertyAccessExpression(cur)) {
    const prop = cur.name.text;
    if (prop === 'not') negated = !negated;
    else if (prop !== 'resolves' && prop !== 'rejects') return null;
    cur = cur.expression;
  }
  if (!ts.isCallExpression(cur) || !ts.isIdentifier(cur.expression) || cur.expression.text !== 'expect') return null;

  const subjectArg = cur.arguments[0];
  const hasOptionalChain = subjectArg ? containsOptionalChain(subjectArg) : false;
  const isArrayIsArrayArg = Boolean(
    subjectArg && ts.isCallExpression(subjectArg) &&
    ts.isPropertyAccessExpression(subjectArg.expression) &&
    ts.isIdentifier(subjectArg.expression.expression) &&
    subjectArg.expression.expression.text === 'Array' &&
    subjectArg.expression.name.text === 'isArray',
  );
  const isWeak =
    (!negated && WEAK_ASSERT_MATCHERS.has(matcher)) ||
    (negated && (matcher === 'toBeNull' || matcher === 'toBeUndefined' || matcher === 'toThrow')) ||
    (isArrayIsArrayArg && !negated && (matcher === 'toBe' || matcher === 'toBeTruthy'));

  return { expectCall: cur, matcher, negated, hasOptionalChain, isWeak };
}

function isNamedAssertionHelper(callExpr, strongLocalHelpers) {
  const ex = callExpr.expression;
  if (ts.isIdentifier(ex)) {
    if (ex.text === 'expect') return false;
    return ex.text === 'runProperty' || ex.text === 'assert' ||
      /^(?:expect|assert)[A-Z]/.test(ex.text) || strongLocalHelpers.has(ex.text);
  }
  return ts.isPropertyAccessExpression(ex) && ts.isIdentifier(ex.expression) && ex.expression.text === 'assert';
}

function isLoopNode(n) {
  return ts.isForStatement(n) || ts.isForOfStatement(n) || ts.isForInStatement(n) ||
    ts.isWhileStatement(n) || ts.isDoStatement(n);
}

function analyzeAssertions(rootNode, strongLocalHelpers, skipLoops = false) {
  let totalAssertions = 0;
  let strongAssertions = 0;
  const matchedExpectCalls = new Set();

  const walk = (node) => {
    if (skipLoops && isLoopNode(node)) return;
    if (ts.isFunctionDeclaration(node) && node !== rootNode) return;
    if (ts.isCallExpression(node)) {
      const chain = inspectExpectChain(node);
      if (chain) {
        matchedExpectCalls.add(chain.expectCall);
        totalAssertions += 1;
        if (!chain.isWeak) strongAssertions += 1;
      } else if (isNamedAssertionHelper(node, strongLocalHelpers)) {
        totalAssertions += 1;
        strongAssertions += 1;
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(rootNode);

  const countBare = (node) => {
    if (skipLoops && isLoopNode(node)) return;
    if (ts.isFunctionDeclaration(node) && node !== rootNode) return;
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) &&
        node.expression.text === 'expect' && !matchedExpectCalls.has(node)) {
      totalAssertions += 1;
    }
    ts.forEachChild(node, countBare);
  };
  countBare(rootNode);

  return { totalAssertions, strongAssertions };
}

function collectStrongLocalHelpers(sf) {
  const helperBodies = new Map();
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
      helperBodies.set(stmt.name.text, stmt.body);
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
        const init = unwrapExpr(decl.initializer);
        if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
          helperBodies.set(decl.name.text, init.body);
        }
      }
    }
  }
  const strong = new Set();
  let changed = true;
  while (changed) {
    changed = false;
    for (const [name, body] of helperBodies) {
      if (!strong.has(name) && analyzeAssertions(body, strong).strongAssertions > 0) {
        strong.add(name);
        changed = true;
      }
    }
  }
  return strong;
}

function containsAssertionOrThrow(node, strongLocalHelpers) {
  if (!node) return false;
  if (analyzeAssertions(node, strongLocalHelpers).totalAssertions > 0) return true;
  let hasThrow = false;
  const walk = (n) => {
    if (hasThrow || ts.isFunctionLike(n)) return;
    if (ts.isThrowStatement(n)) { hasThrow = true; return; }
    ts.forEachChild(n, walk);
  };
  walk(node);
  return hasThrow;
}

function containsStateMutation(node) {
  let mutated = false;
  const walk = (n) => {
    if (mutated) return;
    if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) &&
        (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)) {
      mutated = true; return;
    }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      mutated = true; return;
    }
    ts.forEachChild(n, walk);
  };
  if (node) walk(node);
  return mutated;
}

function isPureLiteralDispatch(expr) {
  const cur = unwrapExpr(expr);
  if (!cur || !ts.isBinaryExpression(cur)) return false;
  const op = cur.operatorToken.kind;
  if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.AmpersandAmpersandToken) {
    return isPureLiteralDispatch(cur.left) && isPureLiteralDispatch(cur.right);
  }
  if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken) {
    const left = unwrapExpr(cur.left);
    const right = unwrapExpr(cur.right);
    const isLit = (n) =>
      ts.isStringLiteralLike(n) || ts.isNumericLiteral(n) ||
      n.kind === ts.SyntaxKind.TrueKeyword || n.kind === ts.SyntaxKind.FalseKeyword;
    return (ts.isIdentifier(left) && isLit(right)) || (isLit(left) && ts.isIdentifier(right));
  }
  return false;
}

function collectNonEmptyArrayConsts(rootNode) {
  const names = new Set();
  const walk = (n) => {
    if (ts.isVariableStatement(n) && (n.declarationList.flags & ts.NodeFlags.Const)) {
      for (const decl of n.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
        const init = unwrapExpr(decl.initializer);
        if (ts.isArrayLiteralExpression(init) && init.elements.length > 0) names.add(decl.name.text);
      }
    }
    ts.forEachChild(n, walk);
  };
  walk(rootNode);
  return names;
}

function isStaticallyNonEmptyLoop(loopNode, nonEmptyConsts) {
  if (ts.isForOfStatement(loopNode)) {
    const expr = unwrapExpr(loopNode.expression);
    return (ts.isArrayLiteralExpression(expr) && expr.elements.length > 0) ||
      (ts.isIdentifier(expr) && nonEmptyConsts.has(expr.text));
  }
  if (ts.isForStatement(loopNode) && loopNode.condition && ts.isBinaryExpression(loopNode.condition)) {
    const right = unwrapExpr(loopNode.condition.right);
    return ts.isNumericLiteral(right) && Number(right.text) > 0;
  }
  return false;
}

function isHardSleepCall(node, timerPromiseSleepAliases) {
  const expr = node.expression;
  if (ts.isPropertyAccessExpression(expr)) {
    if (expr.name.text === 'waitForTimeout') return 'page.waitForTimeout() hard sleep is forbidden';
    if (expr.name.text === 'setTimeout' && ts.isIdentifier(expr.expression) &&
        (expr.expression.text === 'globalThis' || expr.expression.text === 'window' || expr.expression.text === 'timers')) {
      return `${expr.expression.text}.setTimeout() hard sleep is forbidden`;
    }
  } else if (ts.isIdentifier(expr)) {
    if (expr.text === 'setTimeout') return 'setTimeout() hard sleep is forbidden';
    if (expr.text === 'sleep') return 'sleep() hard delay is forbidden';
    if (timerPromiseSleepAliases.has(expr.text)) return `timers/promises ${expr.text}() hard sleep is forbidden`;
  }
  return null;
}

export function auditSourceText(sourceText, relPath, options = {}) {
  const normalized = normalizeRelPath(relPath);
  const strict = options.strict ?? isStrictTestDomain(normalized);
  const isTestFile = options.isTestFile ?? TEST_FILE_RE.test(normalized);
  const violations = [];
  const push = (rule, line, message) => violations.push({ rule, file: normalized, line, message });

  if (strict) {
    const lines = countLines(sourceText);
    if (lines > MAX_NEW_TEST_LINES) {
      push('NEW_TEST_MAX_550_LINES', MAX_NEW_TEST_LINES + 1, `${lines} lines exceeds strict limit of ${MAX_NEW_TEST_LINES}`);
    }
  }

  const sf = ts.createSourceFile(normalized, sourceText, ts.ScriptTarget.Latest, true);
  const strongLocalHelpers = isTestFile ? collectStrongLocalHelpers(sf) : new Set();
  const moduleNonEmptyArrays = isTestFile ? collectNonEmptyArrayConsts(sf) : new Set();

  let importsPlaywright = false;
  const timerPromiseSleepAliases = new Set();
  const launchCallNodes = [];
  const browserPoolImports = [];
  const reportedSkipCalls = new Set();

  function recordImportSpecifier(specifier, node, isTypeOnly) {
    if (isTypeOnly) return;
    if (specifier === 'playwright' || specifier === 'playwright-core') importsPlaywright = true;
    if (BROWSER_POOL_IMPORT_RE.test(specifier)) browserPoolImports.push(node);
    if ((specifier === 'node:timers/promises' || specifier === 'timers/promises') &&
        ts.isImportDeclaration(node) && node.importClause?.namedBindings &&
        ts.isNamedImports(node.importClause.namedBindings)) {
      for (const el of node.importClause.namedBindings.elements) {
        if (el.isTypeOnly) continue;
        const imported = el.propertyName ? el.propertyName.text : el.name.text;
        if (imported === 'setTimeout') timerPromiseSleepAliases.add(el.name.text);
      }
    }
  }

  function auditTestCallback(cb, testCallNode) {
    const body = cb.body;
    const counts = analyzeAssertions(body, strongLocalHelpers);
    if (counts.totalAssertions === 0) {
      push('NO_HOLLOW_TEST', lineOf(sf, testCallNode), 'Test callback contains zero assertions');
    } else if (counts.strongAssertions === 0) {
      push('NO_HOLLOW_TEST', lineOf(sf, testCallNode), 'Test callback relies exclusively on weak existence assertions');
    }

    const nonEmptyArrays = new Set([...moduleNonEmptyArrays, ...collectNonEmptyArrayConsts(body)]);
    const unconditional = analyzeAssertions(body, strongLocalHelpers, true);

    const walkBody = (n, inLoop) => {
      if (ts.isFunctionDeclaration(n)) return;
      if (ts.isCallExpression(n)) {
        const chain = inspectExpectChain(n);
        if (chain && chain.negated && chain.hasOptionalChain && chain.matcher !== 'toBeUndefined') {
          push('NO_CONDITIONAL_ASSERT', lineOf(sf, n),
            `Optional-chaining negated assertion expect(x?.prop).not.${chain.matcher}() passes vacuously on undefined`);
        }
      }
      if (ts.isIfStatement(n) && analyzeAssertions(n.thenStatement, strongLocalHelpers).totalAssertions > 0) {
        if (n.elseStatement) {
          const elseBalanced = ts.isIfStatement(n.elseStatement) ||
            containsAssertionOrThrow(n.elseStatement, strongLocalHelpers) ||
            (inLoop && unconditional.totalAssertions > 0 && containsStateMutation(n.elseStatement));
          if (!elseBalanced) {
            push('NO_CONDITIONAL_ASSERT', lineOf(sf, n),
              'Assertion wrapped in if() branch whose else branch neither asserts nor throws');
          }
        } else if (!(inLoop && unconditional.totalAssertions > 0 && isPureLiteralDispatch(n.expression))) {
          push('NO_CONDITIONAL_ASSERT', lineOf(sf, n),
            'Assertion wrapped in if() without balanced else branch can silently skip on false condition');
        }
      }
      const isLoop = isLoopNode(n);
      if (isLoop && !inLoop && unconditional.totalAssertions === 0 &&
          analyzeAssertions(n, strongLocalHelpers).totalAssertions > 0 &&
          !isStaticallyNonEmptyLoop(n, nonEmptyArrays)) {
        push('NO_CONDITIONAL_ASSERT', lineOf(sf, n),
          'All assertions are inside a loop over a runtime iterable without an unconditional non-empty assertion');
      }
      ts.forEachChild(n, (child) => walkBody(child, inLoop || isLoop));
    };
    walkBody(body, false);
  }

  function visitTop(node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      recordImportSpecifier(node.moduleSpecifier.text, node, Boolean(node.importClause?.isTypeOnly));
    } else if (ts.isCallExpression(node) && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0]) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      recordImportSpecifier(node.arguments[0].text, node, false);
    }

    if (ts.isCallExpression(node)) {
      if (isTestFile) {
        const chain = unwrapSuiteCallChain(node.expression);
        const isInnerEachBuilder = ts.isCallExpression(node.parent) && node.parent.expression === node;
        if (chain && !isInnerEachBuilder && !reportedSkipCalls.has(node)) {
          const badMod = chain.modifiers.find((m) => FORBIDDEN_MODIFIERS.has(m));
          if (badMod) {
            reportedSkipCalls.add(node);
            push('NO_SKIP_OR_ONLY', lineOf(sf, node), `Forbidden ${chain.rootName}.${badMod} skips or focuses tests`);
          } else if (chain.modifiers.includes('runIf') && !LEGACY_RUNIF_WHITELIST.has(normalized)) {
            reportedSkipCalls.add(node);
            push('NO_SKIP_OR_ONLY', lineOf(sf, node), `Conditional ${chain.rootName}.runIf is forbidden outside frozen legacy whitelist`);
          }
        }
        if (ts.isPropertyAccessExpression(node.expression) &&
            (node.expression.name.text === 'toMatchSnapshot' || node.expression.name.text === 'toMatchInlineSnapshot')) {
          push('NO_LARGE_SNAPSHOT', lineOf(sf, node), `${node.expression.name.text}() brittle snapshot assertions are forbidden`);
        }
      }
      if (strict) {
        const sleepReason = isHardSleepCall(node, timerPromiseSleepAliases);
        if (sleepReason) push('NO_HARD_SLEEP', lineOf(sf, node), sleepReason);
      }
      if (ts.isPropertyAccessExpression(node.expression) && PLAYWRIGHT_LAUNCH_METHODS.has(node.expression.name.text)) {
        launchCallNodes.push(node);
      }
      if (strict && isTestFile) {
        const cb = getTestCallback(node);
        if (cb) auditTestCallback(cb, node);
      }
    }
    ts.forEachChild(node, visitTop);
  }
  visitTop(sf);

  if (isTestFile && !isChromiumTestFile(normalized)) {
    for (const poolImport of browserPoolImports) {
      push('NO_UNROUTED_CHROMIUM_LAUNCH', lineOf(sf, poolImport),
        'Test routed to Chromium-free `node` shard imports browser-pool; rename to `*.chromium.test.ts`');
    }
    if (importsPlaywright) {
      for (const launchNode of launchCallNodes) {
        push('NO_UNROUTED_CHROMIUM_LAUNCH', lineOf(sf, launchNode),
          'Test routed to Chromium-free `node` shard launches Playwright; rename to `*.chromium.test.ts`');
      }
    }
  }

  violations.sort((a, b) =>
    compareAscii(a.file, b.file) || a.line - b.line || compareAscii(a.rule, b.rule) || compareAscii(a.message, b.message),
  );
  return violations;
}

function walkTsFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkTsFiles(full, out);
    else if (entry.isFile() && entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

export function auditWorkspace(rootDir = process.cwd()) {
  const absRoot = resolve(rootDir);
  const candidates = [
    ...walkTsFiles(join(absRoot, 'test')),
    ...walkTsFiles(join(absRoot, 'evaluation', 'real-corpus')),
  ].sort(compareAscii);

  const violations = [];
  let filesScanned = 0;
  for (const absPath of candidates) {
    const relPath = relative(absRoot, absPath).split(sep).join('/');
    if (!TEST_FILE_RE.test(relPath) && !isStrictTestDomain(relPath)) continue;
    filesScanned += 1;
    violations.push(...auditSourceText(readFileSync(absPath, 'utf8'), relPath));
  }
  violations.sort((a, b) =>
    compareAscii(a.file, b.file) || a.line - b.line || compareAscii(a.rule, b.rule) || compareAscii(a.message, b.message),
  );
  return { filesScanned, violations };
}

function runCli() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const rootIdx = args.indexOf('--root');
  const rootDir = rootIdx >= 0 && args[rootIdx + 1] ? args[rootIdx + 1] : process.cwd();
  const report = auditWorkspace(rootDir);

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else if (report.violations.length === 0) {
    console.log(`[check-test-quality] OK: audited ${report.filesScanned} test files across ${QUALITY_RULES.length} AST rules (0 violations).`);
  } else {
    console.error(`[check-test-quality] FAILED: ${report.violations.length} violation(s) across ${report.filesScanned} files:`);
    for (const v of report.violations) {
      console.error(`  ${v.file}:${v.line} [${v.rule}] ${v.message}`);
    }
  }
  process.exit(report.violations.length === 0 ? 0 : 1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli();
}
