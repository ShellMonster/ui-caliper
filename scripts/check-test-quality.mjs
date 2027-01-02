#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import {
  compareAscii,
  isChromiumTestFile,
  normalizeRelPath,
} from './lib/shard-weights.mjs';

export const QUALITY_RULES = Object.freeze([
  'NO_SKIP_OR_ONLY', 'NO_HARD_SLEEP', 'NO_CONDITIONAL_ASSERT', 'NO_HOLLOW_TEST',
  'NO_LARGE_SNAPSHOT', 'NO_UNROUTED_CHROMIUM_LAUNCH', 'NEW_TEST_MAX_550_LINES',
]);
export const MAX_NEW_TEST_LINES = 550;
export const LEGACY_RUNIF_WHITELIST = Object.freeze(new Set(['test/astra-a4-web-reliability-mcp.test.ts']));

/**
 * Legacy test files that still contain residual behavioral AST violations
 * (hard sleeps, conditional assertions, or hollow tests). Strictly decoupled
 * from CI routing and shard weights in `scripts/lib/shard-weights.mjs`.
 * Monotonic ratchet: never add new paths; shrink to 0 as files are cleaned.
 */
export const LEGACY_NON_STRICT_TEST_FILES = Object.freeze(
  new Set([
    'test/astra-a1-core-correctness-perf.test.ts', 'test/astra-a2-image-native-perf.test.ts',
    'test/astra-a3-dom-extractor-ipc-budget.test.ts', 'test/astra-a4-web-reliability-mcp.test.ts',
    'test/astra-b1-p0-evidence-calibration.test.ts', 'test/crops-cli-mcp.test.ts',
    'test/icon-ink-contact.test.ts', 'test/mobile-web-grid.test.ts',
    'test/p0-ssot-regressions.test.ts', 'test/performance-gate.test.ts',
    'test/rails.test.ts', 'test/step-c-part1-review-regressions.test.ts',
    'test/step-c-part1-round2-regressions.test.ts', 'test/step-c-part2-review-chromium.test.ts',
    'test/step-c-part2-review-node.test.ts', 'test/step-c4-e2e-coverage-cdp.test.ts',
    'test/step-c4-e2e-dynamic-standards.test.ts', 'test/track1/node/audit-group-a.test.ts',
    'test/track1/node/coverage-cdp-proxy.test.ts', 'test/track1/node/round3-micro-sweep-node.test.ts',
    'test/track2/ipc/dynamic-collect.test.ts', 'test/track2/node/attribution.test.ts',
    'test/track2/node/audit-group-b-node.test.ts', 'test/track3/integration/dogfood-fixes-chromium.test.ts',
    'test/track3/integration/pr3-p2-t0-fp-and-redline-badges.test.ts', 'test/track3/node/advisories.test.ts',
    'test/track3/node/dogfood-fixes-node.test.ts', 'test/v0100-pr1-review-fixes.integration.test.ts',
    'test/v0100-pr1-review-r4.integration.test.ts', 'test/v0100-pr2-nextsibling.integration.test.ts',
    'test/v0100-pr4-blind-review-regressions.test.ts', 'test/v0100-pr4-r2-blind-review.test.ts',
    'test/v0101-r1-blind-review-regressions.test.ts', 'test/v091-p2-dogfood-regressions.test.ts',
    'test/v092-pr1-browser-regressions.integration.test.ts', 'test/v092-pr1-review-fixes.test.ts',
    'test/v092-pr2-browser-regressions.integration.test.ts', 'test/wave2-wild-regressions.test.ts',
    'test/web-banner-layout.test.ts', 'test/web-peer-precision.test.ts',
  ]),
);

/**
 * Legacy test files with 0 behavioral AST violations that currently exceed the
 * 550-line strict cap (551..800 lines). All 6 behavioral AST rules are strictly
 * enforced on these files; only `NEW_TEST_MAX_550_LINES` is waived until split.
 * Monotonic ratchet: never add new paths; shrink to 0 as files are split.
 */
