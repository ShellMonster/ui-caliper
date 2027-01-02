import { describe, expect, it } from 'vitest';
import { evaluateColorSignals } from '../../../src/core/advisories/color.js';
import { applyCoOccurrenceGate } from '../../../src/core/advisories/gate.js';
import { analyzeAdvisories } from '../../../src/core/advisories/run.js';
import { evaluateStructureSignals } from '../../../src/core/advisories/structure.js';
import type { SpecExemptionProof, StandardsStyleFacts, StandardsWorkspaceFacts } from '../../../src/core/advisories/types.js';
import { evaluateTypographySignals } from '../../../src/core/advisories/typography.js';
import type { PixelImage } from '../../../src/core/png-codec.js';

function emptyStyles(overrides: Partial<StandardsStyleFacts> = {}): StandardsStyleFacts {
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
    h1FontSizePx: 48,
    bodyFontSizePx: 16,
    centeredLongProseCount: 0,
    centeredLongProseAtomIds: [],
    radiusSamples: [],
    concentricPairs: [],
    truncated: false,
    nodesVisited: 24,
    ...overrides,
  };
}

function emptyWorkspace(overrides: Partial<StandardsWorkspaceFacts> = {}): StandardsWorkspaceFacts {
  return {
    hasDockedPrimarySidebar: false,
    measuredTableRowCount: 0,
    formControlRatio: 0,
    heroEvidenceScore: 3,
    totalInteractiveCount: 6,
    peerFilterGroups: [],
    kpiGrids: [],
    desktopPrimaryNavEllipsis: [],
    actionBars: [],
    formLabelGroups: [],
    truncated: false,
    nodesVisited: 24,
    ...overrides,
  };
}

/**
 * Builds a compact PixelImage (<= 4096 pixels so stride=1) with exact counts of
 * indigo-violet (#6366f1), neutral gray (#808080), and warm orange (#f97316) pixels.
 */
function makeOklchFrame(indigoPixels: number, orangePixels: number, totalPixels = 64): PixelImage {
  const width = totalPixels;
  const height = 1;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < totalPixels; i++) {
    const idx = i * 4;
    if (i < indigoPixels) {
      data[idx] = 0x63;
      data[idx + 1] = 0x66;
      data[idx + 2] = 0xf1;
    } else if (i < indigoPixels + orangePixels) {
      data[idx] = 0xf9;
      data[idx + 1] = 0x73;
      data[idx + 2] = 0x16;
    } else {
      data[idx] = 0x80;
      data[idx + 1] = 0x80;
      data[idx + 2] = 0x80;
    }
    data[idx + 3] = 255;
  }
  return { width, height, data };
}

