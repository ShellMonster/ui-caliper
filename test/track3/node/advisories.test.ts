import { describe, expect, it } from 'vitest';
import { AI_SLOP_SIGNAL_CATALOG, CRAFT_ADVISORY_CATALOG } from '../../../src/core/advisories/catalog.js';
import {
  computeBoundedPixelStep,
  evaluateColorSignals,
  MAX_PIXEL_SAMPLES,
  srgbToOklch,
} from '../../../src/core/advisories/color.js';
import { applyCoOccurrenceGate } from '../../../src/core/advisories/gate.js';
import { classifySurfaceProfile } from '../../../src/core/advisories/profile.js';
import { analyzeAdvisories } from '../../../src/core/advisories/run.js';
import type {
  SpecExemptionProof,
  StandardsStyleFacts,
  StandardsWorkspaceFacts,
} from '../../../src/core/advisories/types.js';
import { evaluateTypographySignals } from '../../../src/core/advisories/typography.js';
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
    expect(
      applyCoOccurrenceGate([
        { id: 'S2', dimension: 'color', actual: 2, threshold: 2, sampleSize: 2, atomIds: ['#a'] },
        { id: 'S5', dimension: 'structure', actual: 3, threshold: 3, sampleSize: 3, atomIds: ['#b'] },
      ]),
    ).toEqual([]);

    expect(
      applyCoOccurrenceGate([
        { id: 'S1', dimension: 'color', actual: 0.9, threshold: 0.72, sampleSize: 50, atomIds: ['#a'] },
        { id: 'S2', dimension: 'color', actual: 2, threshold: 2, sampleSize: 2, atomIds: ['#b'] },
        { id: 'S3', dimension: 'color', actual: 2, threshold: 2, sampleSize: 2, atomIds: ['#c'] },
      ]),
    ).toEqual([]);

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

