import { describe, expect, it } from 'vitest';
import {
  collectNativeTransientChromeOcclusions,
  type NativeForegroundOverlayCandidate,
} from '../../../src/adapters/native-chrome-occlusion.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import {
  computeAtomsUnionRect,
  computeSharedFrameOpticalOcclusionPlan,
  computeSharedFrameOpticalOcclusions,
  isModalBackdropLayerKind,
  isNativeBackdropCoverageRect,
  MAX_SIBLING_BACKDROP_PROPAGATION_BUDGET,
  type NativeLayerOcclusionNode,
} from '../../../src/adapters/native-layer-occlusions.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import { box } from './_helpers.js';

function makeAtom(id: string, x: number, y: number, w: number, h: number, extra: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'Button',
    label: id,
    selector: `#${id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    rect: box(x, y, w, h),
    ...extra,
  };
}

describe('native-chrome-occlusion.ts exact geometry, modal suppression, and cap invariants', () => {
  const viewport = { width: 390, height: 844 };

  it('detects compact same-frame banner overlapping bottom-bar, top-bar, and FAB chrome targets', () => {
    const baseAtoms = [
      makeAtom('top-back', 12, 44, 48, 40, { inPageHeader: true }),
      makeAtom('top-nav-btn', 320, 48, 48, 40, { inNavContainer: true }),
      makeAtom('bot-tab', 20, 770, 80, 52, { inNavContainer: true }),
      makeAtom('fab-add', 310, 680, 56, 56, { isFloatingTool: true }),
      makeAtom('disabled-bot', 120, 770, 80, 52, { inNavContainer: true, isDisabled: true }),
      makeAtom('tiny-ctrl', 210, 770, 10, 10, { inNavContainer: true }), // <12 ignored
      makeAtom('plain-body', 20, 400, 120, 40), // non-chrome ignored
    ];

    const hits = collectNativeTransientChromeOcclusions({
      baseAtoms,
      viewport,
      overlays: [
        { kind: 'popover', label: 'Top Toast', selector: '#top-toast', rect: box(10, 46, 370, 44), sameFrameVerified: true },
        { kind: 'popover', label: 'Bottom Snack', selector: '#bot-snack', rect: box(16, 760, 358, 56), sameFrameVerified: true },
        { kind: 'popover', label: 'FAB Banner', selector: '#fab-toast', rect: box(240, 688, 130, 40), sameFrameVerified: true },
        // Unverified cross-frame overlay MUST be ignored
        { kind: 'popover', label: 'CrossFrame', selector: '#cross', rect: box(0, 760, 390, 56), sameFrameVerified: false },
      ],
    });

    expect(hits.map((h) => [h.chromeAtomId, h.chromeKind])).toEqual([
      ['top-back', 'top-bar'],
      ['top-nav-btn', 'top-bar'],
      ['bot-tab', 'bottom-bar'],
      ['fab-add', 'fab'],
    ]);
    for (const hit of hits) {
      expect(hit.visuallyOccluded).toBe(true);
      expect(hit.hitIntercepted).toBe(true);
      expect(hit.sameFrameVerified).toBe(true);
    }
  });

  it('suppresses transient chrome occlusions when a modal dialog/drawer/full-screen overlay is active or banner fails size/overlap thresholds', () => {
    const botTab = makeAtom('bot-tab', 20, 770, 100, 52, { inNavContainer: true });

    // Empty inputs
    expect(collectNativeTransientChromeOcclusions({ baseAtoms: [], overlays: [], viewport })).toEqual([]);
    expect(collectNativeTransientChromeOcclusions({ baseAtoms: [botTab], overlays: [], viewport: { width: 0, height: 844 } })).toEqual([]);

    // Active dialog suppresses all banners
    expect(
      collectNativeTransientChromeOcclusions({
        baseAtoms: [botTab],
        viewport,
        overlays: [
          { kind: 'dialog', label: 'Confirm', selector: '#dlg', rect: box(40, 260, 310, 200), sameFrameVerified: true },
          { kind: 'popover', label: 'Snack', selector: '#snk', rect: box(16, 760, 358, 56), sameFrameVerified: true },
        ],
      }),
    ).toEqual([]);

    // Active full-screen sheet (>=90% width & >=85% height) suppresses banners
    expect(
      collectNativeTransientChromeOcclusions({
        baseAtoms: [botTab],
        viewport,
        overlays: [
          { kind: 'sheet', label: 'FullSheet', selector: '#fs', rect: box(0, 40, 380, 760), sameFrameVerified: true },
          { kind: 'popover', label: 'Snack', selector: '#snk', rect: box(16, 760, 358, 56), sameFrameVerified: true },
        ],
      }),
    ).toEqual([]);

    // Excluded overlay kinds (dropdown/menu) and size bounds (width<24, height<16, height>120, area>25%)
    expect(
      collectNativeTransientChromeOcclusions({
        baseAtoms: [botTab],
        viewport,
        overlays: [
          { kind: 'menu', label: 'Menu', selector: '#m', rect: box(16, 760, 120, 56), sameFrameVerified: true },
          { kind: 'dropdown', label: 'DD', selector: '#dd', rect: box(16, 760, 120, 56), sameFrameVerified: true },
          { kind: 'popover', label: 'TooNarrow', selector: '#n', rect: box(20, 770, 20, 40), sameFrameVerified: true },
          { kind: 'popover', label: 'TooShort', selector: '#s', rect: box(20, 770, 200, 14), sameFrameVerified: true },
          { kind: 'popover', label: 'TooTall', selector: '#t', rect: box(20, 700, 200, 130), sameFrameVerified: true },
        ],
      }),
    ).toEqual([]);

    // Overlap knife-edge: <6px intersection or (<0.15 ratio AND <10px depth) skipped; >=10px depth on large target accepted
    const wideChrome = makeAtom('wide-bot', 0, 770, 390, 52, { inNavContainer: true });
    // Overlap 5x40 -> width<6 skipped
    expect(
      collectNativeTransientChromeOcclusions({
        baseAtoms: [wideChrome],
        viewport,
        overlays: [{ kind: 'popover', label: 'ThinEdge', selector: '#e', rect: box(385, 770, 30, 40), sameFrameVerified: true }],
      }),
    ).toEqual([]);
    // Overlap 8x8 -> area=64 / 20280 = 0.003 < 0.15 AND depth=8 < 10 -> skipped
    expect(
      collectNativeTransientChromeOcclusions({
        baseAtoms: [wideChrome],
        viewport,
        overlays: [{ kind: 'popover', label: 'TinyCorner', selector: '#tc', rect: box(0, 738, 40, 40), sameFrameVerified: true }],
      }),
    ).toEqual([]);
    // Overlap 12x12 -> depth=12 >= 10 -> detected even though ratio < 0.15
    const deepCorner = collectNativeTransientChromeOcclusions({
      baseAtoms: [wideChrome],
      viewport,
      overlays: [{ kind: 'popover', label: 'DeepCorner', selector: '#dc', rect: box(0, 742, 40, 40), sameFrameVerified: true }],
    });
    expect(deepCorner).toHaveLength(1);
    expect(deepCorner[0].overlapDepthPx).toBe(12);
  });

  it('caps emitted transient chrome occlusions at 16 entries', () => {
    const baseAtoms = Array.from({ length: 24 }, (_, i) =>
      makeAtom(`tab-${i}`, i * 16, 770, 16, 48, { inNavContainer: true }),
    );
    const hits = collectNativeTransientChromeOcclusions({
      baseAtoms,
      viewport,
      overlays: [{ kind: 'popover', label: 'FullSnack', selector: '#fs', rect: box(0, 770, 390, 48), sameFrameVerified: true }],
    });
    expect(hits).toHaveLength(16);
  });
});

describe('native-layer-occlusions.ts stacking propagation, band merge, backdrop coverage, and budget overflow', () => {
  const vp = { width: 400, height: 800 };

  it('classifies modal backdrop layer kinds, backdrop coverage thresholds, and atom union rects', () => {
    expect(isModalBackdropLayerKind('dialog')).toBe(true);
    expect(isModalBackdropLayerKind('sheet')).toBe(true);
    expect(isModalBackdropLayerKind('drawer')).toBe(true);
    expect(isModalBackdropLayerKind('popover')).toBe(false);
    expect(isModalBackdropLayerKind('dropdown')).toBe(false);

    // Explicit fill: areaRatio >= 0.5 passes (200x800 = 0.5) vs 190x800 (0.475) fails
    expect(isNativeBackdropCoverageRect(box(0, 0, 200, 800), vp, true)).toBe(true);
    expect(isNativeBackdropCoverageRect(box(0, 0, 190, 800), vp, true)).toBe(false);
    // Implicit fill requires >=85% width AND >=85% height
    expect(isNativeBackdropCoverageRect(box(0, 0, 340, 680), vp, false)).toBe(true);
    expect(isNativeBackdropCoverageRect(box(0, 0, 330, 680), vp, false)).toBe(false);
    expect(isNativeBackdropCoverageRect(box(0, 0, 400, 800), { width: 0, height: 800 }, true)).toBe(false);

    expect(computeAtomsUnionRect([])).toBeUndefined();
    expect(
      computeAtomsUnionRect([makeAtom('a', 10, 20, 40, 30), makeAtom('b', 80, 100, 50, 20)]),
    ).toEqual(box(10, 20, 120, 100));
  });

  it('propagates embedded ancestor occlusions, window elevation, sibling modal backdrops + descendant inheritance, and host ancestorBackdropRects isolation', () => {
    const nodes: NativeLayerOcclusionNode[] = [
      { parentLayerIndex: null, role: 'base', atoms: [makeAtom('base-1', 20, 20, 100, 40)] },
      // Layer 1: earlier sibling sheet in host 'h1' (childIndex 0)
      {
        parentLayerIndex: 0,
        role: 'embedded',
        surfaceRect: box(0, 500, 400, 300),
        siblingDrawOrder: { parentKey: 'h1', childIndex: 0 },
        atoms: [],
      },
      // Layer 2: child popover nested inside Layer 1
      {
        parentLayerIndex: 1,
        role: 'embedded',
        surfaceRect: box(20, 520, 160, 100),
        atoms: [],
      },
      // Layer 3: later sibling modal in host 'h1' (childIndex 1) with sibling backdropRect AND host ancestorBackdropRect
      {
        parentLayerIndex: 0,
        role: 'embedded',
        surfaceRect: box(40, 200, 320, 260),
        backdropRects: [box(0, 100, 400, 600)],
        ancestorBackdropRects: [box(0, 0, 400, 800)],
        siblingDrawOrder: { parentKey: 'h1', childIndex: 1 },
        atoms: [],
      },
      // Layer 4: peer-window without proven elevation over base
      {
        parentLayerIndex: null,
        role: 'peer-window',
        surfaceRect: box(0, 0, 200, 200),
        atoms: [],
      },
      // Layer 5: elevated overlay window above base + embedded layers
      {
        parentLayerIndex: null,
        role: 'window',
        surfaceRect: box(260, 40, 120, 80),
        atoms: [],
      },
    ];

    const occlusions = computeSharedFrameOpticalOcclusions(nodes, vp, true);
    // Base (layer 0) inherits full viewport from Layer 3's ancestorBackdropRect
    expect(occlusions[0]).toEqual([box(0, 0, 400, 800)]);
    // Layer 1 (earlier sibling) gets Layer 3's sibling backdropRect [0..400, 100..700] + its child Layer 2 + Layer 5 window, NOT Layer 3's host ancestorBackdropRect [0..400, 0..800]
    expect(occlusions[1]).toBeDefined();
    expect(occlusions[1]!.some((r) => r.top === 0 && r.bottom === 800)).toBe(false);
    expect(occlusions[1]!.some((r) => r.top === 100 && r.bottom === 700)).toBe(true);
    // Layer 2 (descendant of Layer 1) inherits Layer 1's sibling backdrop occlusion + Layer 5 window
    expect(occlusions[2]!.some((r) => r.top === 100 && r.bottom === 700)).toBe(true);
    // Layer 4 (peer-window) does not get base-embedded or window occlusions
    expect(occlusions[4]).toBeUndefined();

    // Without shared screenshot -> all undefined
    expect(computeSharedFrameOpticalOcclusions(nodes, vp, false).every((x) => x === undefined)).toBe(true);
  });

  it('merges adjacent aligned bands, prunes >32 subsumed rects via spatial index, and degrades gracefully when sibling backdrop propagation exceeds budget', () => {
    // 40 staggered non-mergeable sibling modals in one parent container -> triggers sibling-propagation budget overflow
    const manyNodes: NativeLayerOcclusionNode[] = [
      { parentLayerIndex: null, role: 'base', atoms: [] },
    ];
    for (let i = 0; i < 36; i++) {
      const y = (i * 17) % 700;
      const x = (i * 23) % 300;
      manyNodes.push({
        parentLayerIndex: 0,
        role: 'embedded',
        surfaceRect: box(x, y, 40, 20),
        backdropRects: [box(x, y, 40, 20)],
        siblingDrawOrder: { parentKey: 'crowded', childIndex: i },
        atoms: [],
      });
    }
    const plan = computeSharedFrameOpticalOcclusionPlan(manyNodes, vp, true);
    expect(plan.siblingBackdropPropagationTruncated).toBe(true);
    const overflowCount = plan.overflowByLayer.filter(
      (o) => o !== undefined && o.limit === MAX_SIBLING_BACKDROP_PROPAGATION_BUDGET,
    ).length;
    expect(overflowCount).toBeGreaterThan(0);

    // Adjacent aligned horizontal bands merge into a single rect
    const bandNodes: NativeLayerOcclusionNode[] = [
      { parentLayerIndex: null, role: 'base', atoms: [] },
      {
        parentLayerIndex: 0,
        role: 'embedded',
        backdropRects: [box(0, 0, 400, 400), box(0, 400, 400, 400)],
        atoms: [],
      },
    ];
    const bandPlan = computeSharedFrameOpticalOcclusionPlan(bandNodes, vp, true);
    expect(bandPlan.occlusionsByLayer[0]).toEqual([box(0, 0, 400, 800)]);
  });

  it('enforces every knife-edge boundary in collectNativeTransientChromeOcclusions (dims, modal ratio, chrome zones, overlap ratio/depth, caps)', () => {
    const makeControl = (id: string, rect: BoxRect, extra: Partial<VisualAtom> = {}): VisualAtom =>
      makeAtom(id, rect.left, rect.top, rect.width, rect.height, extra);
    const baseFab = makeControl('fab-k', box(100, 200, 40, 40), { isFloatingTool: true });
    const toastOnFab = (rect: BoxRect, kind: NativeForegroundOverlayCandidate['kind'] = 'popover'): NativeForegroundOverlayCandidate => ({
      kind,
      label: 'Banner',
      selector: '#b',
      rect,
      sameFrameVerified: true,
    });

    // Guard clauses: empty overlays, empty baseAtoms, vw<=0, vh<=0
    expect(collectNativeTransientChromeOcclusions({ baseAtoms: [baseFab], overlays: [], viewport: vp })).toEqual([]);
    expect(collectNativeTransientChromeOcclusions({ baseAtoms: [], overlays: [toastOnFab(box(100, 200, 40, 20))], viewport: vp })).toEqual([]);
    expect(collectNativeTransientChromeOcclusions({ baseAtoms: [baseFab], overlays: [toastOnFab(box(100, 200, 40, 20))], viewport: { width: 0, height: 800 } })).toEqual([]);
    expect(collectNativeTransientChromeOcclusions({ baseAtoms: [baseFab], overlays: [toastOnFab(box(100, 200, 40, 20))], viewport: { width: 400, height: 0 } })).toEqual([]);

    // Full-screen modal backdrop knife-edge: >= 0.90*vw AND >= 0.85*vh suppresses; 1px below either does not
    const modalExact = toastOnFab(box(0, 0, 360, 680)); // 0.9*400=360, 0.85*800=680
    expect(collectNativeTransientChromeOcclusions({
      baseAtoms: [baseFab],
      overlays: [toastOnFab(box(100, 200, 40, 20)), modalExact],
      viewport: vp,
    })).toEqual([]);
    const modalBelowW = toastOnFab(box(0, 0, 359, 680));
    expect(collectNativeTransientChromeOcclusions({
      baseAtoms: [baseFab],
      overlays: [toastOnFab(box(100, 200, 40, 20)), modalBelowW],
      viewport: vp,
    })).toHaveLength(1);
    const modalBelowH = toastOnFab(box(0, 0, 360, 679));
    expect(collectNativeTransientChromeOcclusions({
      baseAtoms: [baseFab],
      overlays: [toastOnFab(box(100, 200, 40, 20)), modalBelowH],
      viewport: vp,
    })).toHaveLength(1);

    // Compact banner min/max dimensions: width >= 24, height >= 16, height <= min(120, 0.22*vh)
    expect(collectNativeTransientChromeOcclusions({ baseAtoms: [baseFab], overlays: [toastOnFab(box(100, 200, 24, 16))], viewport: vp })).toHaveLength(1);
    expect(collectNativeTransientChromeOcclusions({ baseAtoms: [baseFab], overlays: [toastOnFab(box(100, 200, 23, 16))], viewport: vp })).toEqual([]);
    expect(collectNativeTransientChromeOcclusions({ baseAtoms: [baseFab], overlays: [toastOnFab(box(100, 200, 24, 15))], viewport: vp })).toEqual([]);
    // Exact maxBannerHeight = 120 (since 0.22*800=176 > 120)
    expect(collectNativeTransientChromeOcclusions({ baseAtoms: [baseFab], overlays: [toastOnFab(box(100, 200, 40, 120))], viewport: vp })).toHaveLength(1);
    expect(collectNativeTransientChromeOcclusions({ baseAtoms: [baseFab], overlays: [toastOnFab(box(100, 200, 40, 121))], viewport: vp })).toEqual([]);

    // Banner area <= 0.25 * vw * vh knife-edge (vw=200, vh=500 -> maxBannerHeight=110, 0.25*area=25000)
    const smallVp = { width: 200, height: 500 };
    expect(collectNativeTransientChromeOcclusions({
      baseAtoms: [makeControl('f-area', box(10, 10, 40, 40), { isFloatingTool: true })],
      overlays: [toastOnFab(box(0, 0, 250, 100))], // area = 25000 === 0.25*200*500
      viewport: smallVp,
    })).toHaveLength(1);
    expect(collectNativeTransientChromeOcclusions({
      baseAtoms: [makeControl('f-area', box(10, 10, 40, 40), { isFloatingTool: true })],
      overlays: [toastOnFab(box(0, 0, 251, 100))], // area = 25100 > 25000
      viewport: smallVp,
    })).toEqual([]);

    // Only non-compact overlays -> compactBanners.length === 0 returns []
    expect(collectNativeTransientChromeOcclusions({
      baseAtoms: [baseFab],
      overlays: [toastOnFab(box(100, 200, 10, 10))],
      viewport: vp,
    })).toEqual([]);

    // Chrome target min dimensions: width >= 12 && height >= 12
    expect(collectNativeTransientChromeOcclusions({
      baseAtoms: [makeControl('c12', box(100, 200, 12, 12), { isFloatingTool: true })],
      overlays: [toastOnFab(box(100, 200, 30, 20))],
      viewport: vp,
    })).toHaveLength(1);
    expect(collectNativeTransientChromeOcclusions({
      baseAtoms: [
        makeControl('c11w', box(100, 200, 11, 12), { isFloatingTool: true }),
        makeControl('c11h', box(100, 200, 12, 11), { isFloatingTool: true }),
      ],
      overlays: [toastOnFab(box(100, 200, 30, 20))],
      viewport: vp,
    })).toEqual([]);

    // Top-bar (inNavContainer && top <= 96) and bottom-bar (inNavContainer && bottom >= vh - 120) knife-edges
    const topExact = makeControl('top96', box(20, 96, 40, 20), { inNavContainer: true });
    const topMiss = makeControl('top97', box(20, 97, 40, 20), { inNavContainer: true });
    const botExact = makeControl('bot680', box(20, 660, 40, 20), { inNavContainer: true }); // bottom = 680 === 800-120
    const botMiss = makeControl('bot679', box(20, 659, 40, 20), { inNavContainer: true }); // bottom = 679 < 680
    expect(collectNativeTransientChromeOcclusions({
      baseAtoms: [topExact, topMiss],
      overlays: [toastOnFab(box(20, 96, 40, 20))],
      viewport: vp,
    }).map((o) => [o.chromeAtomId, o.chromeKind])).toEqual([['top96', 'top-bar']]);
    expect(collectNativeTransientChromeOcclusions({
      baseAtoms: [botExact, botMiss],
      overlays: [toastOnFab(box(20, 660, 40, 20))],
      viewport: vp,
    }).map((o) => [o.chromeAtomId, o.chromeKind])).toEqual([['bot680', 'bottom-bar']]);

    // Overlap intersection min dimensions: inter.width >= 6 && inter.height >= 6
    const t14 = makeControl('t14', box(100, 200, 14, 14), { isFloatingTool: true });
    expect(collectNativeTransientChromeOcclusions({ baseAtoms: [t14], overlays: [toastOnFab(box(108, 208, 24, 16))], viewport: vp })).toHaveLength(1); // 6x6 overlap, ratio=36/196=0.184
    expect(collectNativeTransientChromeOcclusions({ baseAtoms: [t14], overlays: [toastOnFab(box(109, 208, 24, 16))], viewport: vp })).toEqual([]); // 5x6
    expect(collectNativeTransientChromeOcclusions({ baseAtoms: [t14], overlays: [toastOnFab(box(108, 209, 24, 16))], viewport: vp })).toEqual([]); // 6x5

    // Overlap ratio (0.15) vs depth (10) knife-edges
    // Target 40x12 (area=480): overlap 9x8 => area=72, ratio=72/480=0.15 EXACTLY, depth=8 < 10 -> PASSES
    const tRatio = makeControl('t-ratio', box(100, 200, 40, 12), { isFloatingTool: true });
    expect(collectNativeTransientChromeOcclusions({ baseAtoms: [tRatio], overlays: [toastOnFab(box(131, 204, 30, 16))], viewport: vp })).toHaveLength(1); // 9x8 -> 0.15
    // overlap 8.7x8 => area=69.6, ratio=0.145 < 0.15 (kills 0.15->0.135), depth=8 -> REJECTED
    expect(collectNativeTransientChromeOcclusions({ baseAtoms: [tRatio], overlays: [toastOnFab(box(131.3, 204, 30, 16))], viewport: vp })).toEqual([]);
    // overlap 9.3x8 => area=74.4, ratio=0.155 > 0.15 (kills 0.15->0.165), depth=8 -> PASSES
    expect(collectNativeTransientChromeOcclusions({ baseAtoms: [tRatio], overlays: [toastOnFab(box(130.7, 204, 30, 16))], viewport: vp })).toHaveLength(1);

    // Depth knife-edge with ratio < 0.15: target 100x100 (area=10000)
    const tDepth = makeControl('t-depth', box(100, 200, 100, 100), { isFloatingTool: true });
    expect(collectNativeTransientChromeOcclusions({ baseAtoms: [tDepth], overlays: [toastOnFab(box(190, 290, 30, 20))], viewport: vp })).toHaveLength(1); // 10x10 -> depth=10
    expect(collectNativeTransientChromeOcclusions({ baseAtoms: [tDepth], overlays: [toastOnFab(box(190.5, 290, 30, 20))], viewport: vp })).toEqual([]); // 9.5x10 -> depth=9.5 (kills 10->9)
    expect(collectNativeTransientChromeOcclusions({ baseAtoms: [tDepth], overlays: [toastOnFab(box(189.5, 289.5, 30, 20))], viewport: vp })).toHaveLength(1); // 10.5x10.5 -> depth=10.5 (kills 10->11)

    // MAX_NATIVE_CHROME_TARGETS = 64 cap: 65 FABs where ONLY #64 (index 63) and #65 (index 64) sit under the toast
    const sixtyFiveFabs: VisualAtom[] = Array.from({ length: 65 }, (_, i) =>
      makeControl(
        `fab-${i}`,
        i >= 63 ? box(100, 200, 30, 30) : box(0, 0, 20, 20),
        { isFloatingTool: true },
      ),
    );
    const capRes = collectNativeTransientChromeOcclusions({
      baseAtoms: sixtyFiveFabs,
      overlays: [toastOnFab(box(100, 200, 40, 20))],
      viewport: vp,
    });
    expect(capRes.map((o) => o.chromeAtomId)).toEqual(['fab-63']);

    // MAX_NATIVE_TRANSIENT_OCCLUSIONS = 16 cap across 18 overlapping FABs
    const eighteenFabs = Array.from({ length: 18 }, (_, i) =>
      makeControl(`fab-cap-${i}`, box(100, 200, 30, 30), { isFloatingTool: true }),
    );
    expect(collectNativeTransientChromeOcclusions({
      baseAtoms: eighteenFabs,
      overlays: [toastOnFab(box(100, 200, 40, 20))],
      viewport: vp,
    })).toHaveLength(16);
  });
});
