#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

export const SUBSTANTIVE_MODULES = Object.freeze([
  'core/rules', 'core/rails', 'core/optical', 'core/tokens', 'core/advisories',
  'core/dynamic', 'core/spatial+pipeline+evidence', 'adapters/web', 'adapters/ios',
  'adapters/android', 'adapters/macos', 'adapters/native-shared', 'report/diff',
  'interfaces/mcp+cli+sdk', 'runtime',
]);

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
          if (ts.isPropertyAssignment(prop) && (ts.isIdentifier(prop.name) || ts.isStringLiteralLike(prop.name))) {
            if (!exclude.has(prop.name.text)) keys.push(prop.name.text);
          }
        }
        out.set(n.name.text, keys);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

function loadCanonical110Units(root) {
  const rules = extractConstStringArrays(join(root, 'src/core/rule-catalog.ts'), new Set(['CORE_FINDING_RULES', 'EXTENDED_ONLY_FINDING_RULES']));
  const l1Keys = extractObjectLiteralKeys(join(root, 'src/core/guideline-catalog.ts'), new Set(['GUIDELINE_CATALOG']), new Set(['version'])).get('GUIDELINE_CATALOG') ?? [];
  const l3 = extractObjectLiteralKeys(join(root, 'src/core/advisories/catalog.ts'), new Set(['AI_SLOP_SIGNAL_CATALOG', 'CRAFT_ADVISORY_CATALOG']));
  const rcKeys = extractObjectLiteralKeys(join(root, 'src/core/attribution/catalog.ts'), new Set(['ROOT_CAUSE_CATALOG'])).get('ROOT_CAUSE_CATALOG') ?? [];

  const units = [];
  const add = (family, mod, ids) => ids.forEach((id) => units.push({ id, family, module: mod }));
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

function directoryPriorModule(p) {
  if (/^test\/matrix\/l0-rails\//.test(p)) return 'core/rails';
  if (/^test\/matrix\/l0-(?:optical|optical-deep)\//.test(p) || /^test\/optics-gt\//.test(p) || /^test\/kit\/pixel-synth\//.test(p)) return 'core/optical';
  if (/^test\/matrix\/l0-(?:spacing|typography|dom-layers)\//.test(p) || /^test\/matrix\/l1-guidelines\//.test(p) || /^test\/kit\/(?:scene-dsl|lookalikes)\//.test(p)) return 'core/rules';
  if (/^test\/matrix\/(?:l0-chromium-e2e|adapters-web)\//.test(p) || /^test\/kit\/browser-pool\//.test(p)) return 'adapters/web';
  if (/^test\/matrix\/adapters-native\//.test(p)) return 'adapters/native-shared';
  if (/^test\/matrix\/l2-specs-tokens\//.test(p)) return 'core/tokens';
  if (/^test\/matrix\/l3-advisories\//.test(p)) return 'core/advisories';
  if (/^test\/matrix\/(?:dynamic-attribution|root-cause-e2e)\//.test(p)) return 'core/dynamic';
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

function compute110UnitProgress(root, units, testFiles) {
  const ledgerPath = join(root, 'docs/RULE_TEST_LEDGER.md');
  const ledgerText = existsSync(ledgerPath) ? readFileSync(ledgerPath, 'utf8') : '';
  const corpus = testFiles.map((f) => {
    const rel = normRel(root, f);
    const text = readFileSync(f, 'utf8');
    return {
      isChromium: /\.(?:chromium|integration)\.test\.ts$/.test(rel),
      hasAndroid: /parseAndroid|android-xml|android\.xml/.test(text),
      hasIos: /parseIos|ios-wda|ios\.json/.test(text),
      hasMacos: /parseMacOS|buildMacOSSnapshot|macos-ax|macos\.json/.test(text),
      text,
    };
  });

  const rows = units.map((u) => {
    const tok = u.id.includes('.') ? u.id.split('.').pop() : u.id;
    const needle = u.id === 'dtcg-tokens-import' ? 'dtcg' : u.id === 'cross-state-and-regression-diff' ? 'compareCrossStateViews' : tok;
    const hits = corpus.filter((t) =>
      t.text.includes(`'${u.id}'`) || t.text.includes(`"${u.id}"`) ||
      (needle && needle.length >= 4 && (t.text.includes(`'${needle}'`) || t.text.includes(`"${needle}"`) || t.text.includes(needle))),
    );
    return {
      id: u.id, family: u.family, module: u.module,
      inLedger: ledgerText.includes(u.id) || (needle ? ledgerText.includes(needle) : false),
      testFileCount: hits.length,
      chromiumFileCount: hits.filter((t) => t.isChromium).length,
      nativeParsers: {
        android: hits.some((t) => t.hasAndroid),
        ios: hits.some((t) => t.hasIos),
        macos: hits.some((t) => t.hasMacos),
      },
    };
  });

  const byFamily = {};
  for (const r of rows) {
    const acc = byFamily[r.family] ?? { total: 0, withTests: 0, withChromium: 0, withNative: 0, inLedger: 0 };
    acc.total++;
    if (r.testFileCount > 0) acc.withTests++;
    if (r.chromiumFileCount > 0) acc.withChromium++;
    if (r.nativeParsers.android || r.nativeParsers.ios || r.nativeParsers.macos) acc.withNative++;
    if (r.inLedger) acc.inLedger++;
    byFamily[r.family] = acc;
  }

  return {
    totalUnits: rows.length,
    withTestsCount: rows.filter((u) => u.testFileCount > 0).length,
    withChromiumCount: rows.filter((u) => u.chromiumFileCount > 0).length,
    withNativeCount: rows.filter((u) => u.nativeParsers.android || u.nativeParsers.ios || u.nativeParsers.macos).length,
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
  const modules = SUBSTANTIVE_MODULES.map((mod) => {
    const s = srcByMod[mod];
    const t = modTiers[mod];
    return {
      module: mod, srcFiles: s.srcFiles, srcSloc: s.srcSloc,
      tier1Sloc: r1(t.tier1), tier1Ratio: r3(t.tier1 / s.srcSloc),
      tier2Sloc: r1(t.tier2), tier2Ratio: r3(t.tier2 / s.srcSloc),
      tier3Sloc: r1(t.tier3), tier3Ratio: r3(t.tier3 / s.srcSloc),
      gapTo15x: Math.max(0, Math.ceil(s.srcSloc * 1.5 - t.tier3)),
      gapTo20x: Math.max(0, Math.ceil(s.srcSloc * 2.0 - t.tier3)),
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
      tier1AllTestEvalTs: { ...tierAcc.tier1, ratio: r3(tierAcc.tier1.sloc / totalSrcSloc) },
      tier2ExclFixtures: { ...tierAcc.tier2, ratio: r3(tierAcc.tier2.sloc / totalSrcSloc) },
      tier3PureSubstantive: { ...tierAcc.tier3, ratio: r3(tierAcc.tier3.sloc / totalSrcSloc) },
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

export function formatMetricsMarkdown(report) {
  const { denominator: d, tiers: t, staticAssets: sa, modules, unitProgress: up } = report;
  const lines = [
    '# `ui-caliper` 全仓测试质量三口径与 15 模块 / 110 单元核算报告', '',
    '## 1. 全仓三口径剥离核算总表', '',
    `- 生产 TS 分母 (\`src/**/*.ts\`): **${d.srcFiles}** 文件 / **${d.srcPhysical.toLocaleString()}** 物理行 / **${d.srcSloc.toLocaleString()}** 非空 SLOC`,
    `- 全栈原生附注: Swift 生产 **${d.fullStackRef.swiftSrcSloc.toLocaleString()}** SLOC、Swift 单测 **${d.fullStackRef.swiftTestSloc.toLocaleString()}** SLOC、构建链接脚本 **${d.fullStackRef.linkerScriptsSloc}** SLOC`, '',
    '| 口径 | TS 文件数 | 非空 SLOC | 物理总行 | 测试 : 业务比 (SLOC) |',
    '| :--- | ---: | ---: | ---: | :---: |',
    `| **口径 I (All Test & Eval TS)** | ${t.tier1AllTestEvalTs.files} | ${t.tier1AllTestEvalTs.sloc.toLocaleString()} | ${t.tier1AllTestEvalTs.physical.toLocaleString()} | **${t.tier1AllTestEvalTs.ratio.toFixed(3)}×** |`,
    `| **口径 II (剔除 Fixtures TS)** | ${t.tier2ExclFixtures.files} | ${t.tier2ExclFixtures.sloc.toLocaleString()} | ${t.tier2ExclFixtures.physical.toLocaleString()} | **${t.tier2ExclFixtures.ratio.toFixed(3)}×** |`,
    `| **口径 III (纯实质断言口径)** | ${t.tier3PureSubstantive.files} | ${t.tier3PureSubstantive.sloc.toLocaleString()} | ${t.tier3PureSubstantive.physical.toLocaleString()} | **${t.tier3PureSubstantive.ratio.toFixed(3)}×** |`, '',
    `- 非代码静态数据资产 (\`test/fixtures/**/*.{json,xml,png}\`): **${sa.totalFiles}** 文件 / **${(sa.totalBytes / 1024).toFixed(1)} KB**（计入代码口径 SLOC = **${sa.staticAssetCodeSloc}**）`, '',
    '## 2. 15 大实质业务模块达标与缺口排序表（按口径 III 倍数升序）', '',
    '| 排名 | 模块 | `src` 文件 | `src` SLOC | 口径 I | 口径 II | 口径 III SLOC | 口径 III 倍数 | 距 `1.5×` 缺口 | 距 `2.0×` 缺口 |',
    '| :-: | :--- | ---: | ---: | ---: | ---: | ---: | :---: | ---: | ---: |',
  ];
  modules.forEach((m, i) => {
    lines.push(`| ${i + 1} | \`${m.module}\` | ${m.srcFiles} | ${m.srcSloc.toLocaleString()} | ${Math.round(m.tier1Sloc).toLocaleString()} (${m.tier1Ratio.toFixed(2)}×) | ${Math.round(m.tier2Sloc).toLocaleString()} (${m.tier2Ratio.toFixed(2)}×) | ${Math.round(m.tier3Sloc).toLocaleString()} | **${m.tier3Ratio.toFixed(2)}×** | ${m.gapTo15x.toLocaleString()} | ${m.gapTo20x.toLocaleString()} |`);
  });
  lines.push(
    '', '## 3. 110 检测单元五证覆盖进度汇总', '',
    `- 权威生产目录单元总数: **${up.totalUnits}** | 有测试引用: **${up.withTestsCount}/${up.totalUnits}** | 有 Chromium E2E: **${up.withChromiumCount}/${up.totalUnits}** | 有原生三端解析引用: **${up.withNativeCount}/${up.totalUnits}**`, '',
    '| 单元分族 | 总数 | 台账登记 | 测试覆盖 | Chromium E2E | 原生三端引用 |',
    '| :--- | ---: | ---: | ---: | ---: | ---: |',
  );
  for (const [fam, st] of Object.entries(up.byFamily)) {
    lines.push(`| ${fam} | ${st.total} | ${st.inLedger} | ${st.withTests} | ${st.withChromium} | ${st.withNative} |`);
  }
  return `${lines.join('\n')}\n`;
}

const resolveReal = (p) => {
  try { return realpathSync(p); } catch { return resolve(p); }
};

if (process.argv[1] && resolveReal(process.argv[1]) === resolveReal(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  let format = 'markdown';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--json') format = 'json';
    else if (args[i] === '--format' && args[i + 1]) format = args[++i];
  }
  const report = generateTestMetricsReport(REPO_ROOT);
  process.stdout.write(format === 'json' ? `${JSON.stringify(report, null, 2)}\n` : formatMetricsMarkdown(report));
}
