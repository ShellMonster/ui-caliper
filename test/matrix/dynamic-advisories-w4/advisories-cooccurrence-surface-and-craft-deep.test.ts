import { describe, expect, it } from 'vitest';
import {
  computeBoundedPixelStep,
  evaluateColorSignals,
  MAX_PIXEL_SAMPLES,
  srgbToOklch,
} from '../../../src/core/advisories/color.js';
import {
  applyCoOccurrenceGate,
  MIN_COOCCURRENCE_DIMENSIONS,
  MIN_COOCCURRENCE_SIGNALS,
} from '../../../src/core/advisories/gate.js';
import { classifySurfaceProfile } from '../../../src/core/advisories/profile.js';
import { analyzeAdvisories } from '../../../src/core/advisories/run.js';
import { evaluateTypographySignals } from '../../../src/core/advisories/typography.js';
import type {
  SpecExemptionProof,
  StandardsStyleFacts,
  StandardsWorkspaceFacts,
} from '../../../src/core/advisories/types.js';
import type { PixelImage } from '../../../src/core/png-codec.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { AiSlopSignal } from '../../../src/core/types/l3/advisory.js';
import type { TypographySample } from '../../../src/core/types/typography.js';

function box(left: number, top: number, width: number, height: number): BoxRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    midX: left + width / 2,
    midY: top + height / 2,
  };
}

function solidImage(width: number, height: number, rgb: readonly [number, number, number]): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const off = i * 4;
    data[off] = rgb[0];
    data[off + 1] = rgb[1];
    data[off + 2] = rgb[2];
    data[off + 3] = 255;
  }
  return { width, height, data };
}

function baseWorkspace(overrides: Partial<StandardsWorkspaceFacts> = {}): StandardsWorkspaceFacts {
  return {
    hasDockedPrimarySidebar: false,
    measuredTableRowCount: 0,
    formControlRatio: 0,
    heroEvidenceScore: 0,
    totalInteractiveCount: 0,
    peerFilterGroups: [],
    kpiGrids: [],
    desktopPrimaryNavEllipsis: [],
    actionBars: [],
    formLabelGroups: [],
    truncated: false,
    nodesVisited: 50,
    ...overrides,
  };
}

function baseStyles(overrides: Partial<StandardsStyleFacts> = {}): StandardsStyleFacts {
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
    nodesVisited: 100,
    ...overrides,
  };
}

function makeSample(
  id: string,
  role: TypographySample['role'],
  fontSize: number,
  r: BoxRect,
  overrides: Partial<TypographySample> = {},
): TypographySample {
  return {
    sampleId: id,
    atomId: id,
    source: 'css-computed',
    selector: `#${id}`,
    label: id,
    role,
    fontSize,
    unit: 'px',
    script: 'latin',
    rect: r,
    ...overrides,
  };
}

function makeAtom(id: string, r: BoxRect, overrides: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: id,
    selector: `#${id}`,
    regionId: 'main',
    directParentId: 'stack-1',
    ancestorAtomIds: [],
    rect: r,
    hasDistinctSurface: true,
    ...overrides,
  };
}

