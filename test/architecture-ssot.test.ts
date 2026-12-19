import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatConfidenceScoreLabel } from '../src/core/capture-evidence.js';
import { analyzeRailGrid, formatOverlayFindingBadge } from '../src/core/rails.js';
import { FINDING_RULES, RULE_CATALOG } from '../src/core/rule-catalog.js';
import type { FindingRule, LayoutFinding, PageScanResult, VisualAtom } from '../src/core/types.js';
import { describeFinding, toReportFinding } from '../src/report/finding-evidence.js';

const REPO_ROOT = resolve(__dirname, '..');
const CJK_RE = /[\u4e00-\u9fff]/;

function extractModuleSpecifiers(source: string): string[] {
  // Strip block and line comments so comment examples do not trigger false matches
  const stripped = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  const specs: string[] = [];
  const staticRe = /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  const dynamicRe = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = staticRe.exec(stripped)) !== null) {
    specs.push(m[1]);
  }
  while ((m = dynamicRe.exec(stripped)) !== null) {
    specs.push(m[1]);
  }
  return specs;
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
  it('enforces zero reverse or external dependencies in src/core/*.ts (only node:* and ./*)', () => {
    const coreDir = join(REPO_ROOT, 'src', 'core');
    const files = readdirSync(coreDir).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(0);

    const violations: string[] = [];
    for (const file of files) {
      const content = readFileSync(join(coreDir, file), 'utf8');
      const specs = extractModuleSpecifiers(content);
      for (const spec of specs) {
        const allowed = spec.startsWith('./') || spec.startsWith('node:');
        if (!allowed) {
          violations.push(`src/core/${file} imports forbidden specifier "${spec}"`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('enforces src/interfaces/request-schema.ts never imports ../adapters/*', () => {
    const schemaPath = join(REPO_ROOT, 'src', 'interfaces', 'request-schema.ts');
    const content = readFileSync(schemaPath, 'utf8');
    const specs = extractModuleSpecifiers(content);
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