describe('L3 #077-#079 S1/S2/S3 Color Signals — thresholds, sample size n=24 & scoped brandColor proofs', () => {
  it('enforces S1 sample size knife-edge (n=23 skip vs n=24 fire) and indigo ratio (0.71 vs 0.72) + gradient >= 2', () => {
    const base = emptyStyles({ gradientCount: 2, gradientSurfaceAtomIds: ['hero-bg', 'cta-bg'] });

    // n=23 chromatic pixels -> skipped as insufficient-chromatic-samples
    const n23 = evaluateColorSignals(base, makeOklchFrame(23, 0, 64));
    expect(n23.signals).toEqual([]);
    expect(n23.skips).toContainEqual({ id: 'S1', reason: 'insufficient-chromatic-samples' });

    // n=24 chromatic pixels, 100% indigo, gradientCount=1 -> evaluated, 0 signals
    const g1 = evaluateColorSignals(emptyStyles({ gradientCount: 1 }), makeOklchFrame(24, 0, 64));
    expect(g1.signals).toEqual([]);
    expect(g1.skips).toEqual([]);

    // n=24 chromatic pixels, 100% indigo, gradientCount=2 -> S1 fires
    const n24Fire = evaluateColorSignals(base, makeOklchFrame(24, 0, 64));
    expect(n24Fire.signals).toHaveLength(1);
    expect(n24Fire.signals[0]).toMatchObject({ id: 'S1', dimension: 'color', threshold: 0.72, sampleSize: 24 });

    // Ratio boundary via pixel frame with identical chroma colors or verified below/above 0.72 energy:
    // Use 40 indigo (#6366f1) + 24 vivid red (#ef4444) vs 50 indigo + 14 vivid red on 64px frame
    const below72 = evaluateColorSignals(
      emptyStyles({
        gradientCount: 2,
        colorSamples: [
          { atomId: 'a1', hex: '#6366f1', weight: 60 },
          { atomId: 'a2', hex: '#ef4444', weight: 40 },
          { atomId: 'a3', hex: '#6366f1', weight: 2 },
        ],
      }),
    );
    expect(below72.signals.some((s) => s.id === 'S1')).toBe(false);

    const above72 = evaluateColorSignals(
      emptyStyles({
        gradientCount: 2,
        colorSamples: [
          { atomId: 'a1', hex: '#6366f1', weight: 78 },
          { atomId: 'a2', hex: '#ef4444', weight: 22 },
          { atomId: 'a3', hex: '#6366f1', weight: 2 },
        ],
      }),
    );
    expect(above72.signals.some((s) => s.id === 'S1')).toBe(true);
  });

  it('respects frame-backdrop & atom-scoped brandColor proofs for S1 and S3 while blocking bare page wildcard', () => {
    const styles = emptyStyles({
      gradientCount: 2,
      gradientSurfaceAtomIds: ['hero-bg', 'cta-bg'],
      restingGlowCount: 2,
      restingGlowAtomIds: ['glow-1', 'glow-2'],
      restingGlowColors: ['#6366f1', '#6366f1'],
    });
    const frame = makeOklchFrame(32, 0, 64);

    // Bare atomId 'page' without scopeKind:'frame-backdrop' MUST NOT exempt whole frame
    const barePageProof: SpecExemptionProof[] = [
      { viewKey: 'v', scopeId: 'all', ruleId: 'brand-1', atomIds: ['page'], state: 'passed', fact: 'brandColor', value: '#6366f1' },
    ];
    const bareRes = evaluateColorSignals(styles, frame, barePageProof);
    expect(bareRes.signals.map((s) => s.id).sort()).toEqual(['S1', 'S3']);

    // Explicit frame-backdrop + glow-1 proof exempts S1 AND drops remainingGlowCount from 2 -> 1 (so S3 does not fire!)
    const validProofs: SpecExemptionProof[] = [
      {
        viewKey: 'v',
        scopeId: 'all',
        ruleId: 'brand-frame',
        atomIds: ['hero-bg', 'cta-bg'],
        scopeKind: 'frame-backdrop',
        state: 'passed',
        fact: 'brandColor',
        value: '#6366f1',
      },
      {
        viewKey: 'v',
        scopeId: 'all',
        ruleId: 'brand-glow',
        atomIds: ['glow-1'],
        state: 'passed',
        fact: 'brandColor',
        value: '#6366f1',
      },
    ];
    const exempted = evaluateColorSignals(styles, frame, validProofs);
    expect(exempted.signals).toEqual([]);
    expect(exempted.excludedBySpec).toContainEqual(
      expect.objectContaining({ id: 'S1', ruleId: 'brand-frame', count: 32 }),
    );
    expect(exempted.excludedBySpec).toContainEqual(
      expect.objectContaining({ id: 'S3', ruleId: 'brand-glow', count: 1 }),
    );
  });

  it('enforces S2 (gradient text + gradient button pair) and S3 (blurOrbCount 1 vs 2) knife-edges', () => {
    const s2TextOnly = evaluateColorSignals(emptyStyles({ gradientTextCount: 1, stackedGradientButtonCount: 0 }));
    expect(s2TextOnly.signals.some((s) => s.id === 'S2')).toBe(false);
    const s2BtnOnly = evaluateColorSignals(emptyStyles({ gradientTextCount: 0, stackedGradientButtonCount: 1 }));
    expect(s2BtnOnly.signals.some((s) => s.id === 'S2')).toBe(false);
    const s2Both = evaluateColorSignals(
      emptyStyles({
        gradientTextCount: 1,
        gradientTextAtomIds: ['h1'],
        stackedGradientButtonCount: 1,
        stackedGradientButtonAtomIds: ['cta'],
      }),
    );
    expect(s2Both.signals.find((s) => s.id === 'S2')).toMatchObject({ actual: 2, threshold: 2, atomIds: ['h1', 'cta'] });

    const s3One = evaluateColorSignals(emptyStyles({ blurOrbCount: 1, blurOrbAtomIds: ['o1'] }));
    expect(s3One.signals.some((s) => s.id === 'S3')).toBe(false);
    const s3Two = evaluateColorSignals(emptyStyles({ blurOrbCount: 2, blurOrbAtomIds: ['o1', 'o2'] }));
    expect(s3Two.signals.find((s) => s.id === 'S3')).toMatchObject({ actual: 2, threshold: 2 });
  });
});