describe('advisories: surface auto classifier & co-occurrence gate knife-edges', () => {
  it('classifies app-workspace vs marketing-landing vs ambiguous skip and lets explicit override win', () => {
    expect(classifySurfaceProfile(undefined)).toEqual({
      surface: undefined,
      source: 'skipped',
      reason: 'missing-workspace-facts',
    });
    expect(classifySurfaceProfile(undefined, 'app-workspace')).toEqual({
      surface: 'app-workspace',
      source: 'explicit',
    });

    // High-density workspace (sidebar=3 + tableRows=5 -> +3 = 6 >= 3 & >= 0+2)
    const ws = classifySurfaceProfile(
      baseWorkspace({ hasDockedPrimarySidebar: true, measuredTableRowCount: 5, formControlRatio: 0.4, totalInteractiveCount: 10 }),
    );
    expect(ws).toEqual({ surface: 'app-workspace', source: 'inferred' });

    // Marketing landing (heroEvidenceScore=2 + clean marketing flags -> 4 >= 3 & >= 0+2)
    const mkt = classifySurfaceProfile(
      baseWorkspace({ heroEvidenceScore: 2, hasDockedPrimarySidebar: false, measuredTableRowCount: 0, formControlRatio: 0.1 }),
    );
    expect(mkt).toEqual({ surface: 'marketing-landing', source: 'inferred' });

    // Ambiguous tie (workspaceScore=3 from sidebar, marketingScore=3 from heroEvidenceScore=3 -> diff < 2 -> skipped!)
    const ambig = classifySurfaceProfile(
      baseWorkspace({ hasDockedPrimarySidebar: true, heroEvidenceScore: 3 }),
    );
    expect(ambig).toEqual({
      surface: undefined,
      source: 'skipped',
      reason: 'insufficient-surface-evidence',
    });
  });

  it('applyCoOccurrenceGate requires >=3 distinct signal IDs across >=2 dimensions and deduplicates duplicate IDs', () => {
    expect(MIN_COOCCURRENCE_SIGNALS).toBe(3);
    expect(MIN_COOCCURRENCE_DIMENSIONS).toBe(2);

    const s1: AiSlopSignal = { id: 'S1', dimension: 'color', actual: 0.85, threshold: 0.72, sampleSize: 40, atomIds: ['a1'] };
    const s2: AiSlopSignal = { id: 'S2', dimension: 'color', actual: 2, threshold: 2, sampleSize: 2, atomIds: ['a2'] };
    const s3: AiSlopSignal = { id: 'S3', dimension: 'color', actual: 3, threshold: 2, sampleSize: 3, atomIds: ['a3'] };
    const s4: AiSlopSignal = { id: 'S4', dimension: 'structure', actual: 2, threshold: 2, sampleSize: 2, atomIds: ['a4'] };

    // 2 signals across 2 dims -> [] (single/pair weak signals never trigger!)
    expect(applyCoOccurrenceGate([s1, s4])).toEqual([]);
    // 3 signals all in 1 dimension (color) -> []
    expect(applyCoOccurrenceGate([s1, s2, s3])).toEqual([]);
    // Duplicate IDs collapsed: [s1, s1, s4] -> only 2 distinct IDs -> []
    expect(applyCoOccurrenceGate([s1, s1, s4])).toEqual([]);

    // 3 distinct signals across 2 dimensions -> 1 summary advisory (canonical sorted IDs, zh & en)
    const outEn = applyCoOccurrenceGate([s4, s2, s1], 'en');
    expect(outEn).toHaveLength(1);
    const itemEn = outEn[0]!;
    expect(itemEn.affectsScore).toBe(false);
    expect(itemEn.affectsGate).toBe(false);
    expect(itemEn.autoFix).toBe(false);
    expect(itemEn.signals.map((s) => s.id)).toEqual(['S1', 'S2', 'S4']);
    expect(itemEn.message).toContain('3 co-occurring');

    const outZh = applyCoOccurrenceGate([s4, s2, s1], 'zh');
    expect(outZh).toHaveLength(1);
    expect(outZh[0]!.message).toContain('2 个独立维度');
  });
});