export const LEGACY_LINE_LIMIT_EXEMPT_TEST_FILES = Object.freeze(
  new Set([
    'test/step-c-part1-chromium-regressions.test.ts', 'test/step-c1-wire-and-catalog.test.ts',
    'test/step-c2-e2e-chromium.test.ts', 'test/step-p1-center-drift-bounds.test.ts',
    'test/track1/ipc/coverage-regressions-browser.test.ts', 'test/track2/node/mcp-diff.test.ts',
    'test/track2/node/optical-v2.test.ts', 'test/track3/integration/pr3-review-fixes-regressions.test.ts',
    'test/track3/integration/round3-micro-sweep-chromium.test.ts', 'test/track3/node/tokens-v2.test.ts',
    'test/v0100-pr1-review-fixes.test.ts', 'test/v0100-pr1-typography.test.ts',
    'test/v0100-pr2-native-and-heights.test.ts', 'test/v0100-pr2-review-fixes.test.ts',
    'test/v0100-pr3-consistency-sweep.test.ts', 'test/v0100-pr3-sweep.integration.test.ts',
    'test/v0100-pr4-browser.integration.test.ts', 'test/v0100-pr4-standards-and-glare.test.ts',
    'test/v0100-pr5-calibration.test.ts', 'test/v0101-native-fp-regressions.test.ts',
    'test/v0101-r3-blind-review-regressions.test.ts', 'test/v0102-audit-bugfixes.test.ts',
    'test/v091-p1-dogfood-regressions.test.ts', 'test/v092-pr1-core-p2.test.ts',
    'test/v092-pr2-adapters-node.test.ts', 'test/v092-pr2-review-fixes.integration.test.ts',
    'test/v092-pr3-browser-regressions.integration.test.ts', 'test/v092-pr3-diff-interfaces-node.test.ts',
    'test/wave1-p0-regressions.test.ts', 'test/wave3-subpage-and-shadow-regressions.test.ts',
    'test/wave4-r3-algorithm-regressions.test.ts', 'test/web-control-optics.test.ts',
    'test/web-layer-discovery.test.ts',
  ]),
);

const STRICT_TEST_DOMAIN_RE = /^(?:test\/(?:kit|matrix|properties|contracts|optics-gt)\/|evaluation\/real-corpus\/)/;
const TEST_FILE_RE = /\.test\.ts$/;
const BROWSER_POOL_IMPORT_RE = /(?:^|\/)browser-pool(?:\/.*|\.[cm]?[jt]s)?$/;
const VITEST_MODULES = new Set(['vitest']);
const TIMER_MODULES = new Set(['node:timers/promises', 'timers/promises', 'node:timers', 'timers']);
const PLAYWRIGHT_LAUNCH_METHODS = new Set(['launch', 'launchPersistentContext', 'launchServer']);
const BROWSER_LAUNCHER_NAMES = new Set([
  'launchScanBrowser',
  'scanUrls',
  'startDevAndScan',
  'runDevAndScan',
  'runWebScan',
]);
const BROWSER_LAUNCHER_ALWAYS_LAUNCH = new Set(['launchScanBrowser']);
const BROWSER_LAUNCHER_MODULE_RE =
  /(?:^|\/)(?:adapters\/web\/(?:browser|dev-runner|scan\/(?:lease|runner))|src\/index)(?:\.[cm]?[jt]s)?$|^ui-caliper$/;
const SUITE_ROOTS = new Set(['it', 'test', 'describe', 'suite']);
const EXPECT_MODIFIERS = new Set(['soft', 'poll']);
const FORBIDDEN_MODIFIERS = new Set(['skip', 'only', 'todo', 'skipIf']);
const WEAK_ASSERT_MATCHERS = new Set(['toBeDefined', 'toBeTruthy']);
const SHORT_CIRCUIT_OPS = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

export function countLines(text) {
  return text.length === 0 ? 0 : text.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n|\r|\n/).length;
}

export function isStrictTestDomain(relPath) {
  const p = normalizeRelPath(relPath);
  return STRICT_TEST_DOMAIN_RE.test(p) || (TEST_FILE_RE.test(p) && !LEGACY_NON_STRICT_TEST_FILES.has(p));
}

export function isLineLimitStrictDomain(relPath) {
  const p = normalizeRelPath(relPath);
  return isStrictTestDomain(p) && !LEGACY_LINE_LIMIT_EXEMPT_TEST_FILES.has(p);
}

const lineOf = (sf, node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
const resolveReal = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
const isLoopNode = (n) =>
  ts.isForStatement(n) || ts.isForOfStatement(n) || ts.isForInStatement(n) ||
  ts.isWhileStatement(n) || ts.isDoStatement(n);
const isForEachCall = (n) =>
  ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'forEach';

function unwrapExpr(expr) {
  let cur = expr;
  while (cur && (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) ||
      ts.isSatisfiesExpression(cur) || ts.isTypeAssertionExpression(cur) || ts.isNonNullExpression(cur))) {
    cur = cur.expression;
  }
  return cur;
}