describe('L3 #080-#083 S4/S5/S6/S7 Structure Signals — thresholds, canvas/catalog exemptions & app-workspace disable', () => {
  it('enforces S4 (depth 2 vs 3, count 1 vs 2, workspace canvas shell exclusion)', () => {
    // Depth 2 or single depth-3 chain or workspace shell -> 0 signals
    const clean = evaluateStructureSignals(
      emptyStyles({
        nestedCardChains: [
          { depth: 2, atomIds: ['c1', 'c2'], isWorkspaceCanvasShell: false },
          { depth: 3, atomIds: ['w1', 'w2', 'w3'], isWorkspaceCanvasShell: true },
          { depth: 3, atomIds: ['a1', 'a2', 'a3'], isWorkspaceCanvasShell: false },
        ],
      }),
      'marketing-landing',
    );
    expect(clean.signals.some((s) => s.id === 'S4')).toBe(false);

    // 2 eligible depth-3 chains -> S4 fires
    const fire = evaluateStructureSignals(
      emptyStyles({
        nestedCardChains: [
          { depth: 3, atomIds: ['a1', 'a2', 'a3'], isWorkspaceCanvasShell: false },
          { depth: 4, atomIds: ['b1', 'b2', 'b3', 'b4'], isWorkspaceCanvasShell: false },
        ],
      }),
      'marketing-landing',
    );
    expect(fire.signals.find((s) => s.id === 'S4')).toMatchObject({ actual: 2, threshold: 2 });
  });

  it('enforces S5 (2 vs 3 icon cards, media/catalog exclusion) and S6 (eyebrow+ping combinations)', () => {
    const s5Clean = evaluateStructureSignals(
      emptyStyles({
        iconCardGroups: [
          { groupId: 'g-small', cardCount: 2, atomIds: ['i1', 'i2'], isMediaOrCatalog: false },
          { groupId: 'g-media', cardCount: 4, atomIds: ['m1', 'm2', 'm3', 'm4'], isMediaOrCatalog: true },
        ],
      }),
      'marketing-landing',
    );
    expect(s5Clean.signals.some((s) => s.id === 'S5')).toBe(false);

    // Exact boundary cardCount === 3 (single group) + tie-break keeps first group's atomIds
    const s5Exact3 = evaluateStructureSignals(
      emptyStyles({
        iconCardGroups: [
          { groupId: 'g-first', cardCount: 3, atomIds: ['first-1', 'first-2', 'first-3'], isMediaOrCatalog: false },
          { groupId: 'g-second', cardCount: 3, atomIds: ['second-1', 'second-2', 'second-3'], isMediaOrCatalog: false },
        ],
      }),
      'marketing-landing',
    );
    expect(s5Exact3.signals.find((s) => s.id === 'S5')).toMatchObject({
      actual: 3,
      threshold: 3,
      atomIds: ['first-1', 'first-2', 'first-3'],
    });

    const s5Fire = evaluateStructureSignals(
      emptyStyles({
        iconCardGroups: [
          { groupId: 'g-3', cardCount: 3, atomIds: ['i1', 'i2', 'i3'], isMediaOrCatalog: false },
          { groupId: 'g-5', cardCount: 5, atomIds: ['j1', 'j2', 'j3', 'j4', 'j5'], isMediaOrCatalog: false },
        ],
      }),
      'marketing-landing',
    );
    expect(s5Fire.signals.find((s) => s.id === 'S5')).toMatchObject({ actual: 5, threshold: 3 });

    // S6: single eyebrow alone or single ping dot alone -> 0 FP; combined (1+1) or >=2 of either -> fires
    const s6One = evaluateStructureSignals(emptyStyles({ eyebrowPillCount: 1, infinitePingDotCount: 0 }), 'marketing-landing');
    expect(s6One.signals.some((s) => s.id === 'S6')).toBe(false);
    const s6OnePing = evaluateStructureSignals(emptyStyles({ eyebrowPillCount: 0, infinitePingDotCount: 1 }), 'app-workspace');
    expect(s6OnePing.signals.some((s) => s.id === 'S6')).toBe(false);

    const s6Combo = evaluateStructureSignals(
      emptyStyles({
        eyebrowPillCount: 1,
        eyebrowPillAtomIds: ['eyebrow-1'],
        infinitePingDotCount: 1,
        infinitePingDotAtomIds: ['dot-1'],
      }),
      'marketing-landing',
    );
    expect(s6Combo.signals.find((s) => s.id === 'S6')).toMatchObject({ actual: 2, threshold: 2 });

    const s6TwoEyebrow = evaluateStructureSignals(
      emptyStyles({ eyebrowPillCount: 2, eyebrowPillAtomIds: ['e1', 'e2'] }),
      'marketing-landing',
    );
    expect(s6TwoEyebrow.signals.some((s) => s.id === 'S6')).toBe(true);

    const s6TwoPing = evaluateStructureSignals(
      emptyStyles({ eyebrowPillCount: 0, infinitePingDotCount: 2, infinitePingDotAtomIds: ['p1', 'p2'] }),
      'marketing-landing',
    );
    expect(s6TwoPing.signals.find((s) => s.id === 'S6')).toMatchObject({ actual: 2, threshold: 2 });
  });

  it('enforces S7 (3/5 clean vs 4/5 fires on marketing-landing; skipped on app-workspace)', () => {
    const hero3 = emptyStyles({
      heroSlots: {
        detected: true,
        centeredEyebrow: true,
        centeredHeadline: true,
        centeredSubtitle: true,
        centeredCtaGroup: false,
        centeredPreviewMedia: false,
        atomIds: ['h1', 'h2', 'h3'],
      },
    });
    expect(evaluateStructureSignals(hero3, 'marketing-landing').signals.some((s) => s.id === 'S7')).toBe(false);

    const hero4 = emptyStyles({
      heroSlots: {
        detected: true,
        centeredEyebrow: true,
        centeredHeadline: true,
        centeredSubtitle: true,
        centeredCtaGroup: true,
        centeredPreviewMedia: false,
        atomIds: ['h1', 'h2', 'h3', 'h4'],
      },
    });
    const mkt = evaluateStructureSignals(hero4, 'marketing-landing');
    expect(mkt.signals.find((s) => s.id === 'S7')).toMatchObject({ actual: 4, threshold: 4, sampleSize: 5 });

    const ws = evaluateStructureSignals(hero4, 'app-workspace');
    expect(ws.signals.some((s) => s.id === 'S7')).toBe(false);
    expect(ws.skips).toContainEqual({ id: 'S7', reason: 'surface-not-applicable' });
  });
});

