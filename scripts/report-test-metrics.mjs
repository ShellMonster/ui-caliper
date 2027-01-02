#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { isChromiumTestFile } from './lib/shard-weights.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

export const AUTO_METRICS_BEGIN = '<!-- BEGIN AUTO-GENERATED METRICS -->';
export const AUTO_METRICS_END = '<!-- END AUTO-GENERATED METRICS -->';

export const SUBSTANTIVE_MODULES = Object.freeze([
  'core/rules', 'core/rails', 'core/optical', 'core/tokens', 'core/advisories',
  'core/dynamic', 'core/spatial+pipeline+evidence', 'adapters/web', 'adapters/ios',
  'adapters/android', 'adapters/macos', 'adapters/native-shared', 'report/diff',
  'interfaces/mcp+cli+sdk', 'runtime',
]);

const ALL_PLATFORMS = Object.freeze(['web', 'ios', 'android', 'macos']);
const NATIVE_PLATFORMS = Object.freeze(['android', 'ios', 'macos']);
const MOBILE_PLATFORMS = Object.freeze(['ios', 'android']);
const WEB_ONLY = Object.freeze(['web']);

const L2_UNITS = Object.freeze([
  'rules[].pageMargin', 'designTokens', 'conventions.drawerActions', 'conventions.modalActions',
  'conventions.formLabels', 'conventions.typographyRoles', 'conventions.controlHeights',
  'conventions.siblingSpacing', 'conventions.maxTextLines', 'conventions.edgeToEdgeSurfaces',
  'conventions.darkSurfaceSlots', 'conventions.equalWidthGroups', 'passedProofs', 'dtcg-tokens-import',
]);

const DYNAMIC_DIFF_UNITS = Object.freeze([
  'focus-probe', 'responsive-sweep', 'overlay-scroll-lock-shift',
  'theme-switch-probe', 'cross-state-and-regression-diff',
]);

const OPTICAL_RULE_IDS = new Set([
  'pill-text-vertical-asymmetry', 'pill-group-text-padding-drift', 'pill-text-horizontal-asymmetry',
  'icon-text-misalign', 'icon-text-gap-drift', 'icon-text-contact', 'field-text-optical-drift',
  'field-group-text-inset-drift', 'low-contrast-text', 'surface-boundary-invisible',
]);

const WEB_ONLY_CRAFT_IDS = new Set([
  'peer-filter-label-inconsistency',
  'kpi-orphan-last-row',
  'desktop-primary-nav-ellipsis',
]);

const normRel = (root, p) => relative(root, p).split(sep).join('/');

function walkFiles(dir, filterFn, out = []) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === 'dist' || e.name === '.git') continue;
      walkFiles(full, filterFn, out);
    } else if (e.isFile() && filterFn(full, e.name)) {
      out.push(full);
    }
  }
  return out;
}

function measureFileLines(text) {
  if (text.length === 0) return { physical: 0, sloc: 0 };
  const lines = text.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n|\r|\n/);
  let sloc = 0;
  for (const l of lines) if (l.trim().length > 0) sloc++;
  return { physical: lines.length, sloc };
}

