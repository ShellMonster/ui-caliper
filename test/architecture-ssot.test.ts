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
import { pathToFileURL } from 'node:url';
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
  }, 30_000);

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
  }, 30_000);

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
    expect(FINDING_RULES.length).toBe(46);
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
  }, 30_000);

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

  it('preserves exact v0.9.0 root SDK surface and strict TS consumer signatures without requiring pre-built dist', async () => {
    const baseline = JSON.parse(
      readFileSync(join(REPO_ROOT, 'test/fixtures/public-api.json'), 'utf8'),
    ) as {
      values: string[];
      types: string[];
      coreRules: string[];
      extendedOnlyRules: string[];
      rules: string[];
      guidelineKeys: string[];
    };

    const packEnv = (await import(
      pathToFileURL(join(REPO_ROOT, 'scripts/lib/pack-env.mjs')).href
    )) as {
      readonly collectModuleExportedTypeNames: (
        tsMod: typeof ts,
        program: ts.Program,
        entryPath: string,
      ) => string[];
      readonly buildStrictSdkConsumerSource: (moduleSpecifier: string) => string;
      readonly runStrictSdkConsumerTypecheck: (opts: {
        consumerDir: string;
        repoRoot: string;
        moduleSpecifier: string;
        useCleanEnv?: boolean;
      }) => void;
    };

    // 1. Exact v0.9.0 public API parity directly against src/index.ts (works on cold checkouts with no dist/)
    const parsedCfg = ts.parseJsonConfigFileContent(
      ts.readConfigFile(join(REPO_ROOT, 'tsconfig.json'), ts.sys.readFile).config,
      ts.sys,
      REPO_ROOT,
    );
    const program = ts.createProgram(parsedCfg.fileNames, parsedCfg.options);
    const exportedTypes = packEnv.collectModuleExportedTypeNames(
      ts,
      program,
      join(REPO_ROOT, 'src/index.ts'),
    );
    const rootSdk = await import('../src/index.js');
    const exportedValues = Object.keys(rootSdk).sort();
    expect(exportedValues).toEqual(baseline.values);
    expect(exportedTypes).toEqual(baseline.types);
    expect(rootSdk.CORE_FINDING_RULES).toEqual(baseline.coreRules);
    expect(rootSdk.EXTENDED_ONLY_FINDING_RULES).toEqual(baseline.extendedOnlyRules);
    expect(rootSdk.FINDING_RULES).toEqual(baseline.rules);
    expect(Object.keys(rootSdk.RULE_CATALOG).sort()).toEqual([...baseline.rules].sort());
    expect(Object.keys(rootSdk.GUIDELINE_CATALOG).sort()).toEqual(baseline.guidelineKeys);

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
      packEnv.runStrictSdkConsumerTypecheck({
        consumerDir: tmpDir,
        repoRoot: REPO_ROOT,
        moduleSpecifier: entrySpec,
      });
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
  }, 60_000);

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

  it('links browser entries cleanly into null-prototype VMs and provides deeply frozen Step B witness fixtures', () => {
    const source = Function.prototype.toString.call(browserEntry);
    expect(Object.hasOwn(browserEntry, 'toString')).toBe(false);
    expect(String(browserEntry)).toBe(source);

    const vmFn = runInNewContext(`(${source})`, Object.create(null), {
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
      `(${source})({rootSelector:"#absent",returnJsonString:true})`,
      env,
      { timeout: 1500, contextCodeGeneration: { strings: false, wasm: false } },
    ) as string;
    const parsed = JSON.parse(raw);
    expect(parsed.frameId).toBe('frame:0');
    expect(parsed.atoms).toEqual([]);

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

  it('keeps UI_CALIPER_VERSION in src/core/version.ts and root SDK strictly equal to package.json#version', async () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as {
      version: string;
    };
    const coreVersion = await import('../src/core/version.js');
    const rootSdk = await import('../src/index.js');
    expect(coreVersion.UI_CALIPER_VERSION).toBe(pkg.version);
    expect(rootSdk.UI_CALIPER_VERSION).toBe(pkg.version);
  });

  it('catches all 8 v0.9.2 AST & SSOT blind spots on synthetic violations while allowing clean counterparts', () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'ui-caliper-arch-blindspots-'));
    const write = (rel: string, content: string) => {
      const abs = join(tmpRoot, rel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, content, 'utf8');
    };
    const makeBaseRepo = () => {
      write('AGENTS.md', '# tmp\n');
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
      write('src/core/version.ts', "export const UI_CALIPER_VERSION = '0.9.2';\n");
      write('src/core/advisories/run.ts', 'export const advisory = 1;\n');
      write('src/core/dynamic/compare.ts', 'export const compared = 1;\n');
      write('src/core/guidelines.ts', 'export const g = 1;\n');
      write('src/core/pipeline/run-l0.ts', 'export const l0 = 1;\n');
      write('src/core/rules/spacing/check.ts', 'export const s = 1;\n');
      write('src/core/url-sanitize.ts', "export const PAT = /(?:token|secret|password|apikey)/i;\n");
      write('src/runtime/safe-fs.ts', "import { constants } from 'node:fs';\nexport const f = constants.O_NOFOLLOW;\n");
      write('src/adapters/web/extractor/wire/limits.ts', 'export const MAX_COVER_LINES = 12;\n');
      write('src/adapters/web/extractor/wire/coverage/decode.ts', "import { MAX_COVER_LINES } from '../limits.js';\nexport const cap = MAX_COVER_LINES;\n");
    };

    try {
      makeBaseRepo();
      // Positive (clean) baseline must have zero violations
      expect(violations(tmpRoot)).toEqual([]);

      // 1a. core/guidelines.ts reaching L3
      write('src/core/guidelines.ts', "import { advisory } from './advisories/run.js';\nexport const g = advisory;\n");
      // 1b. core/pipeline/run-l0.ts reaching L3
      write('src/core/pipeline/run-l0.ts', "import { advisory } from '../advisories/run.js';\nexport const l0 = advisory;\n");
      // 2. L0 rule reaching core/dynamic/compare.ts
      write('src/core/rules/spacing/check.ts', "import { compared } from '../../dynamic/compare.js';\nexport const s = compared;\n");
      // 3. process.getBuiltinModule bypass
      write('src/core/loader-bypass.ts', "export const osMod = process.getBuiltinModule('node:os');\n");
      // 4a. CR-only (\r) >800 line source file bypass
      write('src/core/cr-only-long.ts', Array.from({ length: 805 }, (_, i) => `const x${i} = ${i};`).join('\r'));
      // 4b. test/v092-*.test.ts >800 lines
      write('test/v092-too-long.test.ts', Array.from({ length: 805 }, () => '// line').join('\n'));
      // 5. hardcoded detectorVersion outside core/version.ts
      write('src/report/bad-version.ts', "export const meta = { detectorVersion: '0.9.1' };\n");
      // 6. dynamic fs.constants[flag] and constants[flag] outside runtime/safe-fs.ts
      write('src/runtime/bad-fs.ts', "import * as fs from 'node:fs';\nimport { constants } from 'node:fs';\nexport const a = (fs.constants as Record<string, number>)['O_' + 'NOFOLLOW'];\nexport const b = (constants as Record<string, number>)['O_' + 'NOFOLLOW'];\n");
      // 7. sensitive param regex & list without [?&]/= outside core/url-sanitize.ts
      write('src/report/bad-redact.ts', "export const r = /(?:token|secret|password|apikey)/i;\nexport const list = ['token', 'secret', 'password', 'session_id'];\n");
      // 8. local MAX_COVER_LINES redefinition inside extractor/wire/coverage/decode.ts
      write('src/adapters/web/extractor/wire/coverage/decode.ts', 'const MAX_COVER_LINES = 12;\nexport const cap = MAX_COVER_LINES;\n');

      const found = violations(tmpRoot);
      expect(found).toContain('core/guidelines.ts tier -> core/advisories/run.ts');
      expect(found).toContain('core/pipeline/run-l0.ts tier -> core/advisories/run.ts');
      expect(found).toContain('core/rules/spacing/check.ts tier -> core/dynamic/compare.ts');
      expect(found.some((v) => v.includes('core/loader-bypass.ts') && v.includes('getBuiltinModule'))).toBe(true);
      expect(found.some((v) => v.includes('core/cr-only-long.ts lines 805'))).toBe(true);
      expect(found).toContain('test/v092-too-long.test.ts lines 805');
      expect(found.some((v) => v.includes('report/bad-version.ts') && v.includes('detectorVersion'))).toBe(true);
      expect(found.some((v) => v.includes('runtime/bad-fs.ts') && v.includes('dynamic fs.constants'))).toBe(true);
      expect(found.some((v) => v.includes('report/bad-redact.ts') && v.includes('sensitive query redaction'))).toBe(true);
      expect(found.some((v) => v.includes('wire/coverage/decode.ts') && v.includes('MAX_COVER_LINES'))).toBe(true);

      // Clean counterparts using SSOT imports / compliant files must return to zero violations
      rmSync(join(tmpRoot, 'src/core/loader-bypass.ts'));
      rmSync(join(tmpRoot, 'src/core/cr-only-long.ts'));
      rmSync(join(tmpRoot, 'test/v092-too-long.test.ts'));
      write('src/report/bad-version.ts', "import { UI_CALIPER_VERSION } from '../core/version.js';\nexport const meta = { detectorVersion: UI_CALIPER_VERSION };\n");
      write('src/runtime/bad-fs.ts', "import { f } from './safe-fs.js';\nexport const readFlag = () => f;\n");
      write('src/report/bad-redact.ts', "import { PAT } from '../core/url-sanitize.js';\nexport const r = PAT;\n");
      makeBaseRepo();
      expect(violations(tmpRoot)).toEqual([]);

      // Additional bypass variants hardened in PR 4 review:
      // (a) Arbitrary path & nested >800-line test files
      const longTestBody = Array.from({ length: 801 }, () => '// line').join('\n');
      write('test/new-case.test.ts', longTestBody);
      write('test/track3/node/v092-deep.test.ts', longTestBody);
      // (b) const alias process[op]("node:os") and dynamic process[k]
      write('src/core/proc-alias.ts', 'const op = "getBuiltinModule" as const;\nexport const m = (process as unknown as Record<string, (s: string) => unknown>)[op]("node:os");\n');
      write('src/core/proc-computed.ts', 'export const pick = (k: string) => (process as unknown as Record<string, unknown>)[k];\n');
      // (c) fs["constants"][flag] and local alias const fsBits = constants; fsBits[flag]
      write('src/runtime/fs-bracket.ts', 'import * as fs from "node:fs";\nexport const read = (flag: string) => (fs["constants"] as unknown as Record<string, number>)[flag];\n');
      write('src/runtime/fs-alias.ts', 'import { constants } from "node:fs";\nconst fsBits = constants;\nexport const read = (flag: string) => (fsBits as unknown as Record<string, number>)[flag];\n');
      // (d) meta["detectorVersion"], { ["detectorVersion"]: ... }, class field detectorVersion = ...
      write('src/report/ver-bracket.ts', 'export const meta: Record<string, string> = {};\nmeta["detectorVersion"] = "0.9.2";\n');
      write('src/report/ver-computed.ts', 'export const meta = { ["detectorVersion"]: "0.9.2" };\n');
      write('src/report/ver-class.ts', 'export class Meta { detectorVersion = "0.9.2"; }\n');

      const bypasses = violations(tmpRoot);
      expect(bypasses).toContain('test/new-case.test.ts lines 801');
      expect(bypasses).toContain('test/track3/node/v092-deep.test.ts lines 801');
      expect(bypasses.some((v) => v.includes('core/proc-alias.ts') && v.includes('getBuiltinModule'))).toBe(true);
      expect(bypasses.some((v) => v.includes('core/proc-computed.ts') && v.includes('process[computed]'))).toBe(true);
      expect(bypasses.some((v) => v.includes('runtime/fs-bracket.ts') && v.includes('dynamic fs.constants'))).toBe(true);
      expect(bypasses.some((v) => v.includes('runtime/fs-alias.ts') && v.includes('dynamic fs.constants'))).toBe(true);
      expect(bypasses.some((v) => v.includes('report/ver-bracket.ts') && v.includes('detectorVersion'))).toBe(true);
      expect(bypasses.some((v) => v.includes('report/ver-computed.ts') && v.includes('detectorVersion'))).toBe(true);
      expect(bypasses.some((v) => v.includes('report/ver-class.ts') && v.includes('detectorVersion'))).toBe(true);

      // Lexical scope stack precision (4 positive/negative pairs):
      for (const rel of [
        'test/new-case.test.ts',
        'test/track3/node/v092-deep.test.ts',
        'src/core/proc-alias.ts',
        'src/core/proc-computed.ts',
        'src/runtime/fs-bracket.ts',
        'src/runtime/fs-alias.ts',
        'src/report/ver-bracket.ts',
        'src/report/ver-computed.ts',
        'src/report/ver-class.ts',
      ]) {
        rmSync(join(tmpRoot, rel));
      }
      expect(violations(tmpRoot)).toEqual([]);

      // (1) Outer k="detectorVersion" shadowed by later inner function k="title" must still flag outer meta
      write(
        'src/report/scope-outer-bad.ts',
        'const k = "detectorVersion";\nexport const meta = { [k]: "0.9.2" };\nexport function title() { const k = "title"; return k; }\n',
      );
      // (2) Outer k="title" with inner k="detectorVersion" must NOT false-positive on outer meta
      write(
        'src/report/scope-outer-clean.ts',
        'const k = "title";\nexport const meta = { [k]: "0.9.2" };\nexport function inner() { const k = "detectorVersion"; return k; }\n',
      );
      // (3) import { constants as values } from "node:fs" shadowed by function param values must NOT false-positive,
      // while unshadowed outer/sibling usage still flags
      write(
        'src/runtime/scope-param-shadow.ts',
        'import { constants as values } from "node:fs";\nexport const keep = Boolean(values);\nexport function pick(values: number[], i: number) { return values[i]; }\n',
      );
      write(
        'src/runtime/scope-param-unshadowed.ts',
        'import { constants as values } from "node:fs";\nexport function leak(i: string) { return (values as unknown as Record<string, number>)[i]; }\n',
      );
      // (4) Lexical const v = "0.9.2" as const used as detectorVersion value must flag; imported UI_CALIPER_VERSION stays clean
      write(
        'src/report/scope-const-val-bad.ts',
        'const v = "0.9.2" as const;\nexport const meta = { detectorVersion: v };\n',
      );
      write(
        'src/report/scope-const-val-clean.ts',
        'import { UI_CALIPER_VERSION } from "../core/version.js";\nexport const meta = { detectorVersion: UI_CALIPER_VERSION };\n',
      );

      const scoped = violations(tmpRoot);
      expect(scoped.some((v) => v.includes('report/scope-outer-bad.ts') && v.includes('detectorVersion'))).toBe(true);
      expect(scoped.some((v) => v.includes('report/scope-const-val-bad.ts') && v.includes('detectorVersion'))).toBe(true);
      expect(scoped.some((v) => v.includes('runtime/scope-param-unshadowed.ts') && v.includes('dynamic fs.constants'))).toBe(true);
      expect(scoped.some((v) => v.includes('report/scope-outer-clean.ts'))).toBe(false);
      expect(scoped.some((v) => v.includes('runtime/scope-param-shadow.ts'))).toBe(false);
      expect(scoped.some((v) => v.includes('report/scope-const-val-clean.ts'))).toBe(false);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