describe('L3 Signals S1-S10, Scoped T2->T3 Proof Exemption & 4,096 Pixel Cap (Blocker #6)', () => {
  it('never allows one element proof (a) to exempt unrelated elements (b/c/d) or glow halos (b/c)', () => {
    const styles = makeEmptyStyles({
      gradientCount: 3,
      gradientSurfaceAtomIds: ['a', 'b', 'c'],
      colorSamples: [
        { atomId: 'a', hex: '#6366f1', weight: 10 },
        { atomId: 'b', hex: '#6366f1', weight: 10 },
        { atomId: 'c', hex: '#6366f1', weight: 10 },
        { atomId: 'd', hex: '#6366f1', weight: 10 },
      ],
      restingGlowCount: 2,
      restingGlowAtomIds: ['b', 'c'],
      restingGlowColors: ['#6366f1', '#6366f1'],
    });

    // Giving ONLY element `a` a PassedSpecProof for #6366f1
    const proofOnlyA: SpecExemptionProof = {
      viewKey: 'v1',
      scopeId: 'doc:0',
      ruleId: 'brand-indigo',
      atomIds: ['a'],
      state: 'passed',
      fact: 'brandColor',
      value: '#6366f1',
    };

    const res = evaluateColorSignals(styles, undefined, [proofOnlyA]);
    // Only `a` is exempted (count=1); b/c/d still fire S1 and halos b/c still fire S3!
    expect(res.excludedBySpec).toEqual([{ id: 'S1', ruleId: 'brand-indigo', count: 1 }]);
    expect(res.signals.map((s) => s.id).sort()).toEqual(['S1', 'S3']);
  });

  it('never allows 12px borderRadius proofs to mask >= 2 non-concentric nested corner pairs (E >= 6px)', () => {
    const styles = makeEmptyStyles({
      radiusSamples: [
        { atomId: '#r1', radiusPx: 12 },
        { atomId: '#r2', radiusPx: 12 },
        { atomId: '#r3', radiusPx: 12 },
      ],
      concentricPairs: [
        { outerAtomId: '#r1', innerAtomId: '#r1i', outerRadiusPx: 12, innerRadiusPx: 12, paddingPx: 10, errorPx: 10 },
        { outerAtomId: '#r2', innerAtomId: '#r2i', outerRadiusPx: 12, innerRadiusPx: 12, paddingPx: 10, errorPx: 10 },
      ],
    });
    const radiusProofs: SpecExemptionProof[] = ['#r1', '#r2', '#r3'].map((id) => ({
      viewKey: 'v1',
      scopeId: 'doc:0',
      ruleId: 'radius-12',
      atomIds: [id],
      state: 'passed',
      fact: 'borderRadius',
      value: 12,
    }));

    const typo = evaluateTypographySignals(styles, 'marketing-landing', radiusProofs);
    // Clean uninvolved #r3 may be exempted, but non-concentric pairs (#r1, #r2) MUST keep S10 firing!
    expect(typo.signals.map((s) => s.id)).toContain('S10');

    // Round 2 Blocker #6b: `[12, 12, 12, 3]` where ONLY `3` is exempted and the three `12`s form
    // 2 non-concentric pairs -> after removing exempted `3`, remaining ratio is 3/3 = 1.0 >= 0.85 -> S10 MUST fire!
    const stylesWithOutlier3 = makeEmptyStyles({
      radiusSamples: [
        { atomId: '#r1', radiusPx: 12 },
        { atomId: '#r2', radiusPx: 12 },
        { atomId: '#r3', radiusPx: 12 },
        { atomId: '#r4', radiusPx: 3 },
      ],
      concentricPairs: [
        { outerAtomId: '#r1', innerAtomId: '#r1i', outerRadiusPx: 12, innerRadiusPx: 12, paddingPx: 10, errorPx: 10 },
        { outerAtomId: '#r2', innerAtomId: '#r2i', outerRadiusPx: 12, innerRadiusPx: 12, paddingPx: 10, errorPx: 10 },
      ],
    });
    const proofOnly3: SpecExemptionProof = {
      viewKey: 'v1',
      scopeId: 'doc:0',
      ruleId: 'radius-3',
      atomIds: ['#r4'],
      state: 'passed',
      fact: 'borderRadius',
      value: 3,
    };
    const recomputedS10 = evaluateTypographySignals(stylesWithOutlier3, 'marketing-landing', [proofOnly3]);
    expect(recomputedS10.excludedBySpec).toEqual([{ id: 'S10', ruleId: 'radius-3', count: 1 }]);
    expect(recomputedS10.signals.map((s) => s.id)).toContain('S10');
  });

  it('caps pixel reads strictly <= 4,096 even on a 203x504 fully transparent frame', () => {
    const transparent203x504: PixelImage = {
      width: 203,
      height: 504,
      data: new Uint8ClampedArray(203 * 504 * 4), // all alpha = 0
    };
    const step = computeBoundedPixelStep(203, 504);
    expect(Math.ceil(203 / step) * Math.ceil(504 / step)).toBeLessThanOrEqual(MAX_PIXEL_SAMPLES);

    const res = evaluateColorSignals(makeEmptyStyles({ gradientCount: 3 }), transparent203x504);
    expect(res.pixelReads).toBeLessThanOrEqual(MAX_PIXEL_SAMPLES);
    expect(res.skips).toContainEqual({ id: 'S1', reason: 'insufficient-chromatic-samples' });
  });

  it('computes OKLCh indigo-violet S1 from borrowed pixels and supports whole-frame brand proof exemption', () => {
    const indigo = srgbToOklch(99, 102, 241);
    expect(indigo.h).toBeGreaterThanOrEqual(240);
    expect(indigo.h).toBeLessThanOrEqual(305);

    const styles = makeEmptyStyles({ gradientCount: 3, gradientSurfaceAtomIds: ['#g1', '#g2', '#g3'] });
    const pixels = makeMixedPixels([99, 102, 241], [16, 185, 129], 0.8);

    expect(evaluateColorSignals(styles, pixels).signals.map((s) => s.id)).toContain('S1');

    // Round 2 Blocker #6a: a custom <page> element with atomId='page' MUST NOT act as a whole-frame wildcard!
    const spoofedPageElementProof: SpecExemptionProof = {
      viewKey: 'v1',
      scopeId: 'doc:0',
      ruleId: 'brand-indigo',
      atomIds: ['page'],
      state: 'passed',
      fact: 'brandColor',
      value: '#6366f1',
    };
    expect(evaluateColorSignals(styles, pixels, [spoofedPageElementProof]).signals.map((s) => s.id)).toContain(
      'S1',
    );

    // Whole-frame proof covering all gradient surfaces (or explicit scopeKind:'frame-backdrop') exempts indigo pixels
    const fullBrandProof: SpecExemptionProof = {
      viewKey: 'v1',
      scopeId: 'doc:0',
      ruleId: 'brand-indigo',
      atomIds: ['#g1', '#g2', '#g3'],
      state: 'passed',
      fact: 'brandColor',
      value: '#6366f1',
    };
    const withProof = evaluateColorSignals(styles, pixels, [fullBrandProof]);
    expect(withProof.signals.map((s) => s.id)).not.toContain('S1');
    expect(withProof.excludedBySpec).toContainEqual(
      expect.objectContaining({ id: 'S1', ruleId: 'brand-indigo' }),
    );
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
    expect(app?.ruleSkips).toContainEqual({ id: 'S7', reason: 'surface-not-applicable' });
    expect(app?.ruleSkips).toContainEqual({ id: 'S9', reason: 'surface-not-applicable' });

    expect(Object.keys(AI_SLOP_SIGNAL_CATALOG)).toHaveLength(10);
    expect(Object.keys(CRAFT_ADVISORY_CATALOG)).toHaveLength(3);
  });
});