function containsOptionalChain(node) {
  let found = false;
  const walk = (n) => {
    if (found) return;
    if ((ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n) || ts.isCallExpression(n)) && n.questionDotToken) {
      found = true; return;
    }
    ts.forEachChild(n, walk);
  };
  walk(node);
  return found;
}

function unwrapSuiteCallChain(expr, vitestBindings) {
  const modifiers = [];
  let cur = expr;
  while (cur) {
    if (ts.isPropertyAccessExpression(cur)) { modifiers.unshift(cur.name.text); cur = cur.expression; }
    else if (ts.isCallExpression(cur)) cur = cur.expression;
    else break;
  }
  if (!cur || !ts.isIdentifier(cur)) return null;
  if (vitestBindings.suiteAliases.has(cur.text)) {
    return { rootName: vitestBindings.suiteAliases.get(cur.text), callName: cur.text, modifiers };
  }
  if (vitestBindings.vitestNsAliases.has(cur.text) && modifiers.length > 0 && SUITE_ROOTS.has(modifiers[0])) {
    return { rootName: modifiers[0], callName: `${cur.text}.${modifiers[0]}`, modifiers: modifiers.slice(1) };
  }
  return null;
}

function getTestCallback(callExpr, vitestBindings) {
  const chain = unwrapSuiteCallChain(callExpr.expression, vitestBindings);
  if (!chain || (chain.rootName !== 'it' && chain.rootName !== 'test')) return null;
  if (chain.modifiers.some((m) => FORBIDDEN_MODIFIERS.has(m))) return null;
  if (ts.isPropertyAccessExpression(callExpr.expression) &&
      (callExpr.expression.name.text === 'each' || callExpr.expression.name.text === 'for')) return null;
  return callExpr.arguments.find((a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a)) ?? null;
}

function isExpectRootExpr(expr, vitestBindings) {
  if (ts.isIdentifier(expr)) return vitestBindings.expectAliases.has(expr.text);
  if (ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.expression)) {
    return vitestBindings.vitestNsAliases.has(expr.expression.text) && expr.name.text === 'expect';
  }
  return false;
}

function isExpectCall(callExpr, vitestBindings) {
  const ex = callExpr.expression;
  if (isExpectRootExpr(ex, vitestBindings)) return true;
  return (
    ts.isPropertyAccessExpression(ex) &&
    EXPECT_MODIFIERS.has(ex.name.text) &&
    isExpectRootExpr(ex.expression, vitestBindings)
  );
}

function inspectExpectChain(callExpr, vitestBindings) {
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
  if (!ts.isCallExpression(cur) || !isExpectCall(cur, vitestBindings)) return null;
  const arg = cur.arguments[0];
  const isArrayIsArray = Boolean(
    arg && ts.isCallExpression(arg) && ts.isPropertyAccessExpression(arg.expression) &&
    ts.isIdentifier(arg.expression.expression) && arg.expression.expression.text === 'Array' &&
    arg.expression.name.text === 'isArray',
  );
  const isWeak =
    (!negated && WEAK_ASSERT_MATCHERS.has(matcher)) ||
    (negated && (matcher === 'toBeNull' || matcher === 'toBeUndefined' || matcher === 'toThrow')) ||
    (isArrayIsArray && !negated && (matcher === 'toBe' || matcher === 'toBeTruthy'));
  return { expectCall: cur, matcher, negated, hasOptionalChain: arg ? containsOptionalChain(arg) : false, isWeak };
}

function isNamedAssertionHelper(callExpr, strongLocalHelpers, vitestBindings) {
  if (isExpectCall(callExpr, vitestBindings)) return false;
  const ex = callExpr.expression;
  if (ts.isIdentifier(ex)) {
    if (vitestBindings.expectAliases.has(ex.text)) return false;
    return ex.text === 'runProperty' || ex.text === 'assert' ||
      /^(?:expect|assert)[A-Z]/.test(ex.text) || strongLocalHelpers.has(ex.text);
  }
  return ts.isPropertyAccessExpression(ex) && ts.isIdentifier(ex.expression) && ex.expression.text === 'assert';
}