describe('advisories: S1 OKLCH hue ring, S10 concentric radius, and cross-rule dedup + L2 proof exemptions', () => {
  it('S1 OKLCH hue ring boundaries (240..305), bounded pixel sampling <=4096, and S10 concentric errorPx>=6 knife-edge', () => {
    // Pure indigo (#4f46e5 -> OKLCh hue ~276 in [240, 305], high chroma) vs emerald (#10b981 -> hue ~163 outside)
    const indigo = srgbToOklch(0x4f, 0x46, 0xe5);
    expect(indigo.h).toBeGreaterThanOrEqual(240);
    expect(indigo.h).toBeLessThanOrEqual(305);
    expect(indigo.c).toBeGreaterThan(0.15);

    const emerald = srgbToOklch(0x10, 0xb9, 0x81);
    expect(emerald.h).toBeLessThan(240);

    // Extreme aspect ratio strip still obeys <= MAX_PIXEL_SAMPLES (4096)
    const step = computeBoundedPixelStep(203, 504);
    expect(Math.ceil(203 / step) * Math.ceil(504 / step)).toBeLessThanOrEqual(MAX_PIXEL_SAMPLES);

    const indigoImg = solidImage(100, 100, [0x4f, 0x46, 0xe5]);
    const colorHit = evaluateColorSignals(
      baseStyles({ gradientCount: 2, gradientSurfaceAtomIds: ['g1', 'g2'] }),
      indigoImg,
    );
    expect(colorHit.pixelReads).toBeLessThanOrEqual(MAX_PIXEL_SAMPLES);
    expect(colorHit.signals.map((s) => s.id)).toEqual(['S1']);

    // Frame-backdrop brandColor proof exempts indigo pixels and records excludedBySpec count
    const brandProof: SpecExemptionProof = {
      viewKey: 'v1',
      scopeId: 'root',
      ruleId: 'brand-primary',
      atomIds: ['g1', 'g2'],
      state: 'passed',
      fact: 'brandColor',
      value: '#4f46e5',
      scopeKind: 'frame-backdrop',
    };
    const colorExempt = evaluateColorSignals(
      baseStyles({ gradientCount: 2, gradientSurfaceAtomIds: ['g1', 'g2'] }),
      indigoImg,
      [brandProof],
    );
    expect(colorExempt.signals).toEqual([]);
    expect(colorExempt.excludedBySpec).toHaveLength(1);
    expect(colorExempt.excludedBySpec[0].ruleId).toBe('brand-primary');
    expect(colorExempt.excludedBySpec[0].count).toBeGreaterThan(0);

    // S10 concentric radius: errorPx=5.99 clean vs errorPx=6.00 fires!
    const radii = [
      { atomId: 'r1', radiusPx: 12 },
      { atomId: 'r2', radiusPx: 12 },
      { atomId: 'r3', radiusPx: 14 },
      { atomId: 'r4', radiusPx: 16 },
    ];
    const s10Below = evaluateTypographySignals(
      baseStyles({
        radiusSamples: radii,
        concentricPairs: [
          { outerAtomId: 'r1', innerAtomId: 'r2', outerRadiusPx: 12, innerRadiusPx: 12, paddingPx: 6, errorPx: 5.99 },
          { outerAtomId: 'r3', innerAtomId: 'r4', outerRadiusPx: 12, innerRadiusPx: 12, paddingPx: 6, errorPx: 5.99 },
        ],
      }),
      'marketing-landing',
    );
    expect(s10Below.signals.filter((s) => s.id === 'S10')).toEqual([]);

    const s10At6 = evaluateTypographySignals(
      baseStyles({
        radiusSamples: radii,
        concentricPairs: [
          { outerAtomId: 'r1', innerAtomId: 'r2', outerRadiusPx: 12, innerRadiusPx: 12, paddingPx: 6, errorPx: 6 },
          { outerAtomId: 'r3', innerAtomId: 'r4', outerRadiusPx: 12, innerRadiusPx: 12, paddingPx: 6, errorPx: 6 },
        ],
      }),
      'marketing-landing',
    );
    expect(s10At6.signals.filter((s) => s.id === 'S10')).toHaveLength(1);
  });

  it('deduplicates #092 vs #094 via boxedRowControlIds, deduplicates #093 vs L0 sibling-gap, and enforces scoped PassedSpecProof', () => {
    // 3 bloated mobile settings rows: pitch=72 (>60), fontSize=14 (72/14 = 5.14 >= 3.8), control height=56 (56/14=4.0 >= 3.6)
    // WITHOUT dedup, both #094 (mobile-list-row-boxed-control-bloat) and #092 (control-font-proportion-imbalance) would fire!
    // WITH shared boxedRowControlIds, ONLY #094 fires for those 3 row controls!
    const rowAtoms: VisualAtom[] = [];
    const rowSamples: TypographySample[] = [];
    for (let i = 0; i < 3; i++) {
      const y = 100 + i * 72;
      const cid = `row-ctrl-${i}`;
      const lid = `row-lbl-${i}`;
      rowAtoms.push(
        makeAtom(cid, box(220, y, 120, 56), {
          directParentId: 'settings-list',
          fontSizePx: 14,
        }),
      );
      rowSamples.push(makeSample(lid, 'form-label', 14, box(16, y + 16, 140, 20), { groupContainerId: 'settings-list' }));
      rowSamples.push(makeSample(cid, 'button-solid', 14, box(220, y, 120, 56), { groupContainerId: 'settings-list', hasDistinctSurface: true }));
    }

    // Also add 5 isomorphic stack cards with an outlier gap between card-2 and card-3 (10, 10, 44, 10)
    const stackAtoms: VisualAtom[] = [
      makeAtom('card-0', box(16, 400, 300, 40), { kind: 'card', directParentId: 'card-stack' }),
      makeAtom('card-1', box(16, 450, 300, 40), { kind: 'card', directParentId: 'card-stack' }),
      makeAtom('card-2', box(16, 500, 300, 40), { kind: 'card', directParentId: 'card-stack' }),
      makeAtom('card-3', box(16, 584, 300, 40), { kind: 'card', directParentId: 'card-stack' }), // gap = 44
      makeAtom('card-4', box(16, 634, 300, 40), { kind: 'card', directParentId: 'card-stack' }),
    ];

    // 1) Without L0 sibling-gap dedup -> #094 AND #093 fire, #092 is muted by boxedRowControlIds!
    const craftRes = analyzeAdvisories({
      mode: 'craft',
      platform: 'ios',
      viewportWidth: 390,
      retainedAtoms: [...rowAtoms, ...stackAtoms],
      typographySamples: rowSamples,
      lang: 'en',
    });
    expect(craftRes).toBeDefined();
    expect(craftRes!.state).toBe('measured');
    if (craftRes!.state !== 'measured') throw new Error('Expected measured craft result');
    const ids = craftRes!.items.map((it) => ('id' in it ? it.id : 'summary'));
    expect(ids).toContain('mobile-list-row-boxed-control-bloat');
    expect(ids).toContain('vertical-rhythm-gap-outlier');
    expect(ids).not.toContain('control-font-proportion-imbalance');

    // 2) With L0 l0SiblingGapPairKeys containing 'card-2|card-3' -> #093 is strictly deduplicated!
    const dedupedRes = analyzeAdvisories({
      mode: 'craft',
      platform: 'ios',
      viewportWidth: 390,
      retainedAtoms: [...rowAtoms, ...stackAtoms],
      typographySamples: rowSamples,
      l0SiblingGapPairKeys: new Set(['card-2|card-3']),
    });
    if (!dedupedRes || dedupedRes.state !== 'measured') throw new Error('Expected measured craft result');
    expect(dedupedRes.items.map((it) => ('id' in it ? it.id : 'summary'))).not.toContain('vertical-rhythm-gap-outlier');

    // 3) Scoped PassedSpecProof: wrong viewKey does NOT exempt; matching viewKey+scopeId DOES exempt!
    const wrongViewProofs: SpecExemptionProof[] = [
      { viewKey: 'other-view', scopeId: 's1', ruleId: 'r-gap', atomIds: ['card-2', 'card-3'], state: 'passed', fact: 'siblingSpacing', value: 44 },
      { viewKey: 'other-view', scopeId: 's1', ruleId: 'r-ht', atomIds: ['row-ctrl-0', 'row-ctrl-1', 'row-ctrl-2'], state: 'passed', fact: 'controlHeight', value: 56 },
    ];
    const notExempt = analyzeAdvisories({
      mode: 'craft',
      platform: 'ios',
      viewportWidth: 390,
      retainedAtoms: [...rowAtoms, ...stackAtoms],
      typographySamples: rowSamples,
      viewKey: 'current-view',
      scopeId: 's1',
      passedProofs: wrongViewProofs,
    });
    if (!notExempt || notExempt.state !== 'measured') throw new Error('Expected measured craft result');
    expect(notExempt.items.map((it) => ('id' in it ? it.id : 'summary'))).toContain('vertical-rhythm-gap-outlier');
    expect(notExempt.items.map((it) => ('id' in it ? it.id : 'summary'))).toContain('mobile-list-row-boxed-control-bloat');

    const matchingProofs: SpecExemptionProof[] = wrongViewProofs.map((p) => ({ ...p, viewKey: 'current-view' }));
    const exempt = analyzeAdvisories({
      mode: 'craft',
      platform: 'ios',
      viewportWidth: 390,
      retainedAtoms: [...rowAtoms, ...stackAtoms],
      typographySamples: rowSamples,
      viewKey: 'current-view',
      scopeId: 's1',
      passedProofs: matchingProofs,
    });
    if (!exempt || exempt.state !== 'measured') throw new Error('Expected measured craft result');
    expect(exempt.items).toEqual([]);
  });
});
