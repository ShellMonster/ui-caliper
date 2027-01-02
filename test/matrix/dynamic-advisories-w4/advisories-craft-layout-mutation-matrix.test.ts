import { describe, expect, it } from 'vitest';
import { evaluateCraftAdvisories } from '../../../src/core/advisories/craft.js';
import { evaluateLayoutCraftAdvisories } from '../../../src/core/advisories/craft-layout.js';
import type {
  SpecExemptionProof,
  StandardsWorkspaceFacts,
} from '../../../src/core/advisories/types.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { DarkSurfaceGlareResult } from '../../../src/core/types/glare.js';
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

function atom(id: string, r: BoxRect, overrides: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id,
    kind: 'card',
    tag: 'div',
    label: id,
    selector: `#${id}`,
    regionId: 'main',
    directParentId: 'list-parent',
    ancestorAtomIds: [],
    rect: r,
    ...overrides,
  };
}

function sample(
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

function stackWithGaps(gaps: readonly number[], height = 40, left = 20, width = 300): VisualAtom[] {
  const out: VisualAtom[] = [];
  let y = 20;
  for (let i = 0; i <= gaps.length; i++) {
    out.push(atom(`s-${i}`, box(left, y, width, height)));
    if (i < gaps.length) y += height + gaps[i];
  }
  return out;
}

function workspace(overrides: Partial<StandardsWorkspaceFacts> = {}): StandardsWorkspaceFacts {
  return {
    hasDockedPrimarySidebar: true,
    measuredTableRowCount: 5,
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

describe('advisories craft-layout mutation matrix: vertical-rhythm-gap-outlier boundaries & separators', () => {
  it('enforces truncation skip, min 5 items, separator/heading run splitting, and shape tolerance bounds', () => {
    // 1. atomsTruncated -> skipped: candidates-truncated
    const trunc = evaluateLayoutCraftAdvisories({
      retainedAtoms: stackWithGaps([10, 10, 40, 10]),
      atomsTruncated: true,
    });
    expect(trunc.skips.find((s) => s.id === 'vertical-rhythm-gap-outlier')).toEqual({
      id: 'vertical-rhythm-gap-outlier',
      reason: 'candidates-truncated',
    });

    // 2. Fewer than 5 items -> insufficient-isomorphic-items
    const four = evaluateLayoutCraftAdvisories({
      retainedAtoms: stackWithGaps([10, 40, 10]),
    });
    expect(four.skips.find((s) => s.id === 'vertical-rhythm-gap-outlier')!.reason).toBe('insufficient-isomorphic-items');

    // 3. Heading or thin separator (height<=4, width>=24, overlap>=16) between items splits run so <5 survive -> skipped!
    const withGap = stackWithGaps([10, 10, 40, 10]); // y: [20..60], [70..110], [120..160], [200..240], [250..290]
    const sepSplit = evaluateLayoutCraftAdvisories({
      retainedAtoms: withGap,
      separatorRects: [box(20, 178, 300, 2)], // inside gap [160..200]
    });
    expect(sepSplit.items).toEqual([]);
    expect(sepSplit.skips.find((s) => s.id === 'vertical-rhythm-gap-outlier')!.reason).toBe('insufficient-isomorphic-items');

    const headSplit = evaluateLayoutCraftAdvisories({
      retainedAtoms: withGap,
      typographySamples: [sample('sec-h', 'section-heading', 18, box(20, 168, 200, 22))],
    });
    expect(headSplit.items).toEqual([]);

    // Non-overlapping separator (off to the right, overlap < 16) does NOT split the run -> outlier fires!
    const nonOverlapSep = evaluateLayoutCraftAdvisories({
      retainedAtoms: withGap,
      separatorRects: [box(400, 178, 300, 2)],
      lang: 'zh',
    });
    expect(nonOverlapSep.items).toHaveLength(1);
    expect(nonOverlapSep.items[0].id).toBe('vertical-rhythm-gap-outlier');
    expect(nonOverlapSep.items[0].atomIds).toEqual(['s-2', 's-3']);
    expect(nonOverlapSep.items[0].message).toContain('40');

    // Shape bounds: height diff > 4 splits run; left diff > 8 splits run; width diff > 12 splits run
    const heightDrift = withGap.map((a, idx) => (idx === 2 ? { ...a, rect: box(20, 120, 300, 45) } : a));
    expect(evaluateLayoutCraftAdvisories({ retainedAtoms: heightDrift }).items).toEqual([]);

    const leftDrift = withGap.map((a, idx) => (idx === 2 ? { ...a, rect: box(29, 120, 300, 40) } : a));
    expect(evaluateLayoutCraftAdvisories({ retainedAtoms: leftDrift }).items).toEqual([]);

    const widthDrift = withGap.map((a, idx) => (idx === 2 ? { ...a, rect: box(20, 120, 313, 40) } : a));
    expect(evaluateLayoutCraftAdvisories({ retainedAtoms: widthDrift }).items).toEqual([]);
  });

  it('enforces refMed [2, 24], MAD stability, jump/ratio/96u ceiling, and dual-endpoint siblingSpacing proof', () => {
    // refMed = 1.5 (< 2) -> clean
    expect(evaluateLayoutCraftAdvisories({ retainedAtoms: stackWithGaps([1.5, 1.5, 30, 1.5]) }).items).toEqual([]);
    // refMed = 25 (> 24) -> clean
    expect(evaluateLayoutCraftAdvisories({ retainedAtoms: stackWithGaps([25, 25, 80, 25]) }).items).toEqual([]);
    // Unstable MAD: refGaps [4, 12, 20] -> med=12, MAD=8 > max(2, 2.4) -> clean
    expect(evaluateLayoutCraftAdvisories({ retainedAtoms: stackWithGaps([4, 12, 50, 20]) }).items).toEqual([]);
    // outlierGap = 97 (> 96) -> clean; outlierGap = 96 -> fires!
    expect(evaluateLayoutCraftAdvisories({ retainedAtoms: stackWithGaps([20, 20, 97, 20]) }).items).toEqual([]);
    expect(evaluateLayoutCraftAdvisories({ retainedAtoms: stackWithGaps([20, 20, 96, 20]) }).items).toHaveLength(1);
    // Ratio knife-edge: refMed = 10 -> need jump>=15 AND ratio>=2.2 (25/10=2.5 fires, 21.9/10=2.19 clean)
    expect(evaluateLayoutCraftAdvisories({ retainedAtoms: stackWithGaps([10, 10, 21.9, 10]) }).items).toEqual([]);
    expect(evaluateLayoutCraftAdvisories({ retainedAtoms: stackWithGaps([10, 10, 25, 10]) }).items).toHaveLength(1);

    // siblingSpacing proof exempts ONLY when BOTH adjacent atoms are in proof.atomIds
    const oneSideProof: SpecExemptionProof = {
      viewKey: 'v',
      scopeId: 's',
      ruleId: 'sp-1',
      atomIds: ['s-2'],
      state: 'passed',
      fact: 'siblingSpacing',
      value: 40,
    };
    expect(
      evaluateLayoutCraftAdvisories({
        retainedAtoms: stackWithGaps([10, 10, 40, 10]),
        passedProofs: [oneSideProof],
      }).items,
    ).toHaveLength(1);

    const bothSidesProof: SpecExemptionProof = { ...oneSideProof, atomIds: ['s-2', 's-3'] };
    expect(
      evaluateLayoutCraftAdvisories({
        retainedAtoms: stackWithGaps([10, 10, 40, 10]),
        passedProofs: [bothSidesProof],
      }).items,
    ).toEqual([]);
  });
});

describe('advisories craft-layout & craft.ts: mobile row bloat, dark glare, and 3 workspace craft rules', () => {
  it('enforces mobile-list-row-boxed-control-bloat context, pitch>60 & ratio>=3.8 knife-edges, label fallback, and switch/subtitle exclusions', () => {
    const buildMobileRows = (pitch: number, fontSize: number, controlTag?: VisualAtom['controlTag'], useAtomLabels = false) => {
      const atoms: VisualAtom[] = [];
      const samples: TypographySample[] = [];
      for (let i = 0; i < 3; i++) {
        const y = 40 + i * pitch;
        atoms.push(
          atom(`c-${i}`, box(240, y, 110, 44), {
            kind: 'control',
            subKind: 'button',
            controlTag,
            hasDistinctSurface: true,
            directParentId: 'set-list',
            fontSizePx: fontSize,
          }),
        );
        if (useAtomLabels) {
          atoms.push(
            atom(`l-${i}`, box(16, y + 10, 160, 20), {
              kind: 'control',
              subKind: 'label',
              directParentId: 'set-list',
              fontSizePx: fontSize,
            }),
          );
        } else {
          samples.push(sample(`l-${i}`, 'list-primary', fontSize, box(16, y + 10, 160, 20), { groupContainerId: 'set-list' }));
        }
      }
      return { atoms, samples };
    };

    // Desktop web (481px) -> non-mobile-context skip
    const desk = evaluateLayoutCraftAdvisories({
      platform: 'web',
      viewportWidth: 481,
      retainedAtoms: buildMobileRows(68, 14).atoms,
      typographySamples: buildMobileRows(68, 14).samples,
    });
    expect(desk.skips.find((s) => s.id === 'mobile-list-row-boxed-control-bloat')!.reason).toBe('non-mobile-context');

    // Exact pitch=60 -> clean (must be > 60); pitch=61 with fontSize=16 -> ratio=3.81 >= 3.8 -> fires!
    const at60 = buildMobileRows(60, 14);
    expect(
      evaluateLayoutCraftAdvisories({
        platform: 'web',
        viewportWidth: 480,
        retainedAtoms: at60.atoms,
        typographySamples: at60.samples,
      }).items,
    ).toEqual([]);

    const at61 = buildMobileRows(61, 16, undefined, true); // also tests label-atom fallback when typographySamples=[]
    const res61 = evaluateLayoutCraftAdvisories({
      platform: 'android',
      viewportWidth: 412,
      retainedAtoms: at61.atoms,
      typographySamples: [],
      lang: 'zh',
    });
    expect(res61.items).toHaveLength(1);
    expect(res61.items[0].id).toBe('mobile-list-row-boxed-control-bloat');
    expect(res61.boxedRowControlIds.has('c-0')).toBe(true);
    expect(res61.boxedRowControlIds.has('c-1')).toBe(true);
    expect(res61.boxedRowControlIds.has('c-2')).toBe(true);

    // Ratio below 3.8 (pitch=64, fontSize=17 -> 64/17 = 3.76 < 3.8) -> clean
    const lowRatio = buildMobileRows(64, 17);
    expect(
      evaluateLayoutCraftAdvisories({
        platform: 'ios',
        viewportWidth: 390,
        retainedAtoms: lowRatio.atoms,
        typographySamples: lowRatio.samples,
      }).items,
    ).toEqual([]);

    // Native switch / checkbox / radio excluded from boxed settings bloat
    const switches = buildMobileRows(76, 14, 'switch');
    expect(
      evaluateLayoutCraftAdvisories({
        platform: 'ios',
        viewportWidth: 390,
        retainedAtoms: switches.atoms,
        typographySamples: switches.samples,
      }).items,
    ).toEqual([]);

    // Subtitle row (2 labels in same vertical band) excluded -> only 2 single-line rows remain (< 3) -> skipped!
    const withSubtitle = buildMobileRows(76, 14);
    withSubtitle.samples.push(
      sample('sub-0', 'caption-meta', 12, box(16, 62, 160, 14), { groupContainerId: 'set-list' }),
    );
    const subRes = evaluateLayoutCraftAdvisories({
      platform: 'ios',
      viewportWidth: 390,
      retainedAtoms: withSubtitle.atoms,
      typographySamples: withSubtitle.samples,
    });
    expect(subRes.items).toEqual([]);
    expect(subRes.skips.find((s) => s.id === 'mobile-list-row-boxed-control-bloat')!.reason).toBe('no-single-line-settings-list');
  });

  it('evaluates dark-icon-glare-patch skips/proofs and all 3 evaluateCraftAdvisories rules with knife-edges', () => {
    // Missing glare -> missing-screenshot
    expect(evaluateLayoutCraftAdvisories({}).skips.find((s) => s.id === 'dark-icon-glare-patch')!.reason).toBe('missing-screenshot');

    // Skipped glare forwards reason
    const skippedGlare: DarkSurfaceGlareResult = {
      state: 'skipped',
      skipReason: 'not-dark-canvas',
      canvasDominantLuminance: 0.92,
      canvasDarkRatio: 0.05,
      roisEvaluated: 0,
      roisTruncated: 0,
      totalPixelsProcessed: 0,
      patches: [],
    };
    expect(
      evaluateLayoutCraftAdvisories({ darkSurfaceGlare: skippedGlare }).skips.find((s) => s.id === 'dark-icon-glare-patch')!.reason,
    ).toBe('not-dark-canvas');

    // Measured glare with 2 patches, 1 exempted by darkSurfaceSlot proof -> 1 remains
    const measuredGlare: DarkSurfaceGlareResult = {
      state: 'measured',
      canvasDominantLuminance: 0.05,
      canvasDarkRatio: 0.95,
      roisEvaluated: 2,
      roisTruncated: 0,
      totalPixelsProcessed: 1152,
      patches: [
        { atomId: 'ico-1', selector: '#ico-1', rect: box(10, 10, 24, 24), roiPhysicalPixels: 576, erodedCoreAreaLogicalSq: 120, brightPixelRatio: 0.6 },
        { atomId: 'ico-2', selector: '#ico-2', rect: box(50, 10, 24, 24), roiPhysicalPixels: 576, erodedCoreAreaLogicalSq: 180, brightPixelRatio: 0.7 },
      ],
    };
    const darkProof: SpecExemptionProof = {
      viewKey: 'v',
      scopeId: 's',
      ruleId: 'dark-slot-1',
      atomIds: ['ico-1'],
      state: 'passed',
      fact: 'darkSurfaceSlot',
      value: 0.2,
    };
    const glareRes = evaluateLayoutCraftAdvisories({
      darkSurfaceGlare: measuredGlare,
      passedProofs: [darkProof],
      lang: 'zh',
    });
    expect(glareRes.items).toHaveLength(1);
    expect(glareRes.items[0].id).toBe('dark-icon-glare-patch');
    expect(glareRes.items[0].atomIds).toEqual(['ico-2']);
    expect(glareRes.items[0].message).toContain('180');

    // Workspace craft rules (craft.ts):
    // Negative boundary checks: 3 unlabeled (<4), 3+1 KPI (not 4+1), 4+4+1 KPI (totalItems=9!=5), nav viewport=1023 (<1024), rangeOverflow=0.5 (not >0.5)
    const negWs = evaluateCraftAdvisories(
      workspace({
        peerFilterGroups: [{ containerId: 'f1', unlabeledCount: 3, bareLabelCount: 1, atomIds: ['a'], bareLabelAtomIds: ['b'] }],
        kpiGrids: [
          { containerId: 'k1', columns: 3, totalItems: 4, lastRowItems: 1, uniformWidth: true, isStaticGrid: true, atomIds: ['k1'] },
          { containerId: 'k2', columns: 4, totalItems: 9, lastRowItems: 1, uniformWidth: true, isStaticGrid: true, atomIds: ['k2'] },
          { containerId: 'k3', columns: 4, totalItems: 5, lastRowItems: 1, uniformWidth: false, isStaticGrid: true, atomIds: ['k3'] },
        ],
        desktopPrimaryNavEllipsis: [
          { navId: 'n1', isDockedPrimarySidebar: true, viewportWidth: 1023, itemAtomId: 'i1', label: 'Dash', scrollWidth: 200, clientWidth: 140, rangeOverflowPx: 12 },
          { navId: 'n2', isDockedPrimarySidebar: false, viewportWidth: 1280, itemAtomId: 'i2', label: 'Settings', scrollWidth: 150, clientWidth: 140, rangeOverflowPx: 0.5 },
        ],
      }),
    );
    expect(negWs.evaluatedCount).toBe(3);
    expect(negWs.items).toEqual([]);

    // Positive hits for all 3 workspace craft rules (zh & en)
    const posWs = evaluateCraftAdvisories(
      workspace({
        peerFilterGroups: [{ containerId: 'filters', unlabeledCount: 4, bareLabelCount: 1, atomIds: ['f1', 'f2', 'f3', 'f4'], bareLabelAtomIds: ['lbl-1'] }],
        kpiGrids: [{ containerId: 'kpis', columns: 4, totalItems: 5, lastRowItems: 1, uniformWidth: true, isStaticGrid: true, atomIds: ['c1', 'c2', 'c3', 'c4', 'c5'] }],
        desktopPrimaryNavEllipsis: [{ navId: 'side', isDockedPrimarySidebar: true, viewportWidth: 1024, itemAtomId: 'nav-1', label: 'Analytics Overview', scrollWidth: 180, clientWidth: 140, rangeOverflowPx: 8.5 }],
      }),
      'zh',
    );
    expect(posWs.items.map((i) => i.id)).toEqual([
      'peer-filter-label-inconsistency',
      'kpi-orphan-last-row',
      'desktop-primary-nav-ellipsis',
    ]);
    expect(posWs.items.every((i) => i.affectsScore === false && i.affectsGate === false && i.autoFix === false)).toBe(true);
  });
});
