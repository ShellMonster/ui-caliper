import { describe, expect, it } from 'vitest';
import { AI_SLOP_SIGNAL_CATALOG, CRAFT_ADVISORY_CATALOG } from '../../../src/core/advisories/catalog.js';
import { evaluateColorSignals, srgbToOklch } from '../../../src/core/advisories/color.js';
import { applyCoOccurrenceGate } from '../../../src/core/advisories/gate.js';
import { classifySurfaceProfile } from '../../../src/core/advisories/profile.js';
import { analyzeAdvisories } from '../../../src/core/advisories/run.js';
import type {
  SpecExemptionProof,
  StandardsStyleFacts,
  StandardsWorkspaceFacts,
} from '../../../src/core/advisories/types.js';
import type { PixelImage } from '../../../src/core/png-codec.js';
import {
  normalizeStandardsRequestOptions,
  validateTokenImportCliOptions,
} from '../../../src/interfaces/requests/standards/options.js';
import {
  renderAdvisoriesHtmlSection,
  summarizeAdvisoriesResult,
} from '../../../src/report/standards/advisories.js';
import { renderTokensV2HtmlSection } from '../../../src/report/standards/tokens.js';

function makeEmptyStyles(overrides: Partial<StandardsStyleFacts> = {}): StandardsStyleFacts {
  return {
    gradientCount: 0,
    gradientSurfaceAtomIds: [],
    gradientTextCount: 0,
    gradientTextAtomIds: [],
    stackedGradientButtonCount: 0,
    stackedGradientButtonAtomIds: [],
    blurOrbCount: 0,
    blurOrbAtomIds: [],
    restingGlowCount: 0,
    restingGlowAtomIds: [],
    restingGlowColors: [],
    nestedCardChains: [],
    iconCardGroups: [],
    eyebrowPillCount: 0,
    eyebrowPillAtomIds: [],
    infinitePingDotCount: 0,
    infinitePingDotAtomIds: [],
    heroSlots: {
      detected: false,
      centeredEyebrow: false,
      centeredHeadline: false,
      centeredSubtitle: false,
      centeredCtaGroup: false,
      centeredPreviewMedia: false,
      atomIds: [],
    },
    structuralEmojiCount: 0,
    structuralEmojiAtomIds: [],
    centeredLongProseCount: 0,
    centeredLongProseAtomIds: [],
    radiusSamples: [],
    concentricPairs: [],
    truncated: false,
    nodesVisited: 40,
    ...overrides,
  };
}

function makeSolidPixels(rgb: readonly [number, number, number], size = 64): PixelImage {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    data[i * 4] = rgb[0];
    data[i * 4 + 1] = rgb[1];
    data[i * 4 + 2] = rgb[2];
    data[i * 4 + 3] = 255;
  }
  return { width: size, height: size, data };
}

function makeMixedPixels(
  rgbA: readonly [number, number, number],
  rgbB: readonly [number, number, number],
  ratioA: number,
  size = 64,
): PixelImage {
  const total = size * size;
  const split = Math.floor(total * ratioA);
  const data = new Uint8ClampedArray(total * 4);
  for (let i = 0; i < total; i++) {
    const c = i < split ? rgbA : rgbB;
    data[i * 4] = c[0];
    data[i * 4 + 1] = c[1];
    data[i * 4 + 2] = c[2];
    data[i * 4 + 3] = 255;
  }
  return { width: size, height: size, data };
}

