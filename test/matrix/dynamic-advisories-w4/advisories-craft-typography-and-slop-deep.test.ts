import { describe, expect, it } from 'vitest';
import { evaluateColorSignals } from '../../../src/core/advisories/color.js';
import { evaluateTypographyCraftAdvisories } from '../../../src/core/advisories/craft-typography.js';
import { analyzeAdvisories } from '../../../src/core/advisories/run.js';
import { evaluateStructureSignals } from '../../../src/core/advisories/structure.js';
import { evaluateTypographySignals } from '../../../src/core/advisories/typography.js';
import type {
  SpecExemptionProof,
  StandardsStyleFacts,
  StandardsWorkspaceFacts,
} from '../../../src/core/advisories/types.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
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

function sample(
  id: string,
  role: TypographySample['role'],
  fontSize: number,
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
    rect: box(20, 20, 120, 32),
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

function baseWorkspace(overrides: Partial<StandardsWorkspaceFacts> = {}): StandardsWorkspaceFacts {
  return {
    hasDockedPrimarySidebar: true,
    measuredTableRowCount: 6,
    formControlRatio: 0.4,
    heroEvidenceScore: 0,
    totalInteractiveCount: 12,
    peerFilterGroups: [],
    kpiGrids: [],
    desktopPrimaryNavEllipsis: [],
    actionBars: [],
    formLabelGroups: [],
    truncated: false,
    nodesVisited: 60,
    ...overrides,
  };
}

describe('advisories craft-typography mutation matrix: sprawl, heading/body ratio, and control-font proportion', () => {
  it('type-scale-sprawl: enforces min 12 samples, workspace (8) vs marketing (10) vs extreme (12) steps, clash pairs, and fontSize proof exemption', () => {
    // Empty samples -> all 3 skipped
    const empty = evaluateTypographyCraftAdvisories({ samples: [] });
    expect(empty.evaluatedCount).toBe(0);
    expect(empty.skips).toHaveLength(3);

    // 11 usable samples (< 12) -> skipped
    const eleven = Array.from({ length: 11 }, (_, i) => sample(`s${i}`, 'body-prose', 12 + i));
    expect(
      evaluateTypographyCraftAdvisories({ samples: eleven }).skips.find((s) => s.id === 'type-scale-sprawl')!.reason,
    ).toBe('insufficient-typography-samples');

    // 8 distinct steps with 2 clash pairs (12->13, 13->14) across 12 samples:
    // - app-workspace (kMax=8) -> FIRES!
    // - marketing-landing (kMax=10) -> CLEAN!
    const eightStepSizes = [12, 13, 14, 16, 18, 22, 26, 32, 14, 14, 16, 16];
    const eightSamples = eightStepSizes.map((sz, i) => sample(`t-${i}`, 'body-prose', sz));

    const wsHit = evaluateTypographyCraftAdvisories({ samples: eightSamples, surface: 'app-workspace', lang: 'zh' });
    expect(wsHit.items.map((i) => i.id)).toContain('type-scale-sprawl');

    const mktClean = evaluateTypographyCraftAdvisories({ samples: eightSamples, surface: 'marketing-landing', lang: 'en' });
    expect(mktClean.items.map((i) => i.id)).not.toContain('type-scale-sprawl');

    // 12 well-spaced steps with ZERO clash pairs (all gaps >= 2px) -> hits EXTREME_SPRAWL_STEPS (12) even on marketing-landing!
    const extreme12 = [10, 12, 15, 18, 21, 24, 28, 32, 36, 40, 46, 54].map((sz, i) => sample(`e-${i}`, 'body-prose', sz));
    const extremeRes = evaluateTypographyCraftAdvisories({ samples: extreme12, surface: 'marketing-landing' });
    expect(extremeRes.items.map((i) => i.id)).toContain('type-scale-sprawl');
    // M-034: when clashSamples is empty, atomIds falls back to unexempted (must have 12 ids, NOT [])
    expect(extremeRes.items[0].atomIds).toHaveLength(12);

    // M-020: fontSize === 0 is filtered out of usable samples (so 11 valid + 1 zero-font sample -> < 12 -> skipped!)
    const withZeroFont = [...eleven, sample('zero-fs', 'body-prose', 0)];
    expect(
      evaluateTypographyCraftAdvisories({ samples: withZeroFont }).skips.find((s) => s.id === 'type-scale-sprawl')!.reason,
    ).toBe('insufficient-typography-samples');

    // M-023: fontSize proof diff = 0.52 (> 0.5, < 0.55) MUST NOT exempt the sample!
    const proof052: SpecExemptionProof = {
      viewKey: 'v',
      scopeId: 's',
      ruleId: 'fs-052',
      atomIds: ['t-0'],
      state: 'passed',
      fact: 'fontSize',
      value: 12.52, // |12 - 12.52| = 0.52 > 0.5 -> NOT exempted -> all 12 samples remain -> sprawl still fires!
    };
    expect(
      evaluateTypographyCraftAdvisories({
        samples: eightSamples,
        surface: 'app-workspace',
        passedProofs: [proof052],
      }).items.map((i) => i.id),
    ).toContain('type-scale-sprawl');

    // L2 fontSize proof within 0.5u exempts samples and drops unexempted count below 12 -> skipped!
    const fontProof: SpecExemptionProof = {
      viewKey: 'v',
      scopeId: 's',
      ruleId: 'fs-1',
      atomIds: ['t-0', 't-1'],
      state: 'passed',
      fact: 'fontSize',
      value: 12.4, // within 0.5 of t-0 (12) and within 0.6 of t-1 (13) -> exempts t-0 only -> 11 left (<12)!
    };
    const afterProof = evaluateTypographyCraftAdvisories({
      samples: eightSamples,
      surface: 'app-workspace',
      passedProofs: [fontProof],
    });
    expect(afterProof.skips.find((s) => s.id === 'type-scale-sprawl')!.reason).toBe('insufficient-typography-samples');
  });

  it('workspace-heading-body-scale-imbalance: enforces [1.12, 2.8] knife-edges, marketing skip, and section-heading/list-primary fallback', () => {
    const mkPair = (hSize: number, bSize: number) => [
      sample('h', 'section-heading', hSize),
      sample('b', 'list-primary', bSize),
    ];

    // Skipped on marketing-landing
    expect(
      evaluateTypographyCraftAdvisories({ samples: mkPair(14, 14), surface: 'marketing-landing' }).skips.find(
        (s) => s.id === 'workspace-heading-body-scale-imbalance',
      )!.reason,
    ).toBe('surface-not-applicable');

    // Lower knife-edge: 15.6 / 14 = 1.114 < 1.12 -> fires; 15.7 / 14 = 1.121 >= 1.12 -> clean
    expect(evaluateTypographyCraftAdvisories({ samples: mkPair(15.6, 14), surface: 'app-workspace' }).items.map((i) => i.id)).toContain(
      'workspace-heading-body-scale-imbalance',
    );
    expect(evaluateTypographyCraftAdvisories({ samples: mkPair(15.7, 14), surface: 'app-workspace' }).items).toEqual([]);

    // Upper knife-edge: 39.2 / 14 = 2.80 -> clean; 39.4 / 14 = 2.814 > 2.80 -> fires
    expect(evaluateTypographyCraftAdvisories({ samples: mkPair(39.2, 14), surface: 'app-workspace' }).items).toEqual([]);
    expect(evaluateTypographyCraftAdvisories({ samples: mkPair(39.4, 14), surface: 'app-workspace', lang: 'zh' }).items.map((i) => i.id)).toContain(
      'workspace-heading-body-scale-imbalance',
    );

    // M-037: equal-size page-title tie preserves the FIRST heading in reduce (`b.fontSize > a.fontSize`)
    const tiedTitles = evaluateTypographyCraftAdvisories({
      samples: [
        sample('h-first', 'page-title', 42),
        sample('h-second', 'page-title', 42),
        sample('b-main', 'body-prose', 14),
      ],
      surface: 'app-workspace',
    });
    expect(tiedTitles.items).toHaveLength(1);
    expect(tiedTitles.items[0].atomIds).toEqual(['b-main', 'h-first']);
  });

  it('control-font-proportion-imbalance: enforces inline/extreme bloat, multi-line & full-width CTA exemptions, and icon ratio (0.65, 2.4)', () => {
    // Bloated inline button on web (height=48 > 44 compact max, font=14 -> 3.43x >= 3.0) -> fires!
    const bloatedBtn = sample('b-bloat', 'button-solid', 14, { rect: box(20, 20, 120, 48), hasDistinctSurface: true });
    const resBloat = evaluateTypographyCraftAdvisories({
      samples: [bloatedBtn],
      platform: 'web',
      viewportWidth: 1280,
      lang: 'en',
    });
    expect(resBloat.items.map((i) => i.id)).toEqual(['control-font-proportion-imbalance']);
    expect(resBloat.items[0].atomIds).toEqual(['b-bloat']);
    // M-052: bloat-only message MUST NOT mention leading icon
    expect(resBloat.items[0].message).toContain('bloated');
    expect(resBloat.items[0].message).not.toContain('leading icon');

    // M-044: leadingIconHeight === 0 is ignored (does NOT trigger icon ratio <= 0.65!)
    expect(
      evaluateTypographyCraftAdvisories({
        samples: [sample('ico-zero', 'button-ghost', 20, { leadingIconHeight: 0 })],
      }).items,
    ).toEqual([]);

    // Excluded by excludeControlHeightAtomIds -> clean
    expect(
      evaluateTypographyCraftAdvisories({
        samples: [bloatedBtn],
        platform: 'web',
        excludeControlHeightAtomIds: new Set(['b-bloat']),
      }).items,
    ).toEqual([]);

    // Multi-line textarea / wrapped control exempt via retainedAtoms
    const multilineAtom: VisualAtom = {
      id: 'b-bloat',
      kind: 'control',
      subKind: 'field',
      tag: 'textarea',
      label: 'Notes',
      selector: '#notes',
      regionId: 'main',
      ancestorAtomIds: [],
      rect: box(20, 20, 240, 80),
      lineCount: 3,
    };
    expect(
      evaluateTypographyCraftAdvisories({
        samples: [sample('b-bloat', 'field-value', 14, { rect: box(20, 20, 240, 80), hasDistinctSurface: true })],
        retainedAtoms: [multilineAtom],
        platform: 'web',
      }).items,
    ).toEqual([]);

    // Leading icon ratio boundaries: <= 0.65 fires, 0.66 clean, 2.39 clean, >= 2.4 fires
    expect(
      evaluateTypographyCraftAdvisories({
        samples: [sample('ico-sm', 'button-ghost', 20, { leadingIconHeight: 13 })], // 13/20 = 0.65 <= 0.65 -> fires
      }).items.map((i) => i.id),
    ).toEqual(['control-font-proportion-imbalance']);
    expect(
      evaluateTypographyCraftAdvisories({
        samples: [sample('ico-ok1', 'button-ghost', 20, { leadingIconHeight: 13.2 })], // 0.66 -> clean
      }).items,
    ).toEqual([]);
    expect(
      evaluateTypographyCraftAdvisories({
        samples: [sample('ico-ok2', 'button-ghost', 20, { leadingIconHeight: 47.8 })], // 2.39 -> clean
      }).items,
    ).toEqual([]);
    const icoLg = evaluateTypographyCraftAdvisories({
      samples: [sample('ico-lg', 'button-ghost', 20, { leadingIconHeight: 48 })], // 2.40 >= 2.4 -> fires
      lang: 'zh',
    });
    expect(icoLg.items.map((i) => i.id)).toEqual(['control-font-proportion-imbalance']);
    // M-049..M-051: icon-only message MUST NOT mention bloated height
    expect(icoLg.items[0].message).toContain('前导图标');
    expect(icoLg.items[0].message).not.toContain('虚胖');
  });
});

describe('advisories color/structure/typography/run deep branches & mode="all" composition', () => {
  it('covers S1 colorSamples fallback, S2/S3 atom-scoped glow exemption, S4-S7 structure rules, and S8-S10 typography rules', () => {
    // S1 colorSamples fallback with <3 chromatic samples -> skipped; with >=3 indigo samples + 2 gradients -> fires S1
    const s1Skip = evaluateColorSignals(
      baseStyles({
        gradientCount: 2,
        colorSamples: [
          { atomId: 'c1', hex: '#4f46e5', weight: 1 },
          { atomId: 'c2', hex: '#888888', weight: 1 }, // achromatic
        ],
      }),
    );
    expect(s1Skip.skips.find((s) => s.id === 'S1')!.reason).toBe('insufficient-chromatic-samples');

    // S2 + S3 with 1 of 2 resting glows exempted by atom-scoped brandColor proof -> remainingGlowCount=1 (<2) -> S3 suppressed!
    const colorMixed = evaluateColorSignals(
      baseStyles({
        gradientCount: 2,
        colorSamples: [
          { atomId: 'c1', hex: '#4f46e5', weight: 3 },
          { atomId: 'c2', hex: '#6366f1', weight: 3 },
          { atomId: 'c3', hex: '#7c3aed', weight: 3 },
        ],
        gradientTextCount: 1,
        gradientTextAtomIds: ['gt1'],
        stackedGradientButtonCount: 1,
        stackedGradientButtonAtomIds: ['gb1'],
        restingGlowCount: 2,
        restingGlowAtomIds: ['glow-brand', 'glow-free'],
        restingGlowColors: ['#4f46e5', '#4f46e5'],
      }),
      undefined,
      [{ viewKey: 'v', scopeId: 's', ruleId: 'brand-glow', atomIds: ['glow-brand'], state: 'passed', fact: 'brandColor', value: '#4f46e5' }],
    );
    expect(colorMixed.signals.map((s) => s.id)).toEqual(['S1', 'S2']);
    expect(colorMixed.excludedBySpec).toEqual([{ id: 'S3', ruleId: 'brand-glow', count: 1 }]);

    // S4..S7 structure signals on marketing-landing vs S7 skip on app-workspace
    const structStyles = baseStyles({
      nestedCardChains: [
        { depth: 3, atomIds: ['n1'], isWorkspaceCanvasShell: false },
        { depth: 4, atomIds: ['n2'], isWorkspaceCanvasShell: false },
        { depth: 5, atomIds: ['shell'], isWorkspaceCanvasShell: true },
      ],
      iconCardGroups: [
        { groupId: 'cat', cardCount: 6, isMediaOrCatalog: true, atomIds: ['cat1'] },
        { groupId: 'feat1', cardCount: 3, isMediaOrCatalog: false, atomIds: ['f1', 'f2', 'f3'] },
        { groupId: 'feat2', cardCount: 4, isMediaOrCatalog: false, atomIds: ['g1', 'g2', 'g3', 'g4'] },
      ],
      eyebrowPillCount: 1,
      eyebrowPillAtomIds: ['eb1'],
      infinitePingDotCount: 1,
      infinitePingDotAtomIds: ['pd1'],
      heroSlots: {
        detected: true,
        centeredEyebrow: true,
        centeredHeadline: true,
        centeredSubtitle: true,
        centeredCtaGroup: true,
        centeredPreviewMedia: false,
        atomIds: ['h1'],
      },
    });
    const structMkt = evaluateStructureSignals(structStyles, 'marketing-landing');
    expect(structMkt.signals.map((s) => s.id)).toEqual(['S4', 'S5', 'S6', 'S7']);
    expect(structMkt.signals.find((s) => s.id === 'S5')!.actual).toBe(4); // picked max non-catalog group!

    const structWs = evaluateStructureSignals(structStyles, 'app-workspace');
    expect(structWs.signals.map((s) => s.id)).toEqual(['S4', 'S5', 'S6']);
    expect(structWs.skips).toEqual([{ id: 'S7', reason: 'surface-not-applicable' }]);

    // S8, S9, S10: non-concentric pair atoms CANNOT be masked by borderRadius proof; all-clean samples exempted -> skip!
    const allExemptS10 = evaluateTypographySignals(
      baseStyles({
        structuralEmojiCount: 3,
        structuralEmojiAtomIds: ['e1', 'e2', 'e3'],
        h1FontSizePx: 28,
        bodyFontSizePx: 16, // 1.75 < 2.1 -> fires S9 on marketing
        radiusSamples: [{ atomId: 'clean-1', radiusPx: 12 }],
      }),
      'marketing-landing',
      [{ viewKey: 'v', scopeId: 's', ruleId: 'rad', atomIds: ['clean-1'], state: 'passed', fact: 'borderRadius', value: 12 }],
    );
    expect(allExemptS10.signals.map((s) => s.id)).toEqual(['S8', 'S9']);
    expect(allExemptS10.skips).toEqual([{ id: 'S10', reason: 'all-samples-exempted-by-spec' }]);
  });

  it('analyzeAdvisories handles mode="off", aliases "ai-slop,craft"/"craft,ai-slop", truncated skips, and joint "all" mode', () => {
    expect(analyzeAdvisories({ mode: 'off' })).toBeUndefined();

    // Missing workspace/styles in mode="all" -> skipped with combined skipReason
    const allSkip = analyzeAdvisories({ mode: 'ai-slop,craft' });
    expect(allSkip).toBeDefined();
    expect(allSkip!.mode).toBe('all');
    expect(allSkip!.state).toBe('skipped');

    // Truncated styles skips ai-slop with truncated=1, while craft succeeds -> mode="all" is measured!
    const partial = analyzeAdvisories({
      mode: 'craft,ai-slop',
      surface: 'app-workspace',
      workspace: baseWorkspace({
        kpiGrids: [{ containerId: 'k', columns: 4, totalItems: 5, lastRowItems: 1, uniformWidth: true, isStaticGrid: true, atomIds: ['a1'] }],
      }),
      styles: baseStyles({ truncated: true }),
      lang: 'en',
    });
    expect(partial).toBeDefined();
    expect(partial!.mode).toBe('all');
    expect(partial!.state).toBe('measured');
    expect(partial!.coverage.truncated).toBe(1);
    if (partial!.state !== 'measured') throw new Error('Expected measured all result');
    expect(partial!.items).toHaveLength(1);
  });
});