export function classifySrcModule(p) {
  if (/^src\/core\/rails\//.test(p) || p === 'src/core/regular-grid.ts' || p === 'src/core/types/l0/rail.ts') return 'core/rails';
  if (/^src\/core\/rules\//.test(p) || /^src\/core\/(?:layer-rules|rule-catalog|rule-copy|guidelines|guideline-catalog|target-guidelines|typography-roles|control-visual-metrics)\.ts$/.test(p) || /^src\/core\/types\/(?:l0\/|l1\/|typography\.ts$)/.test(p)) return 'core/rules';
  if (/^src\/core\/optical\//.test(p) || /^src\/core\/types\/(?:glare|paint)\.ts$/.test(p)) return 'core/optical';
  if (/^src\/core\/tokens\//.test(p) || p === 'src/core/spec-validation.ts' || /^src\/core\/types\/l2\//.test(p)) return 'core/tokens';
  if (/^src\/core\/advisories\//.test(p) || /^src\/core\/types\/l3\//.test(p)) return 'core/advisories';
  if (/^src\/core\/(?:dynamic|attribution)\//.test(p) || p === 'src/core/types/signals.ts') return 'core/dynamic';
  if (/^src\/core\//.test(p)) return 'core/spatial+pipeline+evidence';
  if (/^src\/adapters\/web\//.test(p)) return 'adapters/web';
  if (/^src\/adapters\/ios\//.test(p)) return 'adapters/ios';
  if (/^src\/adapters\/android\//.test(p)) return 'adapters/android';
  if (/^src\/adapters\/macos\//.test(p)) return 'adapters/macos';
  if (/^src\/adapters\//.test(p)) return 'adapters/native-shared';
  if (/^src\/report\//.test(p)) return 'report/diff';
  if (/^src\/interfaces\//.test(p) || p === 'src/index.ts') return 'interfaces/mcp+cli+sdk';
  if (/^src\/runtime\//.test(p)) return 'runtime';
  throw new Error(`Unclassified src file: ${p}`);
}

const isFixtureTs = (p) =>
  /^test\/fixtures\/.*\.ts$/.test(p) || p === 'test/support/step-b-fixtures.ts' || /^test\/.*\/_fixtures\.ts$/.test(p);

const isKitOrSupportTs = (p) =>
  /^test\/kit\//.test(p) || p === 'test/support/architecture.ts' || /^test\/.*\/_helpers\.ts$/.test(p) ||
  p === 'test/properties/harness.ts' || p === 'test/performance-gate.ts' || p === 'test/performance-reporter.ts';

function unwrapInit(expr) {
  let cur = expr;
  while (cur) {
    if (ts.isAsExpression(cur) || ts.isSatisfiesExpression(cur) || ts.isParenthesizedExpression(cur)) cur = cur.expression;
    else if (ts.isCallExpression(cur) && cur.arguments.length === 1) cur = cur.arguments[0];
    else break;
  }
  return cur;
}

function propKeyName(prop) {
  if (!ts.isPropertyAssignment(prop)) return null;
  if (ts.isIdentifier(prop.name) || ts.isStringLiteralLike(prop.name)) return prop.name.text;
  return null;
}

function extractConstStringArrays(filePath, names) {
  const sf = ts.createSourceFile(filePath, readFileSync(filePath, 'utf8'), ts.ScriptTarget.Latest, true);
  const out = new Map();
  const visit = (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && names.has(n.name.text) && n.initializer) {
      const expr = unwrapInit(n.initializer);
      if (expr && ts.isArrayLiteralExpression(expr)) {
        out.set(n.name.text, expr.elements.filter(ts.isStringLiteralLike).map((e) => e.text));
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

function extractObjectLiteralKeys(filePath, names, exclude = new Set()) {
  const sf = ts.createSourceFile(filePath, readFileSync(filePath, 'utf8'), ts.ScriptTarget.Latest, true);
  const out = new Map();
  const visit = (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && names.has(n.name.text) && n.initializer) {
      const expr = unwrapInit(n.initializer);
      if (expr && ts.isObjectLiteralExpression(expr)) {
        const keys = [];
        for (const prop of expr.properties) {
          const k = propKeyName(prop);
          if (k && !exclude.has(k)) keys.push(k);
        }
        out.set(n.name.text, keys);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

function extractRuleCatalogPlatforms(ruleCatalogPath) {
  const sf = ts.createSourceFile(ruleCatalogPath, readFileSync(ruleCatalogPath, 'utf8'), ts.ScriptTarget.Latest, true);
  const platformConsts = new Map();
  const result = new Map();

  for (const stmt of sf.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    for (const decl of stmt.declarationList.declarations) {
      if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
      const expr = unwrapInit(decl.initializer);
      if (expr && ts.isArrayLiteralExpression(expr) && expr.elements.every(ts.isStringLiteralLike)) {
        platformConsts.set(decl.name.text, expr.elements.map((e) => e.text));
      }
    }
  }

  const visit = (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === 'RULE_CATALOG' && n.initializer) {
      const obj = unwrapInit(n.initializer);
      if (obj && ts.isObjectLiteralExpression(obj)) {
        for (const prop of obj.properties) {
          const ruleId = propKeyName(prop);
          if (!ruleId) continue;
          const desc = unwrapInit(prop.initializer);
          if (!desc || !ts.isObjectLiteralExpression(desc)) continue;
          for (const dp of desc.properties) {
            if (propKeyName(dp) !== 'applicablePlatforms') continue;
            const val = unwrapInit(dp.initializer);
            if (val && ts.isIdentifier(val) && platformConsts.has(val.text)) {
              result.set(ruleId, [...platformConsts.get(val.text)]);
            } else if (val && ts.isArrayLiteralExpression(val)) {
              result.set(ruleId, val.elements.filter(ts.isStringLiteralLike).map((e) => e.text));
            }
          }
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return result;
}

function extractGuidelineCatalogPlatforms(guidelineCatalogPath) {
  const sf = ts.createSourceFile(guidelineCatalogPath, readFileSync(guidelineCatalogPath, 'utf8'), ts.ScriptTarget.Latest, true);
  const result = new Map();
  const visit = (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === 'GUIDELINE_CATALOG' && n.initializer) {
      const obj = unwrapInit(n.initializer);
      if (obj && ts.isObjectLiteralExpression(obj)) {
        for (const prop of obj.properties) {
          const id = propKeyName(prop);
          if (!id || id === 'version') continue;
          const desc = unwrapInit(prop.initializer);
          if (!desc || !ts.isObjectLiteralExpression(desc)) continue;
          for (const dp of desc.properties) {
            if (propKeyName(dp) !== 'platform') continue;
            const val = unwrapInit(dp.initializer);
            if (val && ts.isStringLiteralLike(val)) {
              result.set(id, val.text === 'all' ? [...ALL_PLATFORMS] : [val.text]);
            }
          }
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return result;
}

function resolveUnitApplicability(family, id, l0Platforms, l1Platforms) {
  if (family === 'L0-Core' || family === 'L0-Extended') {
    const platforms = l0Platforms.get(id);
    if (!platforms || platforms.length === 0) {
      throw new Error(`Missing applicablePlatforms in RULE_CATALOG for L0 rule: ${id}`);
    }
    return {
      applicablePlatforms: platforms,
      chromiumApplicable: platforms.includes('web'),
      nativeParserPlatforms: NATIVE_PLATFORMS.filter((p) => platforms.includes(p)),
    };
  }
  if (family === 'L1-Guidelines') {
    const platforms = l1Platforms.get(id);
    if (!platforms || platforms.length === 0) {
      throw new Error(`Missing platform in GUIDELINE_CATALOG for L1 guideline: ${id}`);
    }
    return {
      applicablePlatforms: platforms,
      chromiumApplicable: platforms.includes('web'),
      nativeParserPlatforms: NATIVE_PLATFORMS.filter((p) => platforms.includes(p)),
    };
  }
  if (family === 'L2-Specs-Tokens') {
    if (id === 'conventions.edgeToEdgeSurfaces') {
      return {
        applicablePlatforms: [...MOBILE_PLATFORMS],
        chromiumApplicable: false,
        nativeParserPlatforms: ['android', 'ios'],
      };
    }
    if (id === 'dtcg-tokens-import') {
      // Platform-neutral offline DTCG 2025.10 compiler (CLI/SDK); neither browser DOM nor native tree parser applies.
      return {
        applicablePlatforms: [...ALL_PLATFORMS],
        chromiumApplicable: false,
        nativeParserPlatforms: [],
      };
    }
    return {
      applicablePlatforms: [...ALL_PLATFORMS],
      chromiumApplicable: true,
      nativeParserPlatforms: [...NATIVE_PLATFORMS],
    };
  }
  if (family === 'L3-Advisories') {
    if (/^S\d+$/.test(id) || WEB_ONLY_CRAFT_IDS.has(id)) {
      return {
        applicablePlatforms: [...WEB_ONLY],
        chromiumApplicable: true,
        nativeParserPlatforms: [],
      };
    }
    if (id === 'mobile-list-row-boxed-control-bloat') {
      // Triggered on iOS, Android, or narrow mobile Web viewports (viewportWidth <= 480); not desktop macOS.
      return {
        applicablePlatforms: ['web', 'ios', 'android'],
        chromiumApplicable: true,
        nativeParserPlatforms: ['android', 'ios'],
      };
    }
    return {
      applicablePlatforms: [...ALL_PLATFORMS],
      chromiumApplicable: true,
      nativeParserPlatforms: [...NATIVE_PLATFORMS],
    };
  }
  if (family === 'Root-Cause') {
    return {
      applicablePlatforms: [...WEB_ONLY],
      chromiumApplicable: true,
      nativeParserPlatforms: [],
    };
  }
  if (family === 'Dynamic-Diff') {
    if (id === 'cross-state-and-regression-diff') {
      return {
        applicablePlatforms: [...ALL_PLATFORMS],
        chromiumApplicable: true,
        nativeParserPlatforms: [...NATIVE_PLATFORMS],
      };
    }
    // Live Chromium probes (--focus-probe, --responsive-sweep, --theme-switch-probe, lock-shift).
    return {
      applicablePlatforms: [...WEB_ONLY],
      chromiumApplicable: true,
      nativeParserPlatforms: [],
    };
  }
  throw new Error(`Unknown unit family: ${family} (${id})`);
}

export function loadCanonical110Units(root = REPO_ROOT) {
  const ruleCatalogPath = join(root, 'src/core/rule-catalog.ts');
  const guidelineCatalogPath = join(root, 'src/core/guideline-catalog.ts');
  const rules = extractConstStringArrays(ruleCatalogPath, new Set(['CORE_FINDING_RULES', 'EXTENDED_ONLY_FINDING_RULES']));
  const l0Platforms = extractRuleCatalogPlatforms(ruleCatalogPath);
  const l1Keys = extractObjectLiteralKeys(guidelineCatalogPath, new Set(['GUIDELINE_CATALOG']), new Set(['version'])).get('GUIDELINE_CATALOG') ?? [];
  const l1Platforms = extractGuidelineCatalogPlatforms(guidelineCatalogPath);
  const l3 = extractObjectLiteralKeys(join(root, 'src/core/advisories/catalog.ts'), new Set(['AI_SLOP_SIGNAL_CATALOG', 'CRAFT_ADVISORY_CATALOG']));
  const rcKeys = extractObjectLiteralKeys(join(root, 'src/core/attribution/catalog.ts'), new Set(['ROOT_CAUSE_CATALOG'])).get('ROOT_CAUSE_CATALOG') ?? [];

  const units = [];
  const add = (family, mod, ids) => ids.forEach((id) => {
    const app = resolveUnitApplicability(family, id, l0Platforms, l1Platforms);
    units.push({ id, family, module: mod, ...app });
  });
  add('L0-Core', 'core/rules', rules.get('CORE_FINDING_RULES') ?? []);
  add('L0-Extended', 'core/rules', rules.get('EXTENDED_ONLY_FINDING_RULES') ?? []);
  add('L1-Guidelines', 'core/rules', l1Keys);
  add('L2-Specs-Tokens', 'core/tokens', L2_UNITS);
  add('L3-Advisories', 'core/advisories', [...(l3.get('AI_SLOP_SIGNAL_CATALOG') ?? []), ...(l3.get('CRAFT_ADVISORY_CATALOG') ?? []), 'cross-view-action-bar-inconsistency']);
  add('Root-Cause', 'core/dynamic', rcKeys);
  add('Dynamic-Diff', 'core/dynamic', DYNAMIC_DIFF_UNITS);

  for (const u of units) {
    if (u.id.startsWith('x-rail-') || u.id.startsWith('y-rail-') || u.id === 'row-height-inconsistent') u.module = 'core/rails';
    else if (OPTICAL_RULE_IDS.has(u.id)) u.module = 'core/optical';
    else if (u.id === 'cross-state-and-regression-diff') u.module = 'report/diff';
  }
  return units;
}

export function directoryPriorModule(p) {
  // test/matrix/* (all 28 directories explicitly mapped)
  if (/^test\/matrix\/l0-rails\//.test(p)) return 'core/rails';
  if (/^test\/matrix\/l0-(?:optical|optical-deep)\//.test(p) || /^test\/optics-gt\//.test(p) || /^test\/kit\/pixel-synth\//.test(p)) return 'core/optical';
  if (/^test\/matrix\/l0-(?:spacing|typography|dom-layers)\//.test(p) || /^test\/matrix\/l1-guidelines\//.test(p) || /^test\/kit\/(?:scene-dsl|lookalikes)\//.test(p)) return 'core/rules';
  if (/^test\/matrix\/(?:l0-chromium-e2e|adapters-web|web-extractor-node|web-scan-runner-node|web-realchr-closure)\//.test(p) || /^test\/kit\/browser-pool\//.test(p)) return 'adapters/web';
  if (/^test\/matrix\/(?:l2-specs-tokens|tokens-conventions-w4)\//.test(p)) return 'core/tokens';
  if (/^test\/matrix\/l3-advisories\//.test(p)) return 'core/advisories';
  if (/^test\/matrix\/(?:dynamic-attribution|root-cause-e2e)\//.test(p)) return 'core/dynamic';
  if (/^test\/matrix\/dynamic-advisories-w4\//.test(p)) {
    return /^test\/matrix\/dynamic-advisories-w4\/(?:advisories-|binomial-bh-)/.test(p) ? 'core/advisories' : 'core/dynamic';
  }
  if (/^test\/matrix\/dynamic-tokens-deep\//.test(p)) {
    return /^test\/matrix\/dynamic-tokens-deep\/(?:dtcg|spec-and-tokens)/.test(p) ? 'core/tokens' : 'core/dynamic';
  }
  if (/^test\/matrix\/(?:adapters-native|macos-and-native-w4)\//.test(p)) {
    const base = p.split('/').pop() ?? '';
    if (/^android-/.test(base)) return 'adapters/android';
    if (/^ios-/.test(base)) return 'adapters/ios';
    if (/^macos-/.test(base)) return 'adapters/macos';
    if (/^test\/matrix\/macos-and-native-w4\/_helpers\.ts$/.test(p)) return 'adapters/macos';
    return 'adapters/native-shared';
  }
  if (/^test\/matrix\/(?:runtime-and-interfaces|runtime-interfaces-w4)\//.test(p)) {
    const base = p.split('/').pop() ?? '';
    if (/^(?:safe-fs|runtime-|report-writer)/.test(base)) return 'runtime';
    if (/^(?:url-sanitize-and-diff|diff-)/.test(base)) return 'report/diff';
    return 'interfaces/mcp+cli+sdk';
  }
  if (/^test\/matrix\/tianmu-phase-[a-d]\//.test(p)) {
    if (/\.chromium\.test\.ts$/.test(p)) return 'adapters/web';
    if (/^test\/matrix\/tianmu-phase-a\//.test(p)) return 'core/rules';
    if (/^test\/matrix\/tianmu-phase-b\//.test(p)) return 'core/rails';
    if (/^test\/matrix\/tianmu-phase-c\//.test(p)) return 'core/tokens';
    if (/provenance-diff/.test(p)) return 'report/diff';
    return 'core/spatial+pipeline+evidence';
  }
  if (/^test\/matrix\/mutation-killers\//.test(p)) {
    const base = p.split('/').pop() ?? '';
    if (/^diff-core-/.test(base)) return 'report/diff';
    if (/^(?:ink-runs|optical)-/.test(base)) return 'core/optical';
    if (/^(?:rails|regular-grid)-/.test(base)) return 'core/rails';
    if (/^native-occlusions-/.test(base)) return 'adapters/native-shared';
    return 'core/rules';
  }

  // test/legacy-split/* (all 19 directories explicitly mapped)
  if (/^test\/legacy-split\/android-states\//.test(p)) return 'adapters/android';
  if (/^test\/legacy-split\/ios-states\//.test(p)) return 'adapters/ios';
  if (/^test\/legacy-split\/macos-adapter\//.test(p)) return 'adapters/macos';
  if (/^test\/legacy-split\/(?:macos-interfaces|interface-coverage)\//.test(p)) return 'interfaces/mcp+cli+sdk';
  if (/^test\/legacy-split\/(?:browser|standards)\//.test(p)) return 'adapters/web';
  if (/^test\/legacy-split\/(?:native-bounds|native-layers|native-states)\//.test(p)) return 'adapters/native-shared';
  if (/^test\/legacy-split\/report-coverage\//.test(p)) return 'report/diff';
  if (/^test\/legacy-split\/(?:spacing|layers)\//.test(p)) return 'core/rules';
  if (/^test\/legacy-split\/mobile-optical\//.test(p)) return 'core/optical';
  if (/^test\/legacy-split\/(?:spatial-bounds|capture-evidence|architecture|eval)\//.test(p)) return 'core/spatial+pipeline+evidence';
  if (/^test\/legacy-split\/wave5\//.test(p)) {
    return /\.chromium\.test\.ts$/.test(p) ? 'adapters/web' : 'core/rules';
  }

  // test/contracts/* & evaluation/*
  if (/^test\/contracts\/safe-io/.test(p)) return 'runtime';
  if (/^test\/contracts\/entry-parity/.test(p)) return 'interfaces/mcp+cli+sdk';
  if (/^test\/contracts\/diff-and-tier/.test(p)) return 'report/diff';
  if (/^evaluation\/real-corpus\//.test(p) || /^test\/contracts\/real-corpus/.test(p)) return 'core/rules';
  return null;
}

function fallbackModuleByPath(p) {
  if (/macos/i.test(p)) return 'adapters/macos';
  if (/android/i.test(p)) return 'adapters/android';
  if (/\bios\b|ios-/i.test(p)) return 'adapters/ios';
  if (/mcp|cli|sdk|config|request/i.test(p)) return 'interfaces/mcp+cli+sdk';
  if (/diff|report|coverage|html/i.test(p)) return 'report/diff';
  if (/safe-fs|runtime|writer/i.test(p)) return 'runtime';
  if (/optical|contrast|glare|icon/i.test(p)) return 'core/optical';
  if (/rail/i.test(p)) return 'core/rails';
  if (/token|spec|dtcg/i.test(p)) return 'core/tokens';
  if (/advis|slop|craft|consistency/i.test(p)) return 'core/advisories';
  if (/dynamic|sweep|focus|theme|root-cause|attribution/i.test(p)) return 'core/dynamic';
  if (/chromium|browser|web|cdp|wire|extract|consent|shield/i.test(p)) return 'adapters/web';
  if (/native/i.test(p)) return 'adapters/native-shared';
  return 'core/spatial+pipeline+evidence';
}

function stripCommentsFromTs(text) {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, text);
  const parts = [];
  let token = scanner.scan();
  while (token !== ts.SyntaxKind.EndOfFileToken) {
    if (token !== ts.SyntaxKind.SingleLineCommentTrivia && token !== ts.SyntaxKind.MultiLineCommentTrivia) {
      parts.push(scanner.getTokenText());
    } else {
      parts.push(' ');
    }
    token = scanner.scan();
  }
  return parts.join('');
}

function buildModuleAttribution(root, srcFiles, testAndEvalFiles, units) {
  const parsedCfg = ts.parseJsonConfigFileContent(ts.readConfigFile(join(root, 'tsconfig.json'), ts.sys.readFile).config, ts.sys, root);
  const program = ts.createProgram([...srcFiles, ...testAndEvalFiles], { ...parsedCfg.options, noEmit: true, skipLibCheck: true });
  const checker = program.getTypeChecker();

  const unitIdToModule = new Map();
  for (const u of units) {
    unitIdToModule.set(u.id, u.module);
    const token = u.id.includes('.') ? u.id.split('.').pop() : u.id;
    if (token && token.length >= 6) unitIdToModule.set(token, u.module);
  }

  const resolveSrcRel = (ident) => {
    let sym = checker.getSymbolAtLocation(ident);
    if (!sym) return null;
    if ((sym.flags & ts.SymbolFlags.Alias) !== 0) {
      try { sym = checker.getAliasedSymbol(sym); } catch { /* retain */ }
    }
    const declFile = (sym.valueDeclaration ?? sym.declarations?.[0])?.getSourceFile()?.fileName;
    if (!declFile) return null;
    const rel = normRel(root, declFile);
    return rel.startsWith('src/') && rel.endsWith('.ts') ? rel : null;
  };

  const weightsByFile = new Map();
  for (const full of testAndEvalFiles) {
    const rel = normRel(root, full);
    const sf = program.getSourceFile(full);
    const scores = new Map();
    const addScore = (mod, w) => scores.set(mod, (scores.get(mod) ?? 0) + w);
    const prior = directoryPriorModule(rel);
    if (prior) addScore(prior, 8.0);

    const passthrough = [];
    let domainSignals = 0;

    if (sf) {
      for (const stmt of sf.statements) {
        if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteralLike(stmt.moduleSpecifier)) continue;
        const spec = stmt.moduleSpecifier.text;
        if (spec === 'playwright' || spec === 'playwright-core') { addScore('adapters/web', 2.5); domainSignals++; continue; }
        const clause = stmt.importClause;
        if (!clause || clause.isTypeOnly) continue;
        const handle = (id) => {
          const targetRel = resolveSrcRel(id);
          if (!targetRel) return;
          if (targetRel === 'src/core/pipeline.ts' || targetRel === 'src/runtime/node-pipeline.ts') passthrough.push(classifySrcModule(targetRel));
          else { addScore(classifySrcModule(targetRel), 2.0); domainSignals++; }
        };
        if (clause.name) handle(clause.name);
        if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
          for (const el of clause.namedBindings.elements) if (!el.isTypeOnly) handle(el.name);
        }
      }
      const lits = new Set();
      const visitLit = (n) => {
        if (ts.isStringLiteralLike(n) && unitIdToModule.has(n.text)) lits.add(n.text);
        ts.forEachChild(n, visitLit);
      };
      visitLit(sf);
      for (const lit of lits) { addScore(unitIdToModule.get(lit), 0.5); domainSignals++; }
    }

    const ptWeight = domainSignals > 0 || prior ? 0.15 : 2.0;
    for (const mod of passthrough) addScore(mod, ptWeight);
    if (scores.size === 0) addScore(fallbackModuleByPath(rel), 1.0);

    let total = 0;
    for (const v of scores.values()) total += v;
    weightsByFile.set(rel, new Map([...scores].map(([m, v]) => [m, v / total])));
  }
  return weightsByFile;
}

function scanStaticFixtures(root) {
  const assetFiles = walkFiles(join(root, 'test/fixtures'), (_p, n) => /\.(?:json|xml|png)$/i.test(n));
  const byDir = new Map();
  let totalBytes = 0;
  for (const f of assetFiles) {
    const bytes = statSync(f).size;
    totalBytes += bytes;
    const topDir = normRel(root, f).split('/').slice(0, 3).join('/');
    const cur = byDir.get(topDir) ?? { files: 0, bytes: 0 };
    cur.files++;
    cur.bytes += bytes;
    byDir.set(topDir, cur);
  }
  return {
    totalFiles: assetFiles.length,
    totalBytes,
    staticAssetCodeSloc: 0,
    byDirectory: Object.fromEntries([...byDir.entries()].sort((a, b) => a[0].localeCompare(b[0]))),
  };
}

function pickRepresentativeFiles(hits) {
  const ranked = hits
    .map((h) => h.rel)
    .filter((rel) => rel.endsWith('.test.ts'))
    .sort((a, b) => {
      const rank = (r) => (r.startsWith('test/matrix/') ? 0 : r.startsWith('test/contracts/') ? 1 : r.startsWith('test/legacy-split/') ? 2 : 3);
      return rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0);
    });
  return ranked.slice(0, 2);
}

/**
 * Computes file-level static mentions across the 110 canonical detection units,
 * strictly filtered by authoritative platform applicability.
 *
 * NOTE: This is a file-level static mention signal (comments stripped, non-applicable
 * platforms masked to `null` and excluded from covered/applicable ratios), NOT a
 * per-case dynamic execution proof.
 */
export function compute110UnitProgress(root, units, testFiles) {
  const ledgerPath = join(root, 'docs/RULE_TEST_LEDGER.md');
  const ledgerText = existsSync(ledgerPath) ? readFileSync(ledgerPath, 'utf8') : '';
  const corpus = testFiles.map((f) => {
    const rel = normRel(root, f);
    const code = stripCommentsFromTs(readFileSync(f, 'utf8'));
    return {
      rel,
      isChromium: isChromiumTestFile(rel),
      hasAndroid: /parseAndroid|android-xml|android\.xml/.test(code),
      hasIos: /parseIos|ios-wda|ios\.json/.test(code),
      hasMacos: /parseMacOS|buildMacOSSnapshot|macos-ax|macos\.json/.test(code),
      code,
    };
  });

  const rows = units.map((u) => {
    const tok = u.id.includes('.') ? u.id.split('.').pop() : u.id;
    const needle = u.id === 'dtcg-tokens-import' ? 'dtcg' : u.id === 'cross-state-and-regression-diff' ? 'compareCrossStateViews' : tok;
    const hits = corpus.filter((t) =>
      t.code.includes(`'${u.id}'`) || t.code.includes(`"${u.id}"`) ||
      (needle && needle.length >= 4 && (t.code.includes(`'${needle}'`) || t.code.includes(`"${needle}"`) || t.code.includes(needle))),
    );
    const chromiumHits = hits.filter((t) => t.isChromium);
    const androidApplicable = u.nativeParserPlatforms.includes('android');
    const iosApplicable = u.nativeParserPlatforms.includes('ios');
    const macosApplicable = u.nativeParserPlatforms.includes('macos');

    return {
      id: u.id,
      family: u.family,
      module: u.module,
      applicablePlatforms: [...u.applicablePlatforms],
      chromiumApplicable: u.chromiumApplicable,
      nativeParserApplicable: {
        android: androidApplicable,
        ios: iosApplicable,
        macos: macosApplicable,
      },
      inLedger: ledgerText.includes(u.id) || (needle ? ledgerText.includes(needle) : false),
      testFileCount: hits.length,
      // Strictly null when not applicable to Web Chromium (never counts negative isolation assertions as coverage).
      chromiumFileCount: u.chromiumApplicable ? chromiumHits.length : null,
      nonApplicableChromiumMentionCount: u.chromiumApplicable ? 0 : chromiumHits.length,
      // Strictly null when platform does not apply (never falsely reports `true` for non-applicable platforms).
      nativeParsers: {
        android: androidApplicable ? hits.some((t) => t.hasAndroid) : null,
        ios: iosApplicable ? hits.some((t) => t.hasIos) : null,
        macos: macosApplicable ? hits.some((t) => t.hasMacos) : null,
      },
      sampleTestFiles: pickRepresentativeFiles(hits),
    };
  });

  const byFamily = {};
  for (const r of rows) {
    const acc = byFamily[r.family] ?? {
      total: 0,
      inLedger: 0,
      withTests: 0,
      chromiumApplicable: 0,
      withChromium: 0,
      nativeApplicable: 0,
      withNative: 0,
      androidApplicable: 0,
      withAndroid: 0,
      iosApplicable: 0,
      withIos: 0,
      macosApplicable: 0,
      withMacos: 0,
    };
    acc.total++;
    if (r.inLedger) acc.inLedger++;
    if (r.testFileCount > 0) acc.withTests++;
    if (r.chromiumApplicable) {
      acc.chromiumApplicable++;
      if ((r.chromiumFileCount ?? 0) > 0) acc.withChromium++;
    }
    const anyNativeApp = r.nativeParserApplicable.android || r.nativeParserApplicable.ios || r.nativeParserApplicable.macos;
    if (anyNativeApp) {
      acc.nativeApplicable++;
      if (r.nativeParsers.android === true || r.nativeParsers.ios === true || r.nativeParsers.macos === true) {
        acc.withNative++;
      }
    }
    if (r.nativeParserApplicable.android) {
      acc.androidApplicable++;
      if (r.nativeParsers.android === true) acc.withAndroid++;
    }
    if (r.nativeParserApplicable.ios) {
      acc.iosApplicable++;
      if (r.nativeParsers.ios === true) acc.withIos++;
    }
    if (r.nativeParserApplicable.macos) {
      acc.macosApplicable++;
      if (r.nativeParsers.macos === true) acc.withMacos++;
    }
    byFamily[r.family] = acc;
  }

  const chromiumApplicableCount = rows.filter((u) => u.chromiumApplicable).length;
  const withChromiumCount = rows.filter((u) => u.chromiumApplicable && (u.chromiumFileCount ?? 0) > 0).length;
  const nativeAnyApplicable = rows.filter(
    (u) => u.nativeParserApplicable.android || u.nativeParserApplicable.ios || u.nativeParserApplicable.macos,
  ).length;
  const withNativeCount = rows.filter(
    (u) => u.nativeParsers.android === true || u.nativeParsers.ios === true || u.nativeParsers.macos === true,
  ).length;

  return {
    evidenceKind: 'file-level-static-mention-filtered-by-platform-applicability',
    methodologyNote:
      'File-level static mention count (comments stripped) filtered by authoritative platform applicability — NOT per-case dynamic execution proof. Non-applicable platforms are null and excluded from covered/applicable ratios.',
    totalUnits: rows.length,
    withTestsCount: rows.filter((u) => u.testFileCount > 0).length,
    chromium: {
      applicable: chromiumApplicableCount,
      staticMentions: withChromiumCount,
    },
    native: {
      anyApplicable: nativeAnyApplicable,
      anyStaticMentions: withNativeCount,
      android: {
        applicable: rows.filter((u) => u.nativeParserApplicable.android).length,
        staticMentions: rows.filter((u) => u.nativeParsers.android === true).length,
      },
      ios: {
        applicable: rows.filter((u) => u.nativeParserApplicable.ios).length,
        staticMentions: rows.filter((u) => u.nativeParsers.ios === true).length,
      },
      macos: {
        applicable: rows.filter((u) => u.nativeParserApplicable.macos).length,
        staticMentions: rows.filter((u) => u.nativeParsers.macos === true).length,
      },
    },
    // Platform-applicability-filtered compatibility counts (never inflate with non-applicable mentions)
    withChromiumCount,
    withNativeCount,
    byFamily,
    units: rows,
  };
}

export function generateTestMetricsReport(root = REPO_ROOT) {
  const srcFiles = walkFiles(join(root, 'src'), (_p, n) => n.endsWith('.ts')).sort();
  const testFiles = walkFiles(join(root, 'test'), (_p, n) => n.endsWith('.ts')).sort();
  const evalFiles = walkFiles(join(root, 'evaluation'), (_p, n) => n.endsWith('.ts')).sort();
  const allTestEvalFiles = [...testFiles, ...evalFiles];

  const srcByMod = Object.fromEntries(SUBSTANTIVE_MODULES.map((m) => [m, { srcFiles: 0, srcPhysical: 0, srcSloc: 0 }]));
  let totalSrcPhysical = 0;
  let totalSrcSloc = 0;
  for (const f of srcFiles) {
    const mod = classifySrcModule(normRel(root, f));
    const m = measureFileLines(readFileSync(f, 'utf8'));
    totalSrcPhysical += m.physical; totalSrcSloc += m.sloc;
    srcByMod[mod].srcFiles++; srcByMod[mod].srcPhysical += m.physical; srcByMod[mod].srcSloc += m.sloc;
  }

  const sumSloc = (arr) => arr.reduce((s, f) => s + measureFileLines(readFileSync(f, 'utf8')).sloc, 0);
  const units = loadCanonical110Units(root);
  const weightsByFile = buildModuleAttribution(root, srcFiles, allTestEvalFiles, units);

  const tierAcc = { tier1: { files: 0, sloc: 0, physical: 0 }, tier2: { files: 0, sloc: 0, physical: 0 }, tier3: { files: 0, sloc: 0, physical: 0 } };
  const modTiers = Object.fromEntries(SUBSTANTIVE_MODULES.map((m) => [m, { tier1: 0, tier2: 0, tier3: 0 }]));

  for (const f of allTestEvalFiles) {
    const rel = normRel(root, f);
    const m = measureFileLines(readFileSync(f, 'utf8'));
    const weights = weightsByFile.get(rel);
    const inT2 = !isFixtureTs(rel);
    const inT3 = inT2 && !isKitOrSupportTs(rel);
    tierAcc.tier1.files++; tierAcc.tier1.sloc += m.sloc; tierAcc.tier1.physical += m.physical;
    if (inT2) { tierAcc.tier2.files++; tierAcc.tier2.sloc += m.sloc; tierAcc.tier2.physical += m.physical; }
    if (inT3) { tierAcc.tier3.files++; tierAcc.tier3.sloc += m.sloc; tierAcc.tier3.physical += m.physical; }
    for (const [mod, w] of weights) {
      modTiers[mod].tier1 += m.sloc * w;
      if (inT2) modTiers[mod].tier2 += m.sloc * w;
      if (inT3) modTiers[mod].tier3 += m.sloc * w;
    }
  }

  const r3 = (n) => Math.round(n * 1000) / 1000;
  const r1 = (n) => Math.round(n * 10) / 10;
  const pct1 = (num, den) => (den > 0 ? Math.round((num / den) * 1000) / 10 : 0);
  const safeDiv = (num, den) => (den > 0 ? r3(num / den) : 0);
  const modules = SUBSTANTIVE_MODULES.map((mod) => {
    const s = srcByMod[mod];
    const t = modTiers[mod];
    return {
      module: mod,
      srcFiles: s.srcFiles,
      srcSloc: s.srcSloc,
      srcSlocSharePct: pct1(s.srcSloc, totalSrcSloc),
      tier1Sloc: r1(t.tier1),
      tier1Ratio: safeDiv(t.tier1, s.srcSloc),
      tier2Sloc: r1(t.tier2),
      tier2Ratio: safeDiv(t.tier2, s.srcSloc),
      tier3Sloc: r1(t.tier3),
      tier3Ratio: safeDiv(t.tier3, s.srcSloc),
      tier3SlocSharePct: pct1(t.tier3, tierAcc.tier3.sloc),
    };
  }).sort((a, b) => a.tier3Ratio - b.tier3Ratio || a.module.localeCompare(b.module));

  return {
    denominator: {
      srcFiles: srcFiles.length, srcPhysical: totalSrcPhysical, srcSloc: totalSrcSloc,
      fullStackRef: {
        swiftSrcSloc: sumSloc(walkFiles(join(root, 'tools/macos-capture/Sources'), (_p, n) => n.endsWith('.swift'))),
        swiftTestSloc: sumSloc(walkFiles(join(root, 'tools/macos-capture/Tests'), (_p, n) => n.endsWith('.swift'))),
        linkerScriptsSloc: sumSloc(['scripts/build-linked.mjs', 'scripts/link-browser.cjs'].map((p) => join(root, p)).filter(existsSync)),
      },
    },
    tiers: {
      tier1AllTestEvalTs: { ...tierAcc.tier1, ratio: safeDiv(tierAcc.tier1.sloc, totalSrcSloc) },
      tier2ExclFixtures: { ...tierAcc.tier2, ratio: safeDiv(tierAcc.tier2.sloc, totalSrcSloc) },
      tier3PureSubstantive: { ...tierAcc.tier3, ratio: safeDiv(tierAcc.tier3.sloc, totalSrcSloc) },
    },
    staticAssets: scanStaticFixtures(root),
    modules,
    moduleAttributionSums: {
      srcSlocSum: modules.reduce((s, m) => s + m.srcSloc, 0),
      tier1SlocSum: r1(modules.reduce((s, m) => s + m.tier1Sloc, 0)),
      tier2SlocSum: r1(modules.reduce((s, m) => s + m.tier2Sloc, 0)),
      tier3SlocSum: r1(modules.reduce((s, m) => s + m.tier3Sloc, 0)),
    },
    unitProgress: compute110UnitProgress(root, units, testFiles),
  };
}

function fmtRatioPair(covered, applicable) {
  return applicable === 0 ? 'N/A' : `${covered}/${applicable}`;
}

function fmtPlatformList(platforms) {
  const short = { web: 'Web', ios: 'iOS', android: 'And', macos: 'Mac' };
  return platforms.map((p) => short[p] ?? p).join('/');
}

export function renderTestingArchitectureAutoBlock(report) {
  const { denominator: d, tiers: t, staticAssets: sa, modules, unitProgress: up } = report;
  const lines = [
    '> 本区块由 `node scripts/report-test-metrics.mjs --sync-docs` 确定性自动生成，并由 `test/architecture-ssot.test.ts` 通过 `--check-docs` 强制字节级一致；严禁手工编辑。',
    '',
    '### 2.1 全仓三口径剥离实时核算（中性规模与维护成本趋势）',
    '',
    `- 生产 TS 分母（\`src/**/*.ts\`）：**${d.srcFiles}** 文件 / **${d.srcPhysical.toLocaleString('en-US')}** 物理行 / **${d.srcSloc.toLocaleString('en-US')}** 非空 SLOC`,
    `- 全栈原生附注：Swift 生产 **${d.fullStackRef.swiftSrcSloc.toLocaleString('en-US')}** SLOC、Swift 单测 **${d.fullStackRef.swiftTestSloc.toLocaleString('en-US')}** SLOC、构建链接脚本 **${d.fullStackRef.linkerScriptsSloc}** SLOC`,
    `- 静态数据资产（\`test/fixtures/**/*.{json,xml,png}\`）：**${sa.totalFiles}** 文件 / **${(sa.totalBytes / 1024).toFixed(1)} KB**（计入代码口径 SLOC = **${sa.staticAssetCodeSloc}**，严禁折算测试代码量）`,
    '',
    '| 核算口径 | TS 文件数 | 非空 SLOC | 物理总行 | 测试 : 业务比 (SLOC) | 统计范围说明 |',
    '| :--- | ---: | ---: | ---: | :---: | :--- |',
    `| **口径 I（All Test & Eval TS）** | ${t.tier1AllTestEvalTs.files} | ${t.tier1AllTestEvalTs.sloc.toLocaleString('en-US')} | ${t.tier1AllTestEvalTs.physical.toLocaleString('en-US')} | **${t.tier1AllTestEvalTs.ratio.toFixed(3)}×** | 全部 \`test/**/*.ts\` + \`evaluation/**/*.ts\` |`,
    `| **口径 II（剔除 Fixtures TS）** | ${t.tier2ExclFixtures.files} | ${t.tier2ExclFixtures.sloc.toLocaleString('en-US')} | ${t.tier2ExclFixtures.physical.toLocaleString('en-US')} | **${t.tier2ExclFixtures.ratio.toFixed(3)}×** | 剔除 \`test/fixtures/**/*.ts\` 与 \`_fixtures.ts\` |`,
    `| **口径 III（纯实质断言与评测口径）** | ${t.tier3PureSubstantive.files} | ${t.tier3PureSubstantive.sloc.toLocaleString('en-US')} | ${t.tier3PureSubstantive.physical.toLocaleString('en-US')} | **${t.tier3PureSubstantive.ratio.toFixed(3)}×** | 进一步剔除 \`test/kit/**\`、\`_helpers.ts\` 与架构/性能支撑文件 |`,
    '',
    '### 2.2 15 大实质业务模块实时分布趋势（按口径 III 密度升序，仅作维护成本观测，非补行任务单）',
    '',
    '| # | 实质业务模块 | `src` 文件 | `src` SLOC (`占比`) | 口径 I SLOC (倍数) | 口径 II SLOC (倍数) | 口径 III SLOC (`占比`) | 口径 III 倍数 |',
    '| :-: | :--- | ---: | ---: | ---: | ---: | ---: | :---: |',
  ];
  modules.forEach((m, i) => {
    lines.push(
      `| ${i + 1} | \`${m.module}\` | ${m.srcFiles} | ${m.srcSloc.toLocaleString('en-US')} (${m.srcSlocSharePct.toFixed(1)}%) | ${Math.round(m.tier1Sloc).toLocaleString('en-US')} (${m.tier1Ratio.toFixed(2)}×) | ${Math.round(m.tier2Sloc).toLocaleString('en-US')} (${m.tier2Ratio.toFixed(2)}×) | ${Math.round(m.tier3Sloc).toLocaleString('en-US')} (${m.tier3SlocSharePct.toFixed(1)}%) | **${m.tier3Ratio.toFixed(2)}×** |`,
    );
  });
  lines.push(
    '',
    '### 2.3 110 检测单元分族静态提及实时汇总（受权威平台适用性过滤，非用例级动态执行证明）',
    '',
    `- 口径声明：本表为**文件级静态提及（已剥离注释，并按 \`RULE_CATALOG\` / \`GUIDELINE_CATALOG\` 及能力矩阵过滤不适用平台，不适用项标记 \`N/A\` 且不计入分子/分母）**，不可等同于用例级动态执行证明或双向变异杀死证明。`,
    `- 全仓 110 单元汇总：有测试文件静态提及 **${up.withTestsCount}/${up.totalUnits}** | Web Chromium 适用静态提及 **${up.chromium.staticMentions}/${up.chromium.applicable}** | 原生三端解析器适用静态提及 **${up.native.anyStaticMentions}/${up.native.anyApplicable}**（Android **${up.native.android.staticMentions}/${up.native.android.applicable}**、iOS **${up.native.ios.staticMentions}/${up.native.ios.applicable}**、macOS **${up.native.macos.staticMentions}/${up.native.macos.applicable}**）`,
    '',
    '| 单元分族 | 总数 | 测试静态提及 | Web Chromium (`命中/适用`) | Android 解析 (`命中/适用`) | iOS 解析 (`命中/适用`) | macOS 解析 (`命中/适用`) |',
    '| :--- | ---: | ---: | :---: | :---: | :---: | :---: |',
  );
  for (const [fam, st] of Object.entries(up.byFamily)) {
    lines.push(
      `| ${fam} | ${st.total} | ${st.withTests}/${st.total} | ${fmtRatioPair(st.withChromium, st.chromiumApplicable)} | ${fmtRatioPair(st.withAndroid, st.androidApplicable)} | ${fmtRatioPair(st.withIos, st.iosApplicable)} | ${fmtRatioPair(st.withMacos, st.macosApplicable)} |`,
    );
  }
  return lines.join('\n');
}

export function renderRuleLedgerAutoBlock(report) {
  const { unitProgress: up } = report;
  const lines = [
    '> 本区块由 `node scripts/report-test-metrics.mjs --sync-docs` 自动同步，并由 `test/architecture-ssot.test.ts` 通过 `--check-docs` 强制一致。',
    '> **诚实口径声明**：下表所有计数均为**文件级静态提及（已剥离注释，并严格按权威平台适用性掩码过滤）**，不适用平台明确显示 `N/A`、绝不将跨端负断言或同文件混放误计为正向覆盖；同时不代表用例级动态执行证明或双向变异通过证明。',
    '',
    '## 0. 全局 110 检测单元分族实时适用汇总',
    '',
    `- 权威检测单元总数：**${up.totalUnits}** | 测试文件静态提及：**${up.withTestsCount}/${up.totalUnits}** | Web Chromium 适用静态提及：**${up.chromium.staticMentions}/${up.chromium.applicable}** | 原生解析器适用静态提及：**${up.native.anyStaticMentions}/${up.native.anyApplicable}**（Android **${up.native.android.staticMentions}/${up.native.android.applicable}**、iOS **${up.native.ios.staticMentions}/${up.native.ios.applicable}**、macOS **${up.native.macos.staticMentions}/${up.native.macos.applicable}**）`,
    '',
    '| 单元分族 | 总数 | 测试静态提及 | Web Chromium (`命中/适用`) | Android 解析 (`命中/适用`) | iOS 解析 (`命中/适用`) | macOS 解析 (`命中/适用`) |',
    '| :--- | ---: | ---: | :---: | :---: | :---: | :---: |',
  ];
  for (const [fam, st] of Object.entries(up.byFamily)) {
    lines.push(
      `| ${fam} | ${st.total} | ${st.withTests}/${st.total} | ${fmtRatioPair(st.withChromium, st.chromiumApplicable)} | ${fmtRatioPair(st.withAndroid, st.androidApplicable)} | ${fmtRatioPair(st.withIos, st.iosApplicable)} | ${fmtRatioPair(st.withMacos, st.macosApplicable)} |`,
    );
  }
  lines.push(
    '',
    '## 1. 全量 110 检测单元实时适用与静态提及明细（`001` – `110`）',
    '',
    '| # | 检测单元 ID | 分族 | 归属模块 | 权威适用平台 | 测试文件提及 | Web Chromium 提及 | 原生解析提及 (`And / iOS / Mac`) | 现存代表测试路径 |',
    '| :-: | :--- | :--- | :--- | :---: | ---: | :---: | :---: | :--- |',
  );
  const fmtTri = (v) => (v === null ? 'N/A' : v ? '✓' : '-');
  up.units.forEach((u, idx) => {
    const num = String(idx + 1).padStart(3, '0');
    const chrCell = u.chromiumApplicable ? String(u.chromiumFileCount) : 'N/A';
    const natCell = `${fmtTri(u.nativeParsers.android)} / ${fmtTri(u.nativeParsers.ios)} / ${fmtTri(u.nativeParsers.macos)}`;
    const sampleCell = u.sampleTestFiles.length > 0 ? u.sampleTestFiles.map((f) => `\`${f}\``).join(', ') : '-';
    lines.push(
      `| \`${num}\` | \`${u.id}\` | ${u.family} | \`${u.module}\` | ${fmtPlatformList(u.applicablePlatforms)} | ${u.testFileCount} | ${chrCell} | ${natCell} | ${sampleCell} |`,
    );
  });
  return lines.join('\n');
}

export function replaceAutoBlock(docText, blockBody, docRelPath) {
  const startIdx = docText.indexOf(AUTO_METRICS_BEGIN);
  const endIdx = docText.indexOf(AUTO_METRICS_END);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(`Missing or malformed auto-generated metrics markers in ${docRelPath}`);
  }
  if (docText.indexOf(AUTO_METRICS_BEGIN, startIdx + AUTO_METRICS_BEGIN.length) !== -1) {
    throw new Error(`Duplicate ${AUTO_METRICS_BEGIN} marker in ${docRelPath}`);
  }
  if (docText.indexOf(AUTO_METRICS_END, endIdx + AUTO_METRICS_END.length) !== -1) {
    throw new Error(`Duplicate ${AUTO_METRICS_END} marker in ${docRelPath}`);
  }
  const before = docText.slice(0, startIdx + AUTO_METRICS_BEGIN.length);
  const after = docText.slice(endIdx);
  return `${before}\n${blockBody}\n${after}`;
}

export function computeExpectedDocContents(root = REPO_ROOT, report = generateTestMetricsReport(root)) {
  const targets = [
    { rel: 'docs/TESTING_ARCHITECTURE.md', body: renderTestingArchitectureAutoBlock(report) },
    { rel: 'docs/RULE_TEST_LEDGER.md', body: renderRuleLedgerAutoBlock(report) },
  ];
  return targets.map(({ rel, body }) => {
    const abs = join(root, rel);
    if (!existsSync(abs)) {
      throw new Error(`Managed doc not found: ${rel}`);
    }
    const current = readFileSync(abs, 'utf8');
    const expected = replaceAutoBlock(current, body, rel);
    return { rel, abs, current, expected, changed: current !== expected };
  });
}

export function syncDocs(root = REPO_ROOT, report = generateTestMetricsReport(root)) {
  const results = computeExpectedDocContents(root, report);
  for (const r of results) {
    if (r.changed) writeFileSync(r.abs, r.expected, 'utf8');
  }
  return results;
}

export function checkDocs(root = REPO_ROOT, report = generateTestMetricsReport(root)) {
  const results = computeExpectedDocContents(root, report);
  const mismatches = results.filter((r) => r.changed).map((r) => r.rel);
  return { ok: mismatches.length === 0, mismatches, results };
}

export function formatMetricsMarkdown(report) {
  const { denominator: d, tiers: t, staticAssets: sa, modules, unitProgress: up } = report;
  const lines = [
    '# `ui-caliper` 全仓测试质量三口径与 15 模块 / 110 单元核算报告', '',
    '## 1. 全仓三口径剥离核算总表', '',
    `- 生产 TS 分母 (\`src/**/*.ts\`): **${d.srcFiles}** 文件 / **${d.srcPhysical.toLocaleString('en-US')}** 物理行 / **${d.srcSloc.toLocaleString('en-US')}** 非空 SLOC`,
    `- 全栈原生附注: Swift 生产 **${d.fullStackRef.swiftSrcSloc.toLocaleString('en-US')}** SLOC、Swift 单测 **${d.fullStackRef.swiftTestSloc.toLocaleString('en-US')}** SLOC、构建链接脚本 **${d.fullStackRef.linkerScriptsSloc}** SLOC`, '',
    '| 口径 | TS 文件数 | 非空 SLOC | 物理总行 | 测试 : 业务比 (SLOC) |',
    '| :--- | ---: | ---: | ---: | :---: |',
    `| **口径 I (All Test & Eval TS)** | ${t.tier1AllTestEvalTs.files} | ${t.tier1AllTestEvalTs.sloc.toLocaleString('en-US')} | ${t.tier1AllTestEvalTs.physical.toLocaleString('en-US')} | **${t.tier1AllTestEvalTs.ratio.toFixed(3)}×** |`,
    `| **口径 II (剔除 Fixtures TS)** | ${t.tier2ExclFixtures.files} | ${t.tier2ExclFixtures.sloc.toLocaleString('en-US')} | ${t.tier2ExclFixtures.physical.toLocaleString('en-US')} | **${t.tier2ExclFixtures.ratio.toFixed(3)}×** |`,
    `| **口径 III (纯实质断言口径)** | ${t.tier3PureSubstantive.files} | ${t.tier3PureSubstantive.sloc.toLocaleString('en-US')} | ${t.tier3PureSubstantive.physical.toLocaleString('en-US')} | **${t.tier3PureSubstantive.ratio.toFixed(3)}×** |`, '',
    `- 非代码静态数据资产 (\`test/fixtures/**/*.{json,xml,png}\`): **${sa.totalFiles}** 文件 / **${(sa.totalBytes / 1024).toFixed(1)} KB**（计入代码口径 SLOC = **${sa.staticAssetCodeSloc}**）`, '',
    '## 2. 15 大实质业务模块规模与密度趋势（中性统计，非补行任务单）', '',
    '| 排名 | 模块 | `src` 文件 | `src` SLOC (`占比`) | 口径 I | 口径 II | 口径 III SLOC (`占比`) | 口径 III 倍数 |',
    '| :-: | :--- | ---: | ---: | ---: | ---: | ---: | :---: |',
  ];
  modules.forEach((m, i) => {
    lines.push(
      `| ${i + 1} | \`${m.module}\` | ${m.srcFiles} | ${m.srcSloc.toLocaleString('en-US')} (${m.srcSlocSharePct.toFixed(1)}%) | ${Math.round(m.tier1Sloc).toLocaleString('en-US')} (${m.tier1Ratio.toFixed(2)}×) | ${Math.round(m.tier2Sloc).toLocaleString('en-US')} (${m.tier2Ratio.toFixed(2)}×) | ${Math.round(m.tier3Sloc).toLocaleString('en-US')} (${m.tier3SlocSharePct.toFixed(1)}%) | **${m.tier3Ratio.toFixed(2)}×** |`,
    );
  });
  lines.push(
    '', '## 3. 110 检测单元静态提及汇总（受权威平台适用性过滤，非用例级动态执行证明）', '',
    `- 权威检测单元总数: **${up.totalUnits}** | 有测试文件静态提及: **${up.withTestsCount}/${up.totalUnits}** | Web Chromium 适用静态提及: **${up.chromium.staticMentions}/${up.chromium.applicable}** | 原生三端解析器适用静态提及: **${up.native.anyStaticMentions}/${up.native.anyApplicable}**（Android **${up.native.android.staticMentions}/${up.native.android.applicable}**、iOS **${up.native.ios.staticMentions}/${up.native.ios.applicable}**、macOS **${up.native.macos.staticMentions}/${up.native.macos.applicable}**）`, '',
    '| 单元分族 | 总数 | 台账登记 | 测试静态提及 | Web Chromium (`命中/适用`) | Android (`命中/适用`) | iOS (`命中/适用`) | macOS (`命中/适用`) |',
    '| :--- | ---: | ---: | ---: | :---: | :---: | :---: | :---: |',
  );
  for (const [fam, st] of Object.entries(up.byFamily)) {
    lines.push(
      `| ${fam} | ${st.total} | ${st.inLedger} | ${st.withTests} | ${fmtRatioPair(st.withChromium, st.chromiumApplicable)} | ${fmtRatioPair(st.withAndroid, st.androidApplicable)} | ${fmtRatioPair(st.withIos, st.iosApplicable)} | ${fmtRatioPair(st.withMacos, st.macosApplicable)} |`,
    );
  }
  return `${lines.join('\n')}\n`;
}

const resolveReal = (p) => {
  try { return realpathSync(p); } catch { return resolve(p); }
};

if (process.argv[1] && resolveReal(process.argv[1]) === resolveReal(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  let format = 'markdown';
  let mode = 'print';
  let targetRoot = REPO_ROOT;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--json') format = 'json';
    else if (args[i] === '--format' && args[i + 1]) format = args[++i];
    else if (args[i] === '--sync-docs') mode = 'sync';
    else if (args[i] === '--check-docs') mode = 'check';
    else if (args[i] === '--root' && args[i + 1]) targetRoot = resolve(args[++i]);
  }
  const report = generateTestMetricsReport(targetRoot);
  if (mode === 'sync') {
    const results = syncDocs(targetRoot, report);
    const updated = results.filter((r) => r.changed).map((r) => r.rel);
    process.stdout.write(
      updated.length > 0
        ? `Synced auto-generated metrics in: ${updated.join(', ')}\n`
        : 'All managed docs are already up to date.\n',
    );
  } else if (mode === 'check') {
    const { ok, mismatches } = checkDocs(targetRoot, report);
    if (!ok) {
      process.stderr.write(
        `Docs out of sync with report-test-metrics.mjs: ${mismatches.join(', ')}.\nRun \`node scripts/report-test-metrics.mjs --sync-docs\` to update.\n`,
      );
      process.exit(1);
    }
    process.stdout.write('Managed docs are byte-for-byte synchronized with report-test-metrics.mjs.\n');
  } else {
    process.stdout.write(format === 'json' ? `${JSON.stringify(report, null, 2)}\n` : formatMetricsMarkdown(report));
  }
}
