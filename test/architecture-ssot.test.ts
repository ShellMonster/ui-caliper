import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { formatConfidenceScoreLabel } from '../src/core/capture-evidence.js';
import { analyzeRailGrid, formatOverlayFindingBadge } from '../src/core/rails.js';
import { FINDING_RULES, RULE_CATALOG } from '../src/core/rule-catalog.js';
import type { FindingRule, LayoutFinding, PageScanResult, VisualAtom } from '../src/core/types.js';
import { describeFinding, toReportFinding } from '../src/report/finding-evidence.js';
import { violations } from './support/architecture.js';

const REPO_ROOT = resolve(__dirname, '..');
const CJK_RE = /[\u4e00-\u9fff]/;

// Exact, sorted transitional baseline exemptions for pre-existing violations on 064fb1a.
// This list MUST ONLY shrink across A1-A6 and be empty at the end of Step A.
const TRANSITIONAL_ARCHITECTURE_VIOLATIONS: readonly string[] = [
  'adapters/android/index.ts -> core/geometry.ts -> core/types.ts -> core/rule-catalog.ts -> core/types.ts',
  'adapters/android/index.ts lines 2046',
  'adapters/ios/index.ts lines 1625',
  'adapters/macos/mapper.ts lines 991',
  'adapters/macos/protocol.ts lines 1178',
  'adapters/web/browser.ts forbidden -> report/finding-evidence.ts',
  'adapters/web/browser.ts forbidden -> report/html-report.ts',
  'adapters/web/browser.ts lines 1488',
  'adapters/web/dom-extractor.ts lines 8370',
  'adapters/web/layer-browser-probe.ts lines 1397',
  'core/capture-evidence.ts lines 808',
  'core/guideline-catalog.ts tier -> core/rule-catalog.ts',
  'core/pill-optical.ts lines 2929',
  'core/rails.ts lines 1925',
  'core/spacing-rules.ts lines 3341',
  'core/target-guidelines.ts tier -> core/finding-collector.ts',
  'core/target-guidelines.ts tier -> core/rule-catalog.ts',
  'core/types.ts lines 1049',
  'interfaces/mcp.ts lines 1050',
];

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
  it('enforces the five layers, real paths, tier closure, cycles and size (strictly shrinking transitional baseline)', () => {
    expect(violations(REPO_ROOT)).toEqual([...TRANSITIONAL_ARCHITECTURE_VIOLATIONS]);
  });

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
});