describe('L3 Surface Classifier & Co-Occurrence Gate', () => {
  it('classifies marketing-landing vs app-workspace, respects explicit override, and skips when ambiguous', () => {
    expect(classifySurfaceProfile(undefined, 'marketing-landing')).toEqual({
      surface: 'marketing-landing',
      source: 'explicit',
    });
    expect(classifySurfaceProfile(undefined)).toEqual({
      surface: undefined,
      source: 'skipped',
      reason: 'missing-workspace-facts',
    });

    const sparseWorkspace: StandardsWorkspaceFacts = {
      hasDockedPrimarySidebar: false,
      measuredTableRowCount: 0,
      formControlRatio: 0,
      heroEvidenceScore: 0,
      totalInteractiveCount: 2,
      peerFilterGroups: [],
      kpiGrids: [],
      desktopPrimaryNavEllipsis: [],
      actionBars: [],
      formLabelGroups: [],
      truncated: false,
      nodesVisited: 10,
    };
    const res = analyzeAdvisories({
      mode: 'ai-slop',
      workspace: sparseWorkspace,
      styles: makeEmptyStyles(),
    });
    expect(res?.state).toBe('skipped');
    if (res?.state === 'skipped') {
      expect(res.skipReason).toBe('insufficient-surface-evidence');
    }
  });

  it('enforces >= 3 distinct signals across >= 2 independent dimensions', () => {
    // 2 signals across 2 dimensions -> 0 advisories
    expect(
      applyCoOccurrenceGate([
        { id: 'S2', dimension: 'color', actual: 2, threshold: 2, sampleSize: 2, atomIds: ['#a'] },
        { id: 'S5', dimension: 'structure', actual: 3, threshold: 3, sampleSize: 3, atomIds: ['#b'] },
      ]),
    ).toEqual([]);

    // 3 signals within 1 single dimension (color) -> 0 advisories
    expect(
      applyCoOccurrenceGate([
        { id: 'S1', dimension: 'color', actual: 0.9, threshold: 0.72, sampleSize: 50, atomIds: ['#a'] },
        { id: 'S2', dimension: 'color', actual: 2, threshold: 2, sampleSize: 2, atomIds: ['#b'] },
        { id: 'S3', dimension: 'color', actual: 2, threshold: 2, sampleSize: 2, atomIds: ['#c'] },
      ]),
    ).toEqual([]);

    // 3 signals across 2 dimensions -> exactly 1 summary advisory
    const out = applyCoOccurrenceGate([
      { id: 'S1', dimension: 'color', actual: 0.9, threshold: 0.72, sampleSize: 50, atomIds: ['#a'] },
      { id: 'S5', dimension: 'structure', actual: 3, threshold: 3, sampleSize: 3, atomIds: ['#b'] },
      { id: 'S8', dimension: 'type', actual: 3, threshold: 3, sampleSize: 3, atomIds: ['#c'] },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      autoFix: false,
      affectsScore: false,
      affectsGate: false,
      level: 'advisory',
      action: 'design-taste-review',
    });
  });
});