describe('L3 Craft Advisories, Request Options & XSS-Safe Report Projections', () => {
  it('emits max 1 item per craft ID, ignores 3+1 grids, and escapes HTML in standards reports', () => {
    const workspace: StandardsWorkspaceFacts = {
      hasDockedPrimarySidebar: true,
      measuredTableRowCount: 15,
      formControlRatio: 0.4,
      heroEvidenceScore: 0,
      totalInteractiveCount: 20,
      peerFilterGroups: [
        { containerId: '#bar1', unlabeledCount: 9, bareLabelCount: 1, atomIds: ['#a'], bareLabelAtomIds: ['#l'] },
      ],
      kpiGrids: [
        // 3+1 MUST NOT trigger; 4+1 triggers
        { containerId: '#box3plus1', columns: 3, totalItems: 4, lastRowItems: 1, uniformWidth: true, isStaticGrid: true, atomIds: ['#b1'] },
        { containerId: '#kpi4plus1', columns: 4, totalItems: 5, lastRowItems: 1, uniformWidth: true, isStaticGrid: true, atomIds: ['#k1'] },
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
      expect(res.items.map((i) => i.id)).toEqual([
        'peer-filter-label-inconsistency',
        'kpi-orphan-last-row',
        'desktop-primary-nav-ellipsis',
      ]);
      expect(res.items[1].message).toContain('#kpi4plus1');
    }

    // Pure 3+1 grid emits 0 kpi-orphan-last-row advisories
    const only3Plus1 = analyzeAdvisories({
      mode: 'craft',
      workspace: {
        ...workspace,
        peerFilterGroups: [],
        desktopPrimaryNavEllipsis: [],
        kpiGrids: [
          { containerId: '#box3plus1', columns: 3, totalItems: 4, lastRowItems: 1, uniformWidth: true, isStaticGrid: true, atomIds: ['#b1'] },
        ],
      },
    });
    if (only3Plus1?.state === 'measured' && only3Plus1.mode === 'craft') {
      expect(only3Plus1.items).toEqual([]);
    }

    expect(summarizeAdvisoriesResult(res)).toMatchObject({ mode: 'craft', itemCount: 3 });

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