function collectIfChain(head) {
  const branches = [];
  let cur = head;
  let finalElse = null;
  while (cur && ts.isIfStatement(cur)) {
    branches.push({ condition: cur.expression, body: cur.thenStatement });
    if (cur.elseStatement && ts.isIfStatement(cur.elseStatement)) cur = cur.elseStatement;
    else { finalElse = cur.elseStatement ?? null; break; }
  }
  return { branches, finalElse };
}

function containsAssertionOrThrow(node, strongLocalHelpers, vitestBindings) {
  if (!node) return false;
  if (analyzeAssertions(node, strongLocalHelpers, vitestBindings).totalAssertions > 0) return true;
  let hasThrow = false;
  const walk = (n) => {
    if (hasThrow || ts.isFunctionLike(n)) return;
    if (ts.isThrowStatement(n)) { hasThrow = true; return; }
    ts.forEachChild(n, walk);
  };
  walk(node);
  return hasThrow;
}

function isFullyBalancedIfChain(head, strongLocalHelpers, vitestBindings) {
  const { branches, finalElse } = collectIfChain(head);
  return Boolean(
    finalElse &&
    branches.every((b) => containsAssertionOrThrow(b.body, strongLocalHelpers, vitestBindings)) &&
    containsAssertionOrThrow(finalElse, strongLocalHelpers, vitestBindings),
  );
}

function analyzeAssertions(rootNode, strongLocalHelpers, vitestBindings, unconditionalOnly = false) {
  let totalAssertions = 0;
  let strongAssertions = 0;
  const matchedExpects = new Set();
  const seenExpects = new Set();

  const walk = (node) => {
    if (unconditionalOnly) {
      if (isLoopNode(node) || isForEachCall(node)) return;
      if (ts.isIfStatement(node) && !isFullyBalancedIfChain(node, strongLocalHelpers, vitestBindings)) return;
      if (ts.isConditionalExpression(node) &&
          !(containsAssertionOrThrow(node.whenTrue, strongLocalHelpers, vitestBindings) &&
            containsAssertionOrThrow(node.whenFalse, strongLocalHelpers, vitestBindings))) return;
      if (ts.isBinaryExpression(node) && SHORT_CIRCUIT_OPS.has(node.operatorToken.kind)) { walk(node.left); return; }
    }
    if (ts.isFunctionDeclaration(node) && node !== rootNode) return;
    if (ts.isCallExpression(node)) {
      const chain = inspectExpectChain(node, vitestBindings);
      if (chain) {
        matchedExpects.add(chain.expectCall);
        totalAssertions += 1;
        if (!chain.isWeak) strongAssertions += 1;
      } else if (isNamedAssertionHelper(node, strongLocalHelpers, vitestBindings)) {
        totalAssertions += 1;
        strongAssertions += 1;
      } else if (isExpectCall(node, vitestBindings)) {
        seenExpects.add(node);
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(rootNode);
  for (const exp of seenExpects) if (!matchedExpects.has(exp)) totalAssertions += 1;
  return { totalAssertions, strongAssertions };
}

function collectStrongLocalHelpers(sf, vitestBindings) {
  const bodies = new Map();
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) bodies.set(stmt.name.text, stmt.body);
    else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
        const init = unwrapExpr(decl.initializer);
        if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) bodies.set(decl.name.text, init.body);
      }
    }
  }
  const strong = new Set();
  for (let changed = true; changed;) {
    changed = false;
    for (const [name, body] of bodies) {
      if (!strong.has(name) && analyzeAssertions(body, strong, vitestBindings).strongAssertions > 0) {
        strong.add(name); changed = true;
      }
    }
  }
  return strong;
}