describe('L3 Signals S1-S10 & Narrow L2->L3 PassedProof Exemption', () => {
  it('computes OKLCh indigo-violet S1 from borrowed pixels and narrows exemption to matched brand proofs', () => {
    const indigo = srgbToOklch(99, 102, 241); // #6366f1
    expect(indigo.h).toBeGreaterThanOrEqual(240);
    expect(indigo.h).toBeLessThanOrEqual(305);

    const styles = makeEmptyStyles({ gradientCount: 3, gradientSurfaceAtomIds: ['#g1', '#g2', '#g3'] });
    const pixels = makeMixedPixels([99, 102, 241], [16, 185, 129], 0.8); // 80% indigo, 20% emerald

    const withoutProof = evaluateColorSignals(styles, pixels);
    expect(withoutProof.signals.map((s) => s.id)).toContain('S1');

    // Exempting #6366f1 leaves only emerald pixels -> S1 no longer fires after recomputation!
    const brandProof: SpecExemptionProof = {
      viewKey: 'v1',
      scopeId: 'doc:0',
      ruleId: 'brand-indigo',
      atomIds: ['#g1'],
      state: 'passed',
      fact: 'brandColor',
      value: '#6366f1',
    };
    const withProof = evaluateColorSignals(styles, pixels, [brandProof]);
    expect(withProof.signals.map((s) => s.id)).not.toContain('S1');
    expect(withProof.excludedBySpec).toContainEqual(
      expect.objectContaining({ id: 'S1', ruleId: 'brand-indigo' }),
    );

    // Unrelated brand color proof does NOT immunize the page
    const unrelatedProof: SpecExemptionProof = {
      viewKey: 'v1',
      scopeId: 'doc:0',
      ruleId: 'brand-orange',
      atomIds: ['#g1'],
      state: 'passed',
      fact: 'brandColor',
      value: '#f97316',
    };
    const withUnrelated = evaluateColorSignals(styles, pixels, [unrelatedProof]);
    expect(withUnrelated.signals.map((s) => s.id)).toContain('S1');
  });

  it('disables S7 & S9 on app-workspace and evaluates all S1-S10 on marketing-landing', () => {
    const fullSlopStyles = makeEmptyStyles({
      gradientCount: 3,
      gradientSurfaceAtomIds: ['#g1', '#g2', '#g3'],
      gradientTextCount: 1,
      gradientTextAtomIds: ['#h1'],
      stackedGradientButtonCount: 1,
      stackedGradientButtonAtomIds: ['#cta'],
      blurOrbCount: 2,
      blurOrbAtomIds: ['#orb1', '#orb2'],
      nestedCardChains: [
        { depth: 3, atomIds: ['#n1', '#n2', '#n3'], isWorkspaceCanvasShell: false },
        { depth: 4, atomIds: ['#n4', '#n5', '#n6', '#n7'], isWorkspaceCanvasShell: false },
      ],
      iconCardGroups: [
        { groupId: '#grid', cardCount: 3, isMediaOrCatalog: false, atomIds: ['#i1', '#i2', '#i3'] },
      ],
      eyebrowPillCount: 1,
      eyebrowPillAtomIds: ['#eyebrow'],
      infinitePingDotCount: 1,
      infinitePingDotAtomIds: ['#dot'],
      heroSlots: {
        detected: true,
        centeredEyebrow: true,
        centeredHeadline: true,
        centeredSubtitle: true,
        centeredCtaGroup: true,
        centeredPreviewMedia: true,
        atomIds: ['#hero'],
      },
      structuralEmojiCount: 3,
      structuralEmojiAtomIds: ['#e1', '#e2', '#e3'],
      h1FontSizePx: 24,
      bodyFontSizePx: 16,
      centeredLongProseCount: 3,
      centeredLongProseAtomIds: ['#p1', '#p2', '#p3'],
      radiusSamples: [
        { atomId: '#r1', radiusPx: 12 },
        { atomId: '#r2', radiusPx: 12 },
        { atomId: '#r3', radiusPx: 14 },
      ],
      concentricPairs: [
        { outerAtomId: '#r1', innerAtomId: '#r1i', outerRadiusPx: 12, innerRadiusPx: 12, paddingPx: 16, errorPx: 16 },
        { outerAtomId: '#r2', innerAtomId: '#r2i', outerRadiusPx: 12, innerRadiusPx: 12, paddingPx: 16, errorPx: 16 },
      ],
    });

    const marketing = analyzeAdvisories({
      mode: 'ai-slop',
      surface: 'marketing-landing',
      styles: fullSlopStyles,
      pixels: makeSolidPixels([99, 102, 241]),
    });
    expect(marketing?.state).toBe('measured');
    if (marketing?.state === 'measured' && marketing.mode === 'ai-slop') {
      expect(marketing.items).toHaveLength(1);
      expect(marketing.items[0]?.signals.map((s) => s.id).sort()).toEqual(
        ['S1', 'S10', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9'],
      );
    }

    const app = analyzeAdvisories({
      mode: 'ai-slop',
      surface: 'app-workspace',
      styles: fullSlopStyles,
      pixels: makeSolidPixels([99, 102, 241]),
    });
    expect(app?.state).toBe('measured');
    expect(app?.ruleSkips).toContainEqual({ id: 'S7', reason: 'surface-not-applicable' });
    expect(app?.ruleSkips).toContainEqual({ id: 'S9', reason: 'surface-not-applicable' });

    // Radius proof exempts matched radius samples for S10
    const radiusProofs: SpecExemptionProof[] = ['#r1', '#r2', '#r3'].map((id) => ({
      viewKey: 'v1',
      scopeId: 'doc:0',
      ruleId: 'radius-12',
      atomIds: [id],
      state: 'passed',
      fact: 'borderRadius',
      value: 12,
    }));
    const exemptedS10 = analyzeAdvisories({
      mode: 'ai-slop',
      surface: 'marketing-landing',
      viewKey: 'v1',
      scopeId: 'doc:0',
      styles: fullSlopStyles,
      pixels: makeSolidPixels([99, 102, 241]),
      passedProofs: radiusProofs,
    });
    expect(exemptedS10?.excludedBySpec).toContainEqual({ id: 'S10', ruleId: 'radius-12', count: 3 });
    if (exemptedS10?.state === 'measured' && exemptedS10.mode === 'ai-slop') {
      expect(exemptedS10.items[0]?.signals.map((s) => s.id)).not.toContain('S10');
    }

    expect(Object.keys(AI_SLOP_SIGNAL_CATALOG)).toHaveLength(10);
    expect(Object.keys(CRAFT_ADVISORY_CATALOG)).toHaveLength(3);
  });
});

describe('L3 Craft Advisories, Request Options & XSS-Safe Report Projections', () => {
  it('emits max 1 item per craft ID and escapes HTML in standards reports', () => {
    const workspace: StandardsWorkspaceFacts = {
      hasDockedPrimarySidebar: true,
      measuredTableRowCount: 15,
      formControlRatio: 0.4,
      heroEvidenceScore: 0,
      totalInteractiveCount: 20,
      peerFilterGroups: [
        { containerId: '#bar1', unlabeledCount: 9, bareLabelCount: 1, atomIds: ['#a'], bareLabelAtomIds: ['#l'] },
        { containerId: '#bar2', unlabeledCount: 5, bareLabelCount: 1, atomIds: ['#b'], bareLabelAtomIds: ['#l2'] },
      ],
      kpiGrids: [
        { containerId: '#kpi1', columns: 4, totalItems: 5, lastRowItems: 1, uniformWidth: true, isStaticGrid: true, atomIds: ['#k1'] },
        { containerId: '#kpi2', columns: 4, totalItems: 5, lastRowItems: 1, uniformWidth: true, isStaticGrid: true, atomIds: ['#k2'] },
      ],
      desktopPrimaryNavEllipsis: [
        {
          navId: '#aside-nav',
          isDockedPrimarySidebar: true,
          viewportWidth: 1440,
          itemAtomId: '#nav-<script>',
          label: '<img src=x onerror=alert(1)>',
          scrollWidth: 260,
          clientWidth: 180,
          rangeOverflowPx: 80,
        },
      ],
      actionBars: [],
      formLabelGroups: [],
      truncated: false,
      nodesVisited: 220,
    };

    const res = analyzeAdvisories({ mode: 'craft', workspace, lang: 'zh' });
    expect(res?.state).toBe('measured');
    if (res?.state === 'measured' && res.mode === 'craft') {
      expect(res.items).toHaveLength(3);
      expect(res.items.map((i) => i.id)).toEqual([
        'peer-filter-label-inconsistency',
        'kpi-orphan-last-row',
        'desktop-primary-nav-ellipsis',
      ]);
      for (const item of res.items) {
        expect(item.affectsScore).toBe(false);
        expect(item.affectsGate).toBe(false);
      }
    }

    const summary = summarizeAdvisoriesResult(res);
    expect(summary).toMatchObject({ mode: 'craft', itemCount: 3, affectsScore: false, affectsGate: false });

    const html = renderAdvisoriesHtmlSection(res, 'zh');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');

    const tokenHtml = renderTokensV2HtmlSection(
      {
        violations: [
          {
            basis: 'project-token-spec',
            ruleId: '<bad>',
            scope: 'page',
            atomIds: ['#x'],
            metric: 'spacing',
            unit: 'px',
            measured: 11,
            nearest: 8,
            delta: 3,
            tolerance: 1,
          },
        ],
        specSkips: [],
        passedProofs: [],
        coveredConventions: [],
        evaluatedSampleCount: 1,
      },
      'en',
    );
    expect(tokenHtml).toContain('&lt;bad&gt;');

    // Request option validation
    expect(normalizeStandardsRequestOptions({ advisories: 'craft', surface: 'app-workspace' })).toEqual({
      advisories: 'craft',
      surface: 'app-workspace',
    });
    expect(() => normalizeStandardsRequestOptions({ advisories: 'invalid' })).toThrow();
    expect(
      validateTokenImportCliOptions({ tokensPath: 'a.json', mappingPath: 'b.json', outPath: 'c.json' }),
    ).toEqual({ tokensPath: 'a.json', mappingPath: 'b.json', outPath: 'c.json' });
  });
});