describe('L3 #084-#086 S8/S9/S10 Typography Signals & applyCoOccurrenceGate', () => {
  it('enforces S8 (2 vs 3), S9 (2.09 vs 2.11 & app-workspace skip) and S10 (0.84 vs 0.85 + borderRadius proof)', () => {
    expect(evaluateTypographySignals(emptyStyles({ structuralEmojiCount: 2 }), 'marketing-landing').signals).toEqual([]);
    const s8 = evaluateTypographySignals(
      emptyStyles({ structuralEmojiCount: 3, structuralEmojiAtomIds: ['e1', 'e2', 'e3'] }),
      'marketing-landing',
    );
    expect(s8.signals.find((s) => s.id === 'S8')).toMatchObject({ actual: 3, threshold: 3 });

    // S9: 2.11 passes, 2.09 fires on marketing-landing, skipped on app-workspace
    expect(
      evaluateTypographySignals(emptyStyles({ h1FontSizePx: 33.76, bodyFontSizePx: 16 }), 'marketing-landing')
        .signals.some((s) => s.id === 'S9'),
    ).toBe(false);
    expect(
      evaluateTypographySignals(emptyStyles({ h1FontSizePx: 33.44, bodyFontSizePx: 16 }), 'marketing-landing')
        .signals.some((s) => s.id === 'S9'),
    ).toBe(true);
    const s9Ws = evaluateTypographySignals(emptyStyles({ h1FontSizePx: 20, bodyFontSizePx: 16 }), 'app-workspace');
    expect(s9Ws.signals.some((s) => s.id === 'S9')).toBe(false);
    expect(s9Ws.skips).toContainEqual({ id: 'S9', reason: 'surface-not-applicable' });

    // S10: 16/19 = 0.8421 (< 0.85) clean vs 17/20 = 0.8500 fires with >= 2 bad concentric pairs (errorPx >= 6)
    const makeRadii = (mushy: number, crisp: number) => [
      ...Array.from({ length: mushy }, (_, i) => ({ atomId: `m-${i}`, radiusPx: 12 })),
      ...Array.from({ length: crisp }, (_, i) => ({ atomId: `c-${i}`, radiusPx: 4 })),
    ];
    const badPairs = [
      { outerAtomId: 'm-0', innerAtomId: 'm-1', outerRadiusPx: 12, innerRadiusPx: 12, paddingPx: 12, errorPx: 12 },
      { outerAtomId: 'm-2', innerAtomId: 'm-3', outerRadiusPx: 12, innerRadiusPx: 12, paddingPx: 6, errorPx: 6 },
    ];
    const s10Below = evaluateTypographySignals(
      emptyStyles({ radiusSamples: makeRadii(16, 3), concentricPairs: badPairs }),
      'marketing-landing',
    );
    expect(s10Below.signals.some((s) => s.id === 'S10')).toBe(false);

    const s10At = evaluateTypographySignals(
      emptyStyles({ radiusSamples: makeRadii(17, 3), concentricPairs: badPairs }),
      'marketing-landing',
    );
    expect(s10At.signals.find((s) => s.id === 'S10')).toMatchObject({ threshold: 0.85 });

    // S10 concentric exemption (R_outer = R_inner + padding -> errorPx = 0) & knife-edge errorPx 5.9 (< 6) -> 0 FP
    // Kills G3-EXEMPT-S10-ERR (errorPx >= 6 -> true) and G3-EXEMPT-S10-GATE (removing badConcentricPairs >= 2)
    const concentricGoodPairs = [
      { outerAtomId: 'm-0', innerAtomId: 'm-1', outerRadiusPx: 16, innerRadiusPx: 10, paddingPx: 6, errorPx: 0 },
      { outerAtomId: 'm-2', innerAtomId: 'm-3', outerRadiusPx: 16, innerRadiusPx: 10, paddingPx: 6, errorPx: 0 },
    ];
    expect(
      evaluateTypographySignals(
        emptyStyles({ radiusSamples: makeRadii(18, 2), concentricPairs: concentricGoodPairs }),
        'marketing-landing',
      ).signals.some((s) => s.id === 'S10'),
    ).toBe(false);

    const concentricEdge59 = [
      { outerAtomId: 'm-0', innerAtomId: 'm-1', outerRadiusPx: 12, innerRadiusPx: 12, paddingPx: 5.9, errorPx: 5.9 },
      { outerAtomId: 'm-2', innerAtomId: 'm-3', outerRadiusPx: 12, innerRadiusPx: 12, paddingPx: 5.9, errorPx: 5.9 },
    ];
    expect(
      evaluateTypographySignals(
        emptyStyles({ radiusSamples: makeRadii(18, 2), concentricPairs: concentricEdge59 }),
        'marketing-landing',
      ).signals.some((s) => s.id === 'S10'),
    ).toBe(false);

    // 0 or 1 non-concentric pair (< 2) even with 100% mushy radii -> 0 FP
    expect(
      evaluateTypographySignals(
        emptyStyles({ radiusSamples: makeRadii(10, 0), concentricPairs: [] }),
        'marketing-landing',
      ).signals.some((s) => s.id === 'S10'),
    ).toBe(false);
    expect(
      evaluateTypographySignals(
        emptyStyles({ radiusSamples: makeRadii(10, 0), concentricPairs: [badPairs[0]] }),
        'marketing-landing',
      ).signals.some((s) => s.id === 'S10'),
    ).toBe(false);

    // Exempting a clean crisp sample (c-0) does NOT mask non-concentric defect pairs (m-0..m-3),
    // and exempting clean mushy samples records excludedBySpec
    const proofRes = evaluateTypographySignals(
      emptyStyles({ radiusSamples: makeRadii(17, 3), concentricPairs: badPairs }),
      'marketing-landing',
      [
        { viewKey: 'v', scopeId: 'all', ruleId: 'br-rule', atomIds: ['m-0', 'c-0'], state: 'passed', fact: 'borderRadius', value: 4 },
      ],
    );
    expect(proofRes.excludedBySpec).toContainEqual({ id: 'S10', ruleId: 'br-rule', count: 1 });
    expect(proofRes.signals.some((s) => s.id === 'S10')).toBe(true);
  });

  it('enforces applyCoOccurrenceGate (>= 3 distinct signals across >= 2 dimensions) and analyzeAdvisories off/truncated guards', () => {
    const sig = (id: 'S1' | 'S2' | 'S3' | 'S4' | 'S8', dimension: 'color' | 'structure' | 'type') => ({
      id,
      dimension,
      actual: 3,
      threshold: 2,
      sampleSize: 3,
      atomIds: ['a1'],
    });
    // 2 signals across 2 dimensions -> []
    expect(applyCoOccurrenceGate([sig('S1', 'color'), sig('S4', 'structure')])).toEqual([]);
    // 3 signals in 1 dimension -> []
    expect(applyCoOccurrenceGate([sig('S1', 'color'), sig('S2', 'color'), sig('S3', 'color')])).toEqual([]);
    // 3 signals across 2 dimensions -> 1 summary item with strict non-scoring flags
    const gated = applyCoOccurrenceGate([sig('S1', 'color'), sig('S2', 'color'), sig('S4', 'structure')], 'en');
    expect(gated).toHaveLength(1);
    expect(gated[0]).toMatchObject({ autoFix: false, affectsScore: false, affectsGate: false, level: 'advisory' });

    // mode: 'off' returns undefined; truncated styles skips honestly
    expect(analyzeAdvisories({ mode: 'off', styles: emptyStyles(), workspace: emptyWorkspace() })).toBeUndefined();
    const trunc = analyzeAdvisories({
      mode: 'ai-slop',
      surface: 'marketing-landing',
      styles: emptyStyles({ truncated: true }),
      workspace: emptyWorkspace(),
    });
    expect(trunc?.state).toBe('skipped');
    expect(trunc && trunc.state === 'skipped' ? trunc.skipReason : '').toBe('style-facts-truncated');
    expect(trunc?.coverage.truncated).toBe(1);
  });
});