function containsStateMutation(node) {
  let mutated = false;
  const walk = (n) => {
    if (mutated) return;
    if (((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) &&
        (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)) ||
        (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken)) {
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
    const isLit = (n) => ts.isStringLiteralLike(n) || ts.isNumericLiteral(n) ||
      n.kind === ts.SyntaxKind.TrueKeyword || n.kind === ts.SyntaxKind.FalseKeyword;
    const l = unwrapExpr(cur.left);
    const r = unwrapExpr(cur.right);
    return (ts.isIdentifier(l) && isLit(r)) || (isLit(l) && ts.isIdentifier(r));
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

function isStaticallyNonEmptyIterable(expr, nonEmptyConsts) {
  const cur = unwrapExpr(expr);
  return Boolean(cur && ((ts.isArrayLiteralExpression(cur) && cur.elements.length > 0) ||
    (ts.isIdentifier(cur) && nonEmptyConsts.has(cur.text))));
}

function isStaticallyNonEmptyLoop(loopNode, nonEmptyConsts) {
  if (ts.isForOfStatement(loopNode)) return isStaticallyNonEmptyIterable(loopNode.expression, nonEmptyConsts);
  if (ts.isForStatement(loopNode) && loopNode.condition && ts.isBinaryExpression(loopNode.condition)) {
    const right = unwrapExpr(loopNode.condition.right);
    return ts.isNumericLiteral(right) && Number(right.text) > 0;
  }
  return false;
}

function isHardSleepCall(node, timerSleepAliases, timerNsAliases) {
  const expr = node.expression;
  if (ts.isPropertyAccessExpression(expr)) {
    if (expr.name.text === 'waitForTimeout') return 'page.waitForTimeout() hard sleep is forbidden';
    if (expr.name.text === 'setTimeout' && ts.isIdentifier(expr.expression)) {
      const obj = expr.expression.text;
      if (obj === 'globalThis' || obj === 'window' || obj === 'self' || obj === 'timers' || timerNsAliases.has(obj)) {
        return `${obj}.setTimeout() hard sleep is forbidden`;
      }
    }
  } else if (ts.isIdentifier(expr)) {
    if (expr.text === 'setTimeout') return 'setTimeout() hard sleep is forbidden';
    if (expr.text === 'sleep') return 'sleep() hard delay is forbidden';
    if (timerSleepAliases.has(expr.text)) return `timers ${expr.text}() hard sleep is forbidden`;
  }
  return null;
}

function isExpectedRejectionWrapper(callNode, vitestBindings) {
  let cur = callNode;
  while (
    cur.parent &&
    (ts.isParenthesizedExpression(cur.parent) ||
      ts.isAsExpression(cur.parent) ||
      ts.isSatisfiesExpression(cur.parent) ||
      ts.isTypeAssertionExpression(cur.parent) ||
      ts.isNonNullExpression(cur.parent))
  ) {
    cur = cur.parent;
  }
  const p = cur.parent;
  if (p && ts.isCallExpression(p) && p.arguments[0] === cur && isExpectCall(p, vitestBindings)) {
    return Boolean(p.parent && ts.isPropertyAccessExpression(p.parent) && p.parent.name.text === 'rejects');
  }
  if (p && ts.isArrowFunction(p) && p.body === cur) {
    const expCall = p.parent;
    if (expCall && ts.isCallExpression(expCall) && expCall.arguments[0] === p && isExpectCall(expCall, vitestBindings)) {
      return Boolean(
        expCall.parent &&
          ts.isPropertyAccessExpression(expCall.parent) &&
          (expCall.parent.name.text === 'toThrow' || expCall.parent.name.text === 'toThrowError'),
      );
    }
  }
  return false;
}

function collectFileImportsAndMocks(sf) {
  const vitestBindings = {
    suiteAliases: new Map([['it', 'it'], ['test', 'test'], ['describe', 'describe'], ['suite', 'suite']]),
    expectAliases: new Set(['expect']),
    vitestNsAliases: new Set(),
  };
  let importsPlaywright = false;
  const timerSleepAliases = new Set();
  const timerNsAliases = new Set();
  const browserPoolImports = [];
  const launcherAliases = new Map();
  const launcherNamespaces = new Map();
  const mockedSpecifiers = new Set();
  const spiedMethods = new Set();

  function recordBinding(specifier, node, isTypeOnly) {
    if (isTypeOnly) return;
    if (specifier === 'playwright' || specifier === 'playwright-core') importsPlaywright = true;
    if (BROWSER_POOL_IMPORT_RE.test(specifier)) browserPoolImports.push(node);

    const recordNamespace = (localName) => {
      if (VITEST_MODULES.has(specifier)) vitestBindings.vitestNsAliases.add(localName);
      if (TIMER_MODULES.has(specifier)) timerNsAliases.add(localName);
      if (BROWSER_LAUNCHER_MODULE_RE.test(specifier)) launcherNamespaces.set(localName, { specifier });
    };
    const recordNamed = (importedName, localName) => {
      if (VITEST_MODULES.has(specifier)) {
        if (SUITE_ROOTS.has(importedName)) vitestBindings.suiteAliases.set(localName, importedName);
        else if (importedName === 'expect') vitestBindings.expectAliases.add(localName);
      }
      if (TIMER_MODULES.has(specifier) && importedName === 'setTimeout') timerSleepAliases.add(localName);
      if (BROWSER_LAUNCHER_NAMES.has(importedName)) {
        launcherAliases.set(localName, { canonical: importedName, specifier });
      }
    };

    if (ts.isImportDeclaration(node) && node.importClause) {
      if (node.importClause.name) recordNamespace(node.importClause.name.text);
      const nb = node.importClause.namedBindings;
      if (nb && ts.isNamespaceImport(nb)) recordNamespace(nb.name.text);
      else if (nb && ts.isNamedImports(nb)) {
        for (const el of nb.elements) {
          if (!el.isTypeOnly) recordNamed(el.propertyName ? el.propertyName.text : el.name.text, el.name.text);
        }
      }
    } else if (ts.isCallExpression(node)) {
      let holder = node.parent;
      while (holder && (ts.isAwaitExpression(holder) || ts.isParenthesizedExpression(holder))) holder = holder.parent;
      if (holder && ts.isVariableDeclaration(holder)) {
        if (ts.isIdentifier(holder.name)) recordNamespace(holder.name.text);
        else if (ts.isObjectBindingPattern(holder.name)) {
          for (const el of holder.name.elements) {
            const key = el.propertyName && (ts.isIdentifier(el.propertyName) || ts.isStringLiteralLike(el.propertyName))
              ? el.propertyName.text : (ts.isIdentifier(el.name) ? el.name.text : null);
            if (key && ts.isIdentifier(el.name)) recordNamed(key, el.name.text);
          }
        }
      }
    }
  }

  const scan = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      recordBinding(node.moduleSpecifier.text, node, Boolean(node.importClause?.isTypeOnly));
    } else if (ts.isCallExpression(node)) {
      if (node.arguments[0] && ts.isStringLiteralLike(node.arguments[0]) &&
          (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
            (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
        recordBinding(node.arguments[0].text, node, false);
      } else if (ts.isPropertyAccessExpression(node.expression)) {
        const method = node.expression.name.text;
        if ((method === 'mock' || method === 'doMock') && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
          mockedSpecifiers.add(node.arguments[0].text);
        } else if (method === 'spyOn' && node.arguments.length >= 2 &&
            ts.isIdentifier(node.arguments[0]) && ts.isStringLiteralLike(node.arguments[1])) {
          spiedMethods.add(`${node.arguments[0].text}.${node.arguments[1].text}`);
        }
      }
    }
    ts.forEachChild(node, scan);
  };
  scan(sf);

  return {
    vitestBindings,
    importsPlaywright,
    timerSleepAliases,
    timerNsAliases,
    browserPoolImports,
    launcherAliases,
    launcherNamespaces,
    mockedSpecifiers,
    spiedMethods,
  };
}

export function auditSourceText(sourceText, relPath, options = {}) {
  const normalized = normalizeRelPath(relPath);
  const strict = options.strict ?? isStrictTestDomain(normalized);
  const enforceLineLimit = options.strict !== undefined
    ? Boolean(options.strict)
    : (strict && !LEGACY_LINE_LIMIT_EXEMPT_TEST_FILES.has(normalized));
  const isTestFile = options.isTestFile ?? TEST_FILE_RE.test(normalized);
  const violations = [];
  const push = (rule, line, message) => violations.push({ rule, file: normalized, line, message });

  if (enforceLineLimit) {
    const lines = countLines(sourceText);
    if (lines > MAX_NEW_TEST_LINES) {
      push('NEW_TEST_MAX_550_LINES', MAX_NEW_TEST_LINES + 1, `${lines} lines exceeds strict limit of ${MAX_NEW_TEST_LINES}`);
    }
  }

  const sf = ts.createSourceFile(normalized, sourceText, ts.ScriptTarget.Latest, true);
  const {
    vitestBindings,
    importsPlaywright,
    timerSleepAliases,
    timerNsAliases,
    browserPoolImports,
    launcherAliases,
    launcherNamespaces,
    mockedSpecifiers,
    spiedMethods,
  } = collectFileImportsAndMocks(sf);
  const strongLocalHelpers = isTestFile ? collectStrongLocalHelpers(sf, vitestBindings) : new Set();
  const moduleNonEmptyArrays = isTestFile ? collectNonEmptyArrayConsts(sf) : new Set();
  const launchCallNodes = [];
  const browserLauncherCalls = [];
  const reportedSkipCalls = new Set();

  function auditTestCallback(cb, testCallNode) {
    const body = cb.body;
    const counts = analyzeAssertions(body, strongLocalHelpers, vitestBindings);
    if (counts.totalAssertions === 0) push('NO_HOLLOW_TEST', lineOf(sf, testCallNode), 'Test callback contains zero assertions');
    else if (counts.strongAssertions === 0) {
      push('NO_HOLLOW_TEST', lineOf(sf, testCallNode), 'Test callback relies exclusively on weak existence assertions');
    }

    const nonEmptyArrays = new Set([...moduleNonEmptyArrays, ...collectNonEmptyArrayConsts(body)]);
    const unconditional = analyzeAssertions(body, strongLocalHelpers, vitestBindings, true);

    const walkBody = (n, inLoop) => {
      if (ts.isFunctionDeclaration(n)) return;
      if (ts.isCallExpression(n)) {
        const chain = inspectExpectChain(n, vitestBindings);
        if (chain && chain.negated && chain.hasOptionalChain && chain.matcher !== 'toBeUndefined') {
          push('NO_CONDITIONAL_ASSERT', lineOf(sf, n),
            `Optional-chaining negated assertion expect(x?.prop).not.${chain.matcher}() passes vacuously on undefined`);
        }
      }
      if (ts.isBinaryExpression(n) && SHORT_CIRCUIT_OPS.has(n.operatorToken.kind) &&
          analyzeAssertions(n.right, strongLocalHelpers, vitestBindings).totalAssertions > 0) {
        push('NO_CONDITIONAL_ASSERT', lineOf(sf, n), 'Assertion inside short-circuit right-hand side can silently skip');
      }
      if (ts.isConditionalExpression(n)) {
        const tA = analyzeAssertions(n.whenTrue, strongLocalHelpers, vitestBindings).totalAssertions > 0;
        const fA = analyzeAssertions(n.whenFalse, strongLocalHelpers, vitestBindings).totalAssertions > 0;
        if ((tA && !containsAssertionOrThrow(n.whenFalse, strongLocalHelpers, vitestBindings)) ||
            (fA && !containsAssertionOrThrow(n.whenTrue, strongLocalHelpers, vitestBindings))) {
          push('NO_CONDITIONAL_ASSERT', lineOf(sf, n), 'Assertion in one ternary branch without assertion or throw in the other');
        }
      }
      if (ts.isIfStatement(n) && !(n.parent && ts.isIfStatement(n.parent) && n.parent.elseStatement === n)) {
        const { branches, finalElse } = collectIfChain(n);
        const anyAsserts = branches.some((b) => analyzeAssertions(b.body, strongLocalHelpers, vitestBindings).totalAssertions > 0) ||
          (finalElse !== null && analyzeAssertions(finalElse, strongLocalHelpers, vitestBindings).totalAssertions > 0);
        if (anyAsserts) {
          const ok = (node) => containsAssertionOrThrow(node, strongLocalHelpers, vitestBindings) ||
            (inLoop && unconditional.totalAssertions > 0 && containsStateMutation(node));
          if (finalElse) {
            if (!branches.every((b) => ok(b.body)) || !ok(finalElse)) {
              push('NO_CONDITIONAL_ASSERT', lineOf(sf, n), 'if/else-if/else chain has a branch that neither asserts nor throws');
            }
          } else if (!(branches.length === 1 && inLoop && unconditional.totalAssertions > 0 &&
              isPureLiteralDispatch(branches[0].condition))) {
            push('NO_CONDITIONAL_ASSERT', lineOf(sf, n), 'Assertion wrapped in if/else-if without terminating else branch');
          }
        }
      }
      const isLoop = isLoopNode(n);
      const isForEach = isForEachCall(n);
      if ((isLoop || isForEach) && !inLoop && unconditional.totalAssertions === 0 &&
          analyzeAssertions(n, strongLocalHelpers, vitestBindings).totalAssertions > 0) {
        const nonEmpty = isLoop
          ? isStaticallyNonEmptyLoop(n, nonEmptyArrays)
          : isStaticallyNonEmptyIterable(n.expression.expression, nonEmptyArrays);
        if (!nonEmpty) {
          push('NO_CONDITIONAL_ASSERT', lineOf(sf, n),
            `All assertions are inside ${isForEach ? '.forEach()' : 'a loop'} over a runtime iterable without an unconditional non-empty check`);
        }
      }
      ts.forEachChild(n, (child) => walkBody(child, inLoop || isLoop || isForEach));
    };
    walkBody(body, false);
  }

  function visitTop(node) {
    if (ts.isCallExpression(node)) {
      if (isTestFile) {
        const chain = unwrapSuiteCallChain(node.expression, vitestBindings);
        if (chain && !(ts.isCallExpression(node.parent) && node.parent.expression === node) && !reportedSkipCalls.has(node)) {
          const badMod = chain.modifiers.find((m) => FORBIDDEN_MODIFIERS.has(m));
          if (badMod) {
            reportedSkipCalls.add(node);
            push('NO_SKIP_OR_ONLY', lineOf(sf, node), `Forbidden ${chain.callName}.${badMod} skips or focuses tests`);
          } else if (chain.modifiers.includes('runIf') && !LEGACY_RUNIF_WHITELIST.has(normalized)) {
            reportedSkipCalls.add(node);
            push('NO_SKIP_OR_ONLY', lineOf(sf, node), `Conditional ${chain.callName}.runIf is forbidden outside frozen legacy whitelist`);
          }
        }
        if (ts.isPropertyAccessExpression(node.expression) &&
            (node.expression.name.text === 'toMatchSnapshot' || node.expression.name.text === 'toMatchInlineSnapshot')) {
          push('NO_LARGE_SNAPSHOT', lineOf(sf, node), `${node.expression.name.text}() brittle snapshot assertions are forbidden`);
        }
      }
      if (strict) {
        const sleepReason = isHardSleepCall(node, timerSleepAliases, timerNsAliases);
        if (sleepReason) push('NO_HARD_SLEEP', lineOf(sf, node), sleepReason);
      }
      if (ts.isPropertyAccessExpression(node.expression) && PLAYWRIGHT_LAUNCH_METHODS.has(node.expression.name.text)) {
        launchCallNodes.push(node);
      }
      if (ts.isIdentifier(node.expression) && launcherAliases.has(node.expression.text)) {
        const info = launcherAliases.get(node.expression.text);
        if (!mockedSpecifiers.has(info.specifier)) {
          browserLauncherCalls.push({ node, canonical: info.canonical });
        }
      } else if (
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        launcherNamespaces.has(node.expression.expression.text) &&
        BROWSER_LAUNCHER_NAMES.has(node.expression.name.text)
      ) {
        const nsName = node.expression.expression.text;
        const methodName = node.expression.name.text;
        const info = launcherNamespaces.get(nsName);
        if (!mockedSpecifiers.has(info.specifier) && !spiedMethods.has(`${nsName}.${methodName}`)) {
          browserLauncherCalls.push({ node, canonical: methodName });
        }
      }
      if (strict && isTestFile) {
        const cb = getTestCallback(node, vitestBindings);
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
    for (const { node, canonical } of browserLauncherCalls) {
      if (
        !BROWSER_LAUNCHER_ALWAYS_LAUNCH.has(canonical) &&
        isExpectedRejectionWrapper(node, vitestBindings)
      ) {
        continue;
      }
      push('NO_UNROUTED_CHROMIUM_LAUNCH', lineOf(sf, node),
        `Test routed to Chromium-free \`node\` shard calls ${canonical}() which launches Chromium; rename to \`*.chromium.test.ts\``);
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
  if (asJson) console.log(JSON.stringify(report, null, 2));
  else if (report.violations.length === 0) {
    console.log(`[check-test-quality] OK: audited ${report.filesScanned} test files across ${QUALITY_RULES.length} AST rules (0 violations).`);
  } else {
    console.error(`[check-test-quality] FAILED: ${report.violations.length} violation(s) across ${report.filesScanned} files:`);
    for (const v of report.violations) console.error(`  ${v.file}:${v.line} [${v.rule}] ${v.message}`);
  }
  process.exit(report.violations.length === 0 ? 0 : 1);
}

if (process.argv[1] && resolveReal(process.argv[1]) === resolveReal(fileURLToPath(import.meta.url))) {
  runCli();
}
