import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { formatConfidenceScoreLabel } from '../src/core/evidence/confidence.js';
import { analyzeRailGrid } from '../src/core/rails/analyze.js';
import { formatOverlayFindingBadge } from '../src/core/rails/overlay-dto.js';
import { FINDING_RULES, RULE_CATALOG } from '../src/core/rule-catalog.js';
import { SpacingEvalSession } from '../src/core/rules/spacing/context.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { FindingRule, LayoutFinding } from '../src/core/types/l0/finding.js';
import type { PageScanResult } from '../src/core/types/scan.js';
import { extractVisualAtomsInBrowser as browserEntry } from '../src/index.js';
import { describeFinding, toReportFinding } from '../src/report/finding-evidence.js';
import { violations } from './support/architecture.js';
import {
  compileTestBrowserEntry,
  makeFrozenActionFixture,
  makeFrozenBreakFixture,
  makeFrozenCoverFixture,
  makeFrozenPinFixture,
  makeFrozenPlotFixture,
} from './support/step-b-fixtures.js';

const REPO_ROOT = resolve(__dirname, '..');
const CJK_RE = /[\u4e00-\u9fff]/;

function isAllowedCoreImport(file: string, spec: string): boolean {
  if (spec.startsWith('node:')) return true;
  if (!spec.startsWith('./') && !spec.startsWith('../')) return false;
  const target = resolve(dirname(file), spec);
  return target.startsWith(join(REPO_ROOT, 'src', 'core') + sep);
}

function* sourceFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* sourceFiles(path);
    else if (entry.name.endsWith('.ts')) yield path;
  }
}

function moduleReferences(path: string, source: string) {
  const imports: string[] = [];
  const augmentations: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isModuleDeclaration(node) && ts.isStringLiteral(node.name)) {
      augmentations.push(node.name.text);
    } else if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) imports.push(node.moduleSpecifier.text);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      imports.push(node.argument.literal.text);
    } else if (ts.isExternalModuleReference(node) && ts.isStringLiteralLike(node.expression)) {
      imports.push(node.expression.text);
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      const arg = node.arguments[0];
      imports.push(arg && ts.isStringLiteralLike(arg) ? arg.text : '<dynamic>');
    }
    ts.forEachChild(node, visit);
  }
  visit(ts.createSourceFile(path, source, ts.ScriptTarget.Latest));
  return { imports, augmentations };
}

function makeSyntheticAtom(id: string, testId?: string): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: `button "${id}"`,
    selector: `#${id}`,
    ...(testId ? { testId } : {}),
    regionId: 'main',
    ancestorAtomIds: [],
    rect: {
      left: 20,
      top: 20,
      right: 120,
      bottom: 56,
      width: 100,
      height: 36,
      midX: 70,
      midY: 38,
    },
  };
}

function makeSyntheticFinding(rule: FindingRule): LayoutFinding {
  const entry = RULE_CATALOG[rule];
  const atom = makeSyntheticAtom('sub');
  const anchor = makeSyntheticAtom('anc');
  return {
    id: 'F1',
    rule,
    axis: entry.axis,
    severity: 'warn',
    subject: atom,
    anchor,
    deltaPx: 3,
    crossRegion: false,
    message: `Synthetic English diagnostic for ${rule}`,
    ...(entry.axis === 'optical'
      ? {
          opticalMetrics: {
            pillRect: atom.rect,
            inkRect: {
              left: 30,
              top: 28,
              right: 110,
              bottom: 46,
              width: 80,
              height: 18,
              midX: 70,
              midY: 37,
            },
            topGap: 8,
            bottomGap: 10,
            asymmetry: 2,
            leftGap: 10,
            rightGap: 10,
            horizontalAsymmetry: 0,
            textLeftInset: 10,
            hasDescender: false,
            contrastRatio: 3.1,
            unit: 'px',
          },
        }
      : {}),
    ...(entry.axis === 'spacing'
      ? {
          spacingMetrics: {
            kind: 'gap',
            direction: 'horizontal',
            measuredPx: 14,
            expectedPx: 12,
            highlightRect: atom.rect,
            unit: 'px',
          },
        }
      : {}),
  };
}

describe('Architecture & SSOT Permanent Guards', () => {
  it('enforces the five layers, real paths, tier closure, cycles and size', () => {
    expect(violations(REPO_ROOT)).toEqual([]);
  });

  it('requires a real browser callable in Vitest, not a toString disguise', () => {
    const f = browserEntry;
    const text = Function.prototype.toString.call(f);
    expect(Object.hasOwn(f, 'toString')).toBe(false);
    expect(String(f)).toBe(text);
    const run = (arg: string, env: object) =>
      runInNewContext('(' + text + ')(' + arg + ')', env, {
        timeout: 1500,
        contextCodeGeneration: { strings: false, wasm: false },
      });
    expect(typeof runInNewContext('(' + text + ')', Object.create(null))).toBe('function');
    const env = {
      performance: { now: () => 1 },
      window: { innerWidth: 1024, innerHeight: 768, getComputedStyle: () => ({}) },
      document: { documentElement: {}, body: {}, querySelector: () => null },
    };
    expect(JSON.parse(run('{rootSelector:"#missing",returnJsonString:true}', env)).atoms).toEqual([]);
    expect(runInNewContext('(function f(o){return leaked(o)})', {})).toBeTypeOf('function');
    expect(() => runInNewContext('(function f(o){return leaked(o)})({})', {})).toThrow(/leaked/);
  });

  it('verifies all 10 browser programs link cleanly and match check-product when dist is built', () => {
    const linker = createRequire(import.meta.url)(join(REPO_ROOT, 'scripts/link-browser.cjs')) as {
      names: readonly string[];
      link: (name: string) => { source: string; map: string };
    };
    expect(linker.names).toHaveLength(10);
    for (const name of linker.names) {
      const { source } = linker.link(name);
      const fn = runInNewContext('(' + source + ')', Object.create(null), {
        timeout: 1500,
        contextCodeGeneration: { strings: false, wasm: false },
      });
      expect(typeof fn).toBe('function');
      expect(Function.prototype.toString.call(fn)).toBe(source);
    }
    if (existsSync(join(REPO_ROOT, 'dist/adapters/web/programs/extractVisualAtomsInBrowser.js'))) {
      execFileSync(process.execPath, [join(REPO_ROOT, 'scripts/check-product.mjs')], {
        cwd: REPO_ROOT,
        stdio: 'pipe',
      });
    }
  }, 20_000);

  it('keeps AGENTS.md within 28 KiB to reserve 4 KiB for global instructions', () => {
    const bytes = Buffer.byteLength(readFileSync(join(REPO_ROOT, 'AGENTS.md'), 'utf8'), 'utf8');
    expect(bytes, 'AGENTS.md exceeds 28 KiB. Move detailed guidance to docs/ and link it from AGENTS.md.')
      .toBeLessThanOrEqual(28 * 1024);
  });

  it('checks core dependencies recursively and rejects cross-layer module augmentation', () => {
    const src = join(REPO_ROOT, 'src');
    const layer = (file: string) => relative(src, file).split(sep)[0];
    const violations: string[] = [];
    let coreFiles = 0;
    for (const file of sourceFiles(src)) {
      const { imports, augmentations } = moduleReferences(file, readFileSync(file, 'utf8'));
      const targetLayer = (spec: string) => layer(resolve(dirname(file), spec));
      if (layer(file) === 'core') {
        coreFiles++;
        for (const spec of imports) {
          if (isAllowedCoreImport(file, spec)) continue;
          violations.push(file + ' imports ' + spec);
        }
      }
      for (const spec of augmentations) {
        if (!spec.startsWith('.') || targetLayer(spec) !== layer(file)) {
          violations.push(file + ' augments ' + spec);
        }
      }
    }
    expect(coreFiles).toBeGreaterThan(0);
    expect(violations).toEqual([]);
  });

  it('resolves parent-relative imports from nested core modules before checking the boundary', () => {
    const file = join(REPO_ROOT, 'src', 'core', 'sub', 'x.ts');
    expect(isAllowedCoreImport(file, '../geometry.js')).toBe(true);
    expect(isAllowedCoreImport(file, '../../adapters/web/browser.js')).toBe(false);
    expect(isAllowedCoreImport(file, '../../core-other/x.js')).toBe(false);
  });

  it('recognizes type-only, dynamic and augmentation references without parsing comments as code', () => {
    expect(moduleReferences('example.ts', `
      // import 'ignore';
      export type { T } from './types.js';
      type X = import('../report/a.js').X;
      void import('../runtime/b.js');
      declare module '../core/types.js' { interface CaptureSnapshot {} }
    `)).toEqual({
      imports: ['./types.js', '../report/a.js', '../runtime/b.js'],
      augmentations: ['../core/types.js'],
    });
  });

  it('enforces src/interfaces/request-schema.ts never imports ../adapters/*', () => {
    const schemaPath = join(REPO_ROOT, 'src', 'interfaces', 'request-schema.ts');
    const content = readFileSync(schemaPath, 'utf8');
    const specs = moduleReferences(schemaPath, content).imports;
    const forbidden = specs.filter((spec) => spec.startsWith('../adapters/'));
    expect(forbidden).toEqual([]);
  });

  it('guarantees RULE_CATALOG covers 100% of FINDING_RULES and --lang en core labels/descriptions have zero leaked Chinese', () => {
    expect(FINDING_RULES.length).toBe(42);
    const catalogKeys = Object.keys(RULE_CATALOG).sort();
    const expectedKeys = [...FINDING_RULES].sort();
    expect(catalogKeys).toEqual(expectedKeys);

    const syntheticView: PageScanResult = {
      url: 'https://example.test/',
      title: 'Test',
      platform: 'web',
      unit: 'px',
      scaleFactor: 1,
      viewport: { id: 'desk', label: 'Desktop', width: 1280, height: 800 },
      analysis: {
        viewport: { width: 1280, height: 800 },
        xRails: [],
        yRails: [],
        decisions: [],
        findings: [],
        metrics: {
          totalAtoms: 2,
          totalXRails: 0,
          totalYRails: 0,
          strongXRails: 0,
          strongYRails: 0,
          alignedEdgeCount: 0,
          offRailEdgeCount: 0,
          newRailEdgeCount: 0,
          railCoverageRatio: 0,
          offRailRatio: 0,
          findingCount: 1,
          crossRegionFindingCount: 0,
          gridScore: 95,
        },
        perf: { atomsExtracted: 2, xRailCount: 0, yRailCount: 0, analysisTimeMs: 1 },
      },
      scannedAt: '2026-12-19T00:00:00.000Z',
    };

    const leaks: string[] = [];
    for (const rule of FINDING_RULES) {
      const entry = RULE_CATALOG[rule];
      expect(entry.rule).toBe(rule);
      expect(entry.applicablePlatforms.length).toBeGreaterThan(0);

      const finding = makeSyntheticFinding(rule);
      const reportFinding = toReportFinding(finding, syntheticView);
      const described = describeFinding(reportFinding, 'en', 'px');
      for (const field of [described.basis, described.assessment, described.delta]) {
        if (CJK_RE.test(field)) {
          leaks.push(`describeFinding(${rule}, 'en') leaked CJK: "${field}"`);
        }
      }

      const badge = formatOverlayFindingBadge(finding, 'px');
      if (CJK_RE.test(badge)) {
        leaks.push(`formatOverlayFindingBadge(${rule}) leaked CJK: "${badge}"`);
      }
    }

    for (const conf of ['normal', 'low-coverage', 'unscorable'] as const) {
      for (const style of ['badge', 'hud', 'cli'] as const) {
        const label = formatConfidenceScoreLabel(88, conf, conf === 'unscorable' ? 0 : 12, 'en', style);
        if (CJK_RE.test(label)) {
          leaks.push(`formatConfidenceScoreLabel(${conf}, en, ${style}) leaked CJK: "${label}"`);
        }
      }
    }

    expect(leaks).toEqual([]);
  });

  it('propagates structured testId onto AtomDecision without selector regex parsing', () => {
    const atom = makeSyntheticAtom('cta', 'hero-primary-cta');
    const analysis = analyzeRailGrid([atom], { width: 1280, height: 800 });
    expect(analysis.decisions).toHaveLength(1);
    expect(analysis.decisions[0].testId).toBe('hero-primary-cta');
  });

  it('keeps docs/corpus/sites.json valid and byte-for-byte synchronized with docs/ONLINE_SITE_CORPUS.md', async () => {
    const { validateCorpus, generateMarkdown } = (await import(
      // @ts-expect-error -- untyped ESM helper script
      '../scripts/sync-corpus-doc.mjs'
    )) as {
      validateCorpus: (data: unknown, rawText: string) => string[];
      generateMarkdown: (data: unknown) => string;
    };
    const jsonPath = join(REPO_ROOT, 'docs', 'corpus', 'sites.json');
    const mdPath = join(REPO_ROOT, 'docs', 'ONLINE_SITE_CORPUS.md');
    const rawJson = readFileSync(jsonPath, 'utf8');
    const data = JSON.parse(rawJson);

    expect(validateCorpus(data, rawJson)).toEqual([]);
    const currentMd = readFileSync(mdPath, 'utf8');
    const expectedMd = generateMarkdown(data);
    expect(currentMd).toBe(expectedMd);
  });

  it('rejects report node:* builtins (except node:path), non-web playwright, tier re-exports, and unauthorized createRequire', () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'caliper-arch-guard-'));
    try {
      const write = (relPath: string, content: string) => {
        const full = join(tmpRoot, relPath);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, content);
      };
      write('AGENTS.md', '# tiny\n');
      write('tsconfig.json', JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          strict: true,
        },
      }));
      write('scripts/link-browser.cjs', "module.exports = { names: ['extractVisualAtomsInBrowser'] };\n");
      write('src/index.ts', 'export const ok = 1;\n');
      write('src/core/types/l1/guideline.ts', 'export type GuidelineProfile = "off";\n');
      write('src/core/rules/dom/analyze.ts', "export * from '../../types/l1/guideline.js';\n");
      write('src/core/rails/analyze.ts', "export * from '../types/l1/guideline.js';\n");
      write('src/core/rules/spacing/analyze.ts', "export { type GuidelineProfile } from '../../types/l1/guideline.js';\n");
      write('src/core/optical/analyze.ts', "export * from '../types/l1/guideline.js';\n");
      write('src/report/ok.ts', "import { basename } from 'node:path';\nexport const b = basename('a/b');\n");
      write('src/report/bad-fs.ts', "import { readFileSync } from 'node:fs';\nexport const r = readFileSync;\n");
      write('src/report/bad-reexport.ts', "export { readFileSync } from 'node:fs';\n");
      write('src/report/bad-os.ts', "import { tmpdir } from 'node:os';\nexport const t = tmpdir;\n");
      write('src/interfaces/requests/bad.ts', "import { readFileSync } from 'node:fs';\nexport const r = readFileSync;\n");
      write('src/adapters/android/bad.ts', "import { chromium } from 'playwright';\nexport const c = chromium;\n");
      write('src/adapters/ios/bad.ts', "import { chromium } from 'playwright';\nexport const c = chromium;\n");
      write('src/adapters/macos/bad.ts', "import { chromium } from 'playwright';\nexport const c = chromium;\n");
      write('src/adapters/web/ok-pw.ts', "import type { Page } from 'playwright';\nexport type P = Page;\n");
      write(
        'src/adapters/web/programs/extractVisualAtomsInBrowser.ts',
        "import { createRequire } from 'node:module';\nconst { load } = createRequire(import.meta.url)('../../../../scripts/link-browser.cjs');\nexport const extractVisualAtomsInBrowser = load('extractVisualAtomsInBrowser');\n",
      );
      write(
        'src/adapters/web/programs/rogue.ts',
        "import { createRequire } from 'node:module';\nexport const x = createRequire(import.meta.url)('../../../../scripts/link-browser.cjs');\n",
      );
      write(
        'src/runtime/aliased-require.ts',
        "import { createRequire as cr } from 'node:module';\nexport const x = cr(import.meta.url);\n",
      );
      write(
        'src/runtime/bracket-require.ts',
        "import * as mod from 'node:module';\nexport const x = mod['createRequire'];\n",
      );

      const found = violations(tmpRoot);
      expect(found).toContain('core/rules/dom/analyze.ts tier -> core/types/l1/guideline.ts');
      expect(found).toContain('core/rails/analyze.ts tier -> core/types/l1/guideline.ts');
      expect(found).toContain('core/rules/spacing/analyze.ts tier -> core/types/l1/guideline.ts');
      expect(found).toContain('core/optical/analyze.ts tier -> core/types/l1/guideline.ts');
      expect(found).toContain('report/bad-fs.ts report external node:fs');
      expect(found).toContain('report/bad-reexport.ts report external node:fs');
      expect(found).toContain('report/bad-os.ts report external node:os');
      expect(found).toContain('interfaces/requests/bad.ts request external node:fs');
      expect(found).toContain('adapters/android/bad.ts external playwright');
      expect(found).toContain('adapters/ios/bad.ts external playwright');
      expect(found).toContain('adapters/macos/bad.ts external playwright');
      expect(found).toContain('adapters/web/programs/rogue.ts dynamic loader createRequire');
      expect(found).toContain('runtime/aliased-require.ts dynamic loader createRequire');
      expect(found).toContain('runtime/bracket-require.ts dynamic loader createRequire');
      expect(found.some((v) => v.startsWith('report/ok.ts'))).toBe(false);
      expect(found.some((v) => v.startsWith('adapters/web/ok-pw.ts'))).toBe(false);
      expect(found.some((v) => v.startsWith('adapters/web/programs/extractVisualAtomsInBrowser.ts'))).toBe(false);

      // Even a registered program file cannot use createRequire for anything other than scripts/link-browser.cjs
      write(
        'src/adapters/web/programs/extractVisualAtomsInBrowser.ts',
        "import { createRequire } from 'node:module';\nexport const bad = createRequire(import.meta.url)('node:fs');\n",
      );
      expect(violations(tmpRoot)).toContain(
        'adapters/web/programs/extractVisualAtomsInBrowser.ts dynamic loader createRequire',
      );
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('rejects a stale linked program source map in scripts/check-product.mjs', () => {
    const distDir = join(REPO_ROOT, 'dist');
    if (!existsSync(distDir)) return;
    const tmpRoot = mkdtempSync(join(tmpdir(), 'caliper-stale-map-'));
    try {
      for (const entry of ['src', 'scripts', 'node_modules', 'package.json', 'LICENSE', 'README.md', 'README.zh-CN.md']) {
        const srcEntry = join(REPO_ROOT, entry);
        if (existsSync(srcEntry)) symlinkSync(srcEntry, join(tmpRoot, entry));
      }
      cpSync(distDir, join(tmpRoot, 'dist'), { recursive: true });
      writeFileSync(
        join(tmpRoot, 'dist/adapters/web/programs/extractVisualAtomsInBrowser.js.map'),
        '{"version":3,"sources":["stale.ts"],"names":[],"mappings":""}',
      );
      expect(() =>
        execFileSync(process.execPath, ['scripts/check-product.mjs'], {
          cwd: tmpRoot,
          stdio: 'pipe',
        }),
      ).toThrow(/stale map/);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('rejects nested stray coverage directories like dist/report/coverage/coverage/stray.js in scripts/check-product.mjs', () => {
    const distDir = join(REPO_ROOT, 'dist');
    if (!existsSync(distDir)) return;
    const tmpRoot = mkdtempSync(join(tmpdir(), 'caliper-stray-cov-'));
    try {
      for (const entry of ['src', 'scripts', 'node_modules', 'package.json', 'LICENSE', 'README.md', 'README.zh-CN.md']) {
        const srcEntry = join(REPO_ROOT, entry);
        if (existsSync(srcEntry)) symlinkSync(srcEntry, join(tmpRoot, entry));
      }
      cpSync(distDir, join(tmpRoot, 'dist'), { recursive: true });
      const stray = join(tmpRoot, 'dist/report/coverage/coverage/stray.js');
      mkdirSync(dirname(stray), { recursive: true });
      writeFileSync(stray, 'export const stray = 1;\n');
      expect(() =>
        execFileSync(process.execPath, ['scripts/check-product.mjs'], {
          cwd: tmpRoot,
          stdio: 'pipe',
        }),
      ).toThrow(/dist\/report\/coverage\/coverage\/stray\.js/);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  }, 30_000);

  it('configures Vitest watch invalidation and forceRerunTriggers for browser page leaf files', async () => {
    const cfgMod = await import('../vitest.config.js');
    const cfg = cfgMod.default as {
      plugins?: Array<{ name?: string; configureServer?: (server: unknown) => void }>;
      test?: { forceRerunTriggers?: string[] };
    };
    expect(cfg.test?.forceRerunTriggers).toEqual(
      expect.arrayContaining([
        '**/src/adapters/web/**/page/**/*.ts',
        '**/src/adapters/web/page-shared/**/*.ts',
        '**/src/adapters/web/extractor/wire/limits.ts',
        '**/scripts/link-browser.cjs',
      ]),
    );
    const plugin = cfg.plugins?.find((p) => p?.name === 'caliper-browser-program-watch-invalidation');
    expect(plugin?.configureServer).toBeTypeOf('function');

    const listeners: Array<(file: string) => void> = [];
    const invalidated: string[] = [];
    const programId = join(REPO_ROOT, 'src/adapters/web/programs/extractVisualAtomsInBrowser.ts');
    const otherId = join(REPO_ROOT, 'src/core/rails/analyze.ts');
    const mockModProgram = { id: programId };
    const mockModOther = { id: otherId };
    plugin!.configureServer!({
      watcher: { on: (_event: string, fn: (file: string) => void) => listeners.push(fn) },
      moduleGraph: {
        idToModuleMap: new Map([
          [programId, mockModProgram],
          [otherId, mockModOther],
        ]),
        invalidateModule: (mod: { id: string }) => invalidated.push(mod.id),
      },
    });
    expect(listeners).toHaveLength(1);
    listeners[0](join(REPO_ROOT, 'src/core/rails/analyze.ts'));
    expect(invalidated).toEqual([]);
    listeners[0](join(REPO_ROOT, 'src/adapters/web/page-shared/trigger-shell.ts'));
    expect(invalidated).toEqual([programId]);
  });

  it('preserves exact 0.8.1 & 0.8.3 superset and 0.8.4 root SDK surface and strict TS consumer signatures without requiring pre-built dist', async () => {
    const baseline081 = JSON.parse(
      readFileSync(join(REPO_ROOT, 'test/fixtures/public-api-081.json'), 'utf8'),
    ) as { values: string[]; types: string[]; rules: string[]; guidelineKeys: string[] };
    const baseline083 = JSON.parse(
      readFileSync(join(REPO_ROOT, 'test/fixtures/public-api-083.json'), 'utf8'),
    ) as {
      values: string[];
      types: string[];
      rules: string[];
      extendedRules: string[];
      guidelineKeys: string[];
    };
    const baseline084 = JSON.parse(
      readFileSync(join(REPO_ROOT, 'test/fixtures/public-api-084.json'), 'utf8'),
    ) as {
      values: string[];
      types: string[];
      rules: string[];
      extendedRules: string[];
      guidelineKeys: string[];
    };

    // 1. Exact 0.8.1 & 0.8.3 superset + 0.8.4 parity directly against src/index.ts (works on cold checkouts with no dist/)
    const parsedCfg = ts.parseJsonConfigFileContent(
      ts.readConfigFile(join(REPO_ROOT, 'tsconfig.json'), ts.sys.readFile).config,
      ts.sys,
      REPO_ROOT,
    );
    const program = ts.createProgram(parsedCfg.fileNames, parsedCfg.options);
    const checker = program.getTypeChecker();
    const sf = program.getSourceFile(join(REPO_ROOT, 'src/index.ts'));
    expect(sf).toBeDefined();
    const exportsOfRoot = checker.getExportsOfModule(checker.getSymbolAtLocation(sf!)!);
    const exportedTypes = exportsOfRoot
      .filter((sym) => {
        const aliased = sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym;
        return (aliased.flags & ts.SymbolFlags.Type) !== 0;
      })
      .map((sym) => sym.name)
      .sort();
    const rootSdk = await import('../src/index.js');
    const exportedValues = Object.keys(rootSdk).sort();
    expect(baseline081.values.filter((v) => !exportedValues.includes(v))).toEqual([]);
    expect(baseline081.types.filter((t) => !exportedTypes.includes(t))).toEqual([]);
    expect(baseline083.values.filter((v) => !exportedValues.includes(v))).toEqual([]);
    expect(baseline083.types.filter((t) => !exportedTypes.includes(t))).toEqual([]);
    expect(rootSdk.FINDING_RULES).toEqual(baseline081.rules);
    expect(Object.keys(rootSdk.GUIDELINE_CATALOG).sort()).toEqual(baseline081.guidelineKeys);
    expect(exportedValues).toEqual(baseline084.values);
    expect(exportedTypes).toEqual(baseline084.types);
    expect(rootSdk.EXTENDED_FINDING_RULES).toEqual(baseline084.extendedRules);
    expect(Object.keys(rootSdk.EXTENDED_RULE_CATALOG).sort()).toEqual(
      [...baseline084.extendedRules].sort(),
    );

    // 2. Runtime check for 4-argument analyzeRailGrid forwarding internalContext
    const atom = makeSyntheticAtom('a1');
    const truncated = rootSdk.analyzeRailGrid(
      [atom],
      { width: 1024, height: 768 },
      { maxAtoms: 1 },
      { rawAtomCount: 2 },
    );
    expect(truncated.perf.truncation?.atoms).toEqual({ limit: 1, total: 2, retained: 1 });

    // 3. Real strict TS consumer compile check (uses dist/index.d.ts when built, otherwise src/index.ts — never skipped!)
    const distDir = join(REPO_ROOT, 'dist');
    const entrySpec = existsSync(join(distDir, 'index.d.ts'))
      ? join(distDir, 'index.js').replace(/\\/g, '/')
      : join(REPO_ROOT, 'src/index.js').replace(/\\/g, '/');
    const tmpDir = mkdtempSync(join(tmpdir(), 'caliper-sdk-strict-'));
    try {
      symlinkSync(join(REPO_ROOT, 'node_modules'), join(tmpDir, 'node_modules'));
      writeFileSync(join(tmpDir, 'package.json'), '{"type":"module"}');
      writeFileSync(
        join(tmpDir, 'consumer.ts'),
        [
          `import { analyzeRailGrid, buildOverlayDto, mergeAdditionalFindings, type CaptureSnapshot, type CoreAtomAnalysisInput, type FindingRule, type LayoutFinding } from ${JSON.stringify(entrySpec)};`,
          'const g = analyzeRailGrid([], { width: 1024, height: 768 });',
          'const { guidelines, specViolations, specSkips } = g;',
          'void guidelines; void specViolations; void specSkips;',
          'analyzeRailGrid([], g.viewport, { guidelines: "off" });',
          'analyzeRailGrid([], g.viewport, { maxAtoms: 1 }, { rawAtomCount: 2 });',
          'buildOverlayDto({ ...g, specSkips: [] });',
          'void mergeAdditionalFindings(g, []).guidelines;',
          'const extra: LayoutFinding[] = [];',
          'const merged = mergeAdditionalFindings({ ...g, findings: [] as const }, extra);',
          'const count: number = merged.findings.length;',
          'void count;',
          '// @ts-expect-error findings.length must be widened number, not literal 0',
          'const literalZero: 0 = merged.findings.length;',
          'void literalZero;',
          'type SnapDropped = NonNullable<NonNullable<NonNullable<CaptureSnapshot["stats"]>["truncation"]>["findings"]>["droppedByRule"];',
          'type InputDropped = NonNullable<NonNullable<NonNullable<CoreAtomAnalysisInput["stats"]>["truncation"]>["findings"]>["droppedByRule"];',
          'const snapRuleKey: FindingRule = "" as keyof NonNullable<SnapDropped>;',
          'const inputRuleKey: FindingRule = "" as keyof NonNullable<InputDropped>;',
          'void snapRuleKey; void inputRuleKey;',
          'const badSnapStats: CaptureSnapshot["stats"] = {',
          '  truncation: { findings: { limit: 80, attempted: 81, retained: 80,',
          '    // @ts-expect-error invalid FindingRule key must fail',
          '    droppedByRule: { "invalid-rule-id": 1 } } },',
          '};',
          'const badInputStats: CoreAtomAnalysisInput["stats"] = {',
          '  truncation: { findings: { limit: 80, attempted: 81, retained: 80,',
          '    // @ts-expect-error invalid FindingRule key must fail',
          '    droppedByRule: { "invalid-rule-id": 1 } } },',
          '};',
          'void badSnapStats; void badInputStats;',
          '',
        ].join('\n'),
      );
      writeFileSync(
        join(tmpDir, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'ES2022',
            module: 'NodeNext',
            moduleResolution: 'NodeNext',
            strict: true,
            noEmit: true,
            skipLibCheck: true,
          },
          files: ['consumer.ts'],
        }),
      );
      execFileSync(
        process.execPath,
        [join(REPO_ROOT, 'node_modules/typescript/bin/tsc'), '-p', join(tmpDir, 'tsconfig.json')],
        { cwd: tmpDir, stdio: 'pipe' },
      );
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }

    // 4. Mutation test: an unexpected extra exported type in dist/index.d.ts must fail scripts/sdk-surface.mjs
    if (existsSync(join(distDir, 'index.d.ts'))) {
      const mutRoot = mkdtempSync(join(tmpdir(), 'caliper-sdk-mut-'));
      try {
        for (const entry of ['src', 'scripts', 'test', 'node_modules', 'package.json', 'tsconfig.json']) {
          const srcEntry = join(REPO_ROOT, entry);
          if (existsSync(srcEntry)) symlinkSync(srcEntry, join(mutRoot, entry));
        }
        cpSync(distDir, join(mutRoot, 'dist'), { recursive: true });
        const mutatedDts = join(mutRoot, 'dist/index.d.ts');
        writeFileSync(mutatedDts, `${readFileSync(mutatedDts, 'utf8')}\nexport type UnexpectedLeakType = string;\n`);
        expect(() =>
          execFileSync(process.execPath, ['scripts/sdk-surface.mjs'], {
            cwd: mutRoot,
            stdio: 'pipe',
          }),
        ).toThrow();
      } finally {
        rmSync(mutRoot, { recursive: true, force: true });
      }
    }
  }, 30_000);

  it('keeps src/core/types/observation.ts tier-neutral so L2 tokens/v2 and L3 advisories can import ExtractedPageContext with zero violations', () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'caliper-obs-tier-'));
    try {
      const write = (relPath: string, content: string) => {
        const full = join(tmpRoot, relPath);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, content);
      };
      write('AGENTS.md', '# tiny\n');
      write('tsconfig.json', JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          strict: true,
        },
      }));
      write('scripts/link-browser.cjs', 'module.exports = { names: [] };\n');
      write('src/index.ts', 'export const ok = 1;\n');
      for (const file of [
        'base.ts',
        'bounds.ts',
        'scope.ts',
        'atom.ts',
        'signals.ts',
        'paint.ts',
        'observation.ts',
      ]) {
        write(
          `src/core/types/${file}`,
          readFileSync(join(REPO_ROOT, 'src/core/types', file), 'utf8'),
        );
      }
      write(
        'src/core/advisories/run.ts',
        "import type { ExtractedPageContext } from '../types/observation.js';\nexport function runAdvisories(ctx: ExtractedPageContext): number { return ctx.atoms.length; }\n",
      );
      write(
        'src/core/tokens/v2/evaluate.ts',
        "import type { ExtractedPageContext } from '../../types/observation.js';\nexport function evaluateTokensV2(ctx: ExtractedPageContext): number { return ctx.atoms.length; }\n",
      );
      expect(violations(tmpRoot)).toEqual([]);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('provides a test-only browser compiler and deeply frozen Step B witness fixtures', () => {
    const compiled = compileTestBrowserEntry<
      { rootSelector?: string; returnJsonString?: boolean },
      string
    >('src/adapters/web/extractor/page/run.ts', 'extractVisualAtomsInBrowser');
    expect(Object.hasOwn(compiled.fn, 'toString')).toBe(false);
    expect(Function.prototype.toString.call(compiled.fn)).toBe(compiled.source);

    const vmFn = runInNewContext(`(${compiled.source})`, Object.create(null), {
      timeout: 1500,
      contextCodeGeneration: { strings: false, wasm: false },
    });
    expect(typeof vmFn).toBe('function');

    const env = {
      performance: { now: () => 1 },
      window: { innerWidth: 1024, innerHeight: 768, getComputedStyle: () => ({}) },
      document: { documentElement: {}, body: {}, querySelector: () => null },
    };
    const raw = runInNewContext(
      `(${compiled.source})({rootSelector:"#absent",returnJsonString:true})`,
      env,
      { timeout: 1500, contextCodeGeneration: { strings: false, wasm: false } },
    ) as string;
    expect(JSON.parse(raw).atoms).toEqual([]);

    expect(() =>
      compileTestBrowserEntry('src/core/rails/analyze.ts', 'analyzeRailGrid'),
    ).toThrow(/Disallowed test browser entry path/);

    const action = makeFrozenActionFixture();
    const cover = makeFrozenCoverFixture();
    const plot = makeFrozenPlotFixture();
    const brk = makeFrozenBreakFixture();
    const pin = makeFrozenPinFixture();
    expect(action.witness.kind).toBe('action');
    expect(cover.witness.kind).toBe('cover');
    expect(plot.witness.kind).toBe('plot');
    expect(brk.witness.kind).toBe('break');
    expect(pin.witness.kind).toBe('pin');
    for (const fixture of [action, cover, plot, brk, pin]) {
      expect(Object.isFrozen(fixture)).toBe(true);
      expect(Object.isFrozen(fixture.context)).toBe(true);
      expect(Object.isFrozen(fixture.witness)).toBe(true);
    }
  });

  it('exposes SpacingEvalSession lookup collections strictly as ReadonlyMap and ReadonlySet', () => {
    const atom = makeSyntheticAtom('ro-1');
    const session = new SpacingEvalSession([atom], { width: 1024, height: 768 });
    expect(session.atomById.get('ro-1')).toBe(atom);
    expect(session.canonicalIndex.get(atom)).toBe(0);
    expect(session.ancestorSets.get('ro-1')?.size).toBe(0);

    // Compile-time immutability proof under tsc --strict:
    const verifyReadonly = (s: SpacingEvalSession) => {
      // @ts-expect-error ReadonlyMap must not expose clear()
      s.atomById.clear();
      // @ts-expect-error ReadonlyMap must not expose clear()
      s.canonicalIndex.clear();
      // @ts-expect-error ReadonlyMap must not expose clear()
      s.ancestorSets.clear();
      // @ts-expect-error ReadonlySet must not expose add()
      s.ancestorSets.get('ro-1')?.add('x');
    };
    expect(typeof verifyReadonly).toBe('function');
  });
});
