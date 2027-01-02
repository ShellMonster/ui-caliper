import { describe, expect, it } from 'vitest';
import {
  computeAtomsUnionRect,
  computeSharedFrameOpticalOcclusionPlan,
  isNativeBackdropCoverageRect,
  MIN_VISIBLE_BACKDROP_ALPHA,
  type NativeLayerOcclusionNode,
} from '../../../src/adapters/native-layer-occlusions.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';

function makeRect(left: number, top: number, right: number, bottom: number): BoxRect {
  const width = right - left;
  const height = bottom - top;
  return { left, top, right, bottom, width, height, midX: left + width / 2, midY: top + height / 2 };
}

function makeAtom(id: string, rect: BoxRect): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    selector: `#${id}`,
    label: id,
    rect,
    regionId: 'main',
    ancestorAtomIds: [],
  };
}

function makeStaggeredRects(count: number, startX = 0, startY = 0): BoxRect[] {
  // Staggered non-overlapping 2x2 rects that cannot merge along either X or Y axis
  const out: BoxRect[] = [];
  for (let i = 0; i < count; i++) {
    const x = startX + i * 3;
    const y = startY + i * 3;
    out.push(makeRect(x, y, x + 2, y + 2));
  }
  return out;
}

describe('mutation killers: adapters/native-layer-occlusions.ts', () => {
  it('verifies MIN_VISIBLE_BACKDROP_ALPHA and isNativeBackdropCoverageRect exact thresholds (L9, L31, L38, L40)', () => {
    expect(MIN_VISIBLE_BACKDROP_ALPHA).toBe(0.05);
    const vp = { width: 1000, height: 1000 };

    // Viewport zero/negative guard (L31)
    expect(isNativeBackdropCoverageRect(makeRect(0, 0, 1000, 1000), { width: 0, height: 1000 }, true)).toBe(false);
    expect(isNativeBackdropCoverageRect(makeRect(0, 0, 1000, 1000), { width: 1000, height: 0 }, true)).toBe(false);
    expect(isNativeBackdropCoverageRect(makeRect(0, 0, 1000, 1000), { width: -10, height: 1000 }, true)).toBe(false);

    // hasExplicitFill = true: areaRatio >= 0.5 OR (widthRatio >= 0.85 && heightRatio >= 0.5)
    expect(isNativeBackdropCoverageRect(makeRect(0, 0, 500, 1000), vp, true)).toBe(true);   // area = 0.50 exact
    expect(isNativeBackdropCoverageRect(makeRect(0, 0, 480, 1000), vp, true)).toBe(false);  // area = 0.48 (<0.5, >0.45)
    expect(isNativeBackdropCoverageRect(makeRect(0, 0, 850, 500), vp, true)).toBe(true);    // area = 0.425 < 0.5, w=0.85, h=0.50 exact!
    expect(isNativeBackdropCoverageRect(makeRect(0, 0, 800, 500), vp, true)).toBe(false);   // w=0.80 (<0.85, >0.765), h=0.50
    expect(isNativeBackdropCoverageRect(makeRect(0, 0, 850, 480), vp, true)).toBe(false);   // w=0.85, h=0.48 (<0.50, >0.45)

    // hasExplicitFill = false: widthRatio >= 0.85 && heightRatio >= 0.85
    expect(isNativeBackdropCoverageRect(makeRect(0, 0, 850, 850), vp, false)).toBe(true);   // 0.85 x 0.85 exact
    expect(isNativeBackdropCoverageRect(makeRect(0, 0, 800, 850), vp, false)).toBe(false);  // 0.80 x 0.85
    expect(isNativeBackdropCoverageRect(makeRect(0, 0, 850, 800), vp, false)).toBe(false);  // 0.85 x 0.80
  });

  it('validates computeAtomsUnionRect and clampRectToViewport edge cases (L85-96, L105-120)', () => {
    expect(computeAtomsUnionRect([])).toBeUndefined();
    expect(computeAtomsUnionRect([makeAtom('z', makeRect(10, 10, 10, 20))])).toBeUndefined(); // right === left
    expect(computeAtomsUnionRect([makeAtom('zh', makeRect(10, 10, 20, 10))])).toBeUndefined(); // bottom === top
    expect(computeAtomsUnionRect([makeAtom('nan', makeRect(Number.NaN, 0, 10, 10))])).toBeUndefined();

    const union = computeAtomsUnionRect([
      makeAtom('a', makeRect(50, 80, 100, 120)),
      makeAtom('b', makeRect(10, 20, 200, 300)),
    ]);
    expect(union).toBeDefined();
    expect(union!.left).toBe(10);
    expect(union!.top).toBe(20);
    expect(union!.right).toBe(200);
    expect(union!.bottom).toBe(300);

    // Zero/invalid viewport & out-of-bounds clamped rects in computeSharedFrameOpticalOcclusionPlan
    const baseNode: NativeLayerOcclusionNode = { parentLayerIndex: null, role: 'base', atoms: [] };
    const offscreenNode: NativeLayerOcclusionNode = {
      parentLayerIndex: 0,
      role: 'embedded',
      surfaceRect: makeRect(400, 0, 500, 100), // clamped left=400, right=400 -> right <= left!
      atoms: [],
    };
    const offBottomNode: NativeLayerOcclusionNode = {
      parentLayerIndex: 0,
      role: 'embedded',
      surfaceRect: makeRect(0, 800, 100, 900), // clamped top=800, bottom=800 -> bottom <= top!
      atoms: [],
    };
    const nanNode: NativeLayerOcclusionNode = {
      parentLayerIndex: 0,
      role: 'embedded',
      surfaceRect: makeRect(Number.NaN, 0, 100, 100),
      atoms: [],
    };
    const planOut = computeSharedFrameOpticalOcclusionPlan(
      [baseNode, offscreenNode, offBottomNode, nanNode],
      { width: 400, height: 800 },
      true,
    );
    expect(planOut.occlusionsByLayer[0]).toBeUndefined();

    const planBadVp = computeSharedFrameOpticalOcclusionPlan(
      [baseNode, { parentLayerIndex: 0, role: 'embedded', surfaceRect: makeRect(0, 0, 50, 50), atoms: [] }],
      { width: 0, height: 800 },
      true,
    );
    expect(planBadVp.occlusionsByLayer[0]).toBeUndefined();
  });

  it('merges unordered aligned bands, detects exact full-viewport coverage, ignores base self-surface, and prunes >32 rects', () => {
    const vp = { width: 400, height: 800 };
    // Unordered touching horizontal & vertical bands that merge into full viewport (kills L133-136, L160, L170, L192-194)
    const nodes: NativeLayerOcclusionNode[] = [
      {
        parentLayerIndex: null,
        role: 'base',
        surfaceRect: makeRect(0, 0, 400, 800),
        atoms: [],
      },
      {
        parentLayerIndex: 0,
        role: 'base', // secondary base role at idx=1 must ALSO be ignored by L393 (`idx === 0 || node.role === 'base'`)!
        surfaceRect: makeRect(10, 10, 50, 50),
        atoms: [],
      },
    ];
    expect(computeSharedFrameOpticalOcclusionPlan(nodes, vp, true).occlusionsByLayer[0]).toBeUndefined();

    const bandNodes: NativeLayerOcclusionNode[] = [
      { parentLayerIndex: null, role: 'base', atoms: [] },
      {
        parentLayerIndex: 0,
        role: 'embedded',
        backdropRects: [
          makeRect(0, 400, 400, 800), // bottom half first (unordered vertical -> kills a.top - b.top)
          makeRect(0, 0, 400, 400),   // top half touching at y=400 (kills nextLo <= hi -> <)
        ],
        atoms: [],
      },
    ];
    const fullPlan = computeSharedFrameOpticalOcclusionPlan(bandNodes, vp, true);
    expect(fullPlan.occlusionsByLayer[0]).toEqual([makeRect(0, 0, 400, 800)]);

    // Unordered horizontal touching bands with identical top/bottom (kills L160 a.left-b.left, a.right-b.right)
    const hNodes: NativeLayerOcclusionNode[] = [
      { parentLayerIndex: null, role: 'base', atoms: [] },
      {
        parentLayerIndex: 0,
        role: 'embedded',
        backdropRects: [
          makeRect(200, 100, 300, 200),
          makeRect(100, 100, 200, 200),
          makeRect(100, 100, 150, 200), // same left=100, smaller right=150
        ],
        atoms: [],
      },
    ];
    const hPlan = computeSharedFrameOpticalOcclusionPlan(hNodes, vp, true);
    expect(hPlan.occlusionsByLayer[0]).toEqual([makeRect(100, 100, 300, 200)]);

    // Exact > 32 rects path in pruneSubsumedRects (L192, L194, L209-325):
    // 1 big container (0..300 x 0..300) subsumes 35 inner rects INCLUDING top-flush (top===0) and bottom-flush (bottom===300) rects!
    const manyAtoms: VisualAtom[] = [
      makeAtom('BIG', makeRect(0, 0, 300, 300)),
      makeAtom('FLUSH-TOP', makeRect(10, 0, 40, 20)),
      makeAtom('FLUSH-BOT', makeRect(10, 280, 40, 300)),
    ];
    for (let i = 0; i < 33; i++) {
      manyAtoms.push(makeAtom(`IN-${i}`, makeRect(5 + i * 5, 5 + i * 5, 10 + i * 5, 10 + i * 5)));
    }
    for (let i = 0; i < 5; i++) {
      manyAtoms.push(makeAtom(`OUT-${i}`, makeRect(310 + i * 10, 400 + i * 10, 318 + i * 10, 408 + i * 10)));
    }
    const prunePlan = computeSharedFrameOpticalOcclusionPlan(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        { parentLayerIndex: 0, role: 'embedded', atoms: manyAtoms },
      ],
      vp,
      true,
    );
    expect(prunePlan.occlusionsByLayer[0]).toBeDefined();
    expect(prunePlan.occlusionsByLayer[0]!.length).toBe(6); // BIG + 5 OUT
  });

  it('propagates sibling backdrops (group=2), enforces 256 layer overflow and sibling-propagation budget, and merges descendant overflows (L554-724)', () => {
    const vp = { width: 2000, height: 2000 };

    // 1. Exact group.length === 2 sibling propagation + child nested under earlier sibling (kills L554 x4, L648)
    const twoSibPlan = computeSharedFrameOpticalOcclusionPlan(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        {
          parentLayerIndex: 0,
          role: 'embedded',
          siblingDrawOrder: { parentKey: 'root', childIndex: 0 },
          surfaceRect: makeRect(10, 10, 100, 100),
          atoms: [],
        },
        {
          parentLayerIndex: 1, // child nested under earlier sibling 1!
          role: 'embedded',
          surfaceRect: makeRect(20, 20, 80, 80),
          atoms: [],
        },
        {
          parentLayerIndex: 0,
          role: 'embedded',
          siblingDrawOrder: { parentKey: 'root', childIndex: 1 },
          backdropRects: [makeRect(5, 5, 150, 150)],
          atoms: [],
        },
      ],
      vp,
      true,
    );
    expect(twoSibPlan.occlusionsByLayer[1]).toEqual([makeRect(5, 5, 150, 150)]);
    expect(twoSibPlan.occlusionsByLayer[2]).toEqual([makeRect(5, 5, 150, 150)]);
    expect(twoSibPlan.siblingBackdropPropagationTruncated).toBe(false);

    // 2. Single-layer > MAX_OPTICAL_OCCLUSIONS (257 rects) with 3 siblings so sib0 ALSO inherits budgetExceeded (kills L576, L577, L578, L612, L724)
    const rects257 = makeStaggeredRects(257, 0, 0);
    const layerOvPlan = computeSharedFrameOpticalOcclusionPlan(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        { parentLayerIndex: 0, role: 'embedded', siblingDrawOrder: { parentKey: 'p', childIndex: 0 }, atoms: [] },
        { parentLayerIndex: 0, role: 'embedded', siblingDrawOrder: { parentKey: 'p', childIndex: 1 }, atoms: [] },
        {
          parentLayerIndex: 0,
          role: 'embedded',
          siblingDrawOrder: { parentKey: 'p', childIndex: 2 },
          backdropRects: rects257,
          atoms: [],
        },
      ],
      vp,
      true,
    );
    expect(layerOvPlan.siblingBackdropPropagationTruncated).toBe(true);
    expect(layerOvPlan.overflowByLayer[2]).toEqual({ count: 257, limit: 256, scope: 'layer' });
    expect(layerOvPlan.overflowByLayer[1]).toEqual({ count: 257, limit: 256, scope: 'sibling-propagation' });

    // 2b. Exact 256 rects in a single sibling (1 earlier sibling) AND exact 128+128 across 2 earlier siblings must NOT overflow (kills L576 > -> >= and L586 > -> >=!)
    const rects256 = makeStaggeredRects(256, 0, 0);
    const exactSingle256Plan = computeSharedFrameOpticalOcclusionPlan(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        { parentLayerIndex: 0, role: 'embedded', siblingDrawOrder: { parentKey: 'eq1', childIndex: 0 }, atoms: [] },
        {
          parentLayerIndex: 0,
          role: 'embedded',
          siblingDrawOrder: { parentKey: 'eq1', childIndex: 1 },
          backdropRects: rects256,
          atoms: [],
        },
      ],
      vp,
      true,
    );
    expect(exactSingle256Plan.siblingBackdropPropagationTruncated).toBe(false);
    expect(exactSingle256Plan.overflowByLayer[1]).toBeUndefined();
    expect(exactSingle256Plan.occlusionsByLayer[1]?.length).toBe(256);

    const rects128 = makeStaggeredRects(128, 0, 0);
    const exact256Plan = computeSharedFrameOpticalOcclusionPlan(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        { parentLayerIndex: 0, role: 'embedded', siblingDrawOrder: { parentKey: 'eq', childIndex: 0 }, atoms: [] },
        { parentLayerIndex: 0, role: 'embedded', siblingDrawOrder: { parentKey: 'eq', childIndex: 1 }, atoms: [] },
        {
          parentLayerIndex: 0,
          role: 'embedded',
          siblingDrawOrder: { parentKey: 'eq', childIndex: 2 },
          backdropRects: rects128,
          atoms: [],
        },
      ],
      vp,
      true,
    );
    expect(exact256Plan.siblingBackdropPropagationTruncated).toBe(false);
    expect(exact256Plan.overflowByLayer[1]).toBeUndefined();
    expect(exact256Plan.occlusionsByLayer[1]?.length).toBe(128);

    // 2c. Full-viewport backdrop placed BEFORE an overflow clears budgetExceeded for even earlier sibling (kills L133-136, L603!)
    const fullClearsOverflow = computeSharedFrameOpticalOcclusionPlan(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        { parentLayerIndex: 0, role: 'embedded', siblingDrawOrder: { parentKey: 'fc', childIndex: 0 }, atoms: [] },
        {
          parentLayerIndex: 0,
          role: 'embedded',
          siblingDrawOrder: { parentKey: 'fc', childIndex: 1 },
          backdropRects: [makeRect(0, 0, 2000, 2000)],
          atoms: [],
        },
        {
          parentLayerIndex: 0,
          role: 'embedded',
          siblingDrawOrder: { parentKey: 'fc', childIndex: 2 },
          backdropRects: rects257,
          atoms: [],
        },
      ],
      vp,
      true,
    );
    expect(fullClearsOverflow.overflowByLayer[1]).toBeUndefined();
    expect(fullClearsOverflow.occlusionsByLayer[1]).toEqual([makeRect(0, 0, 2000, 2000)]);

    // 2d. Kill L612 M-106 (`if (budgetExceeded) continue`):
    // sib3 has 257 rects (left-half [0..1000] + 256 tiny staggered rects inside right-half x>=1001) -> triggers budgetExceeded on sib2.
    // sib2 has right-half [1000..2000]. Real code hits L612 `continue` so suffixFull stays false;
    // under M-106 (L612 disabled), sib2 merges right-half with left-half+256 tiny rects -> compacts to full-viewport and sets suffixFull=true!
    // Then sib1 (which carries an explicit full-viewport rect) gets short-circuited by L603 `if (suffixFull) continue` and NEVER resets budgetExceeded=false,
    // causing sib0 to falsely keep overflowByLayer[1] instead of receiving [fullViewport]!
    const halfPlus256 = [makeRect(0, 0, 1000, 2000), ...makeStaggeredRects(256, 1002, 2)];
    const m106Plan = computeSharedFrameOpticalOcclusionPlan(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        { parentLayerIndex: 0, role: 'embedded', siblingDrawOrder: { parentKey: 'm106', childIndex: 0 }, atoms: [] },
        {
          parentLayerIndex: 0,
          role: 'embedded',
          siblingDrawOrder: { parentKey: 'm106', childIndex: 1 },
          backdropRects: [makeRect(0, 0, 2000, 2000)],
          atoms: [],
        },
        {
          parentLayerIndex: 0,
          role: 'embedded',
          siblingDrawOrder: { parentKey: 'm106', childIndex: 2 },
          backdropRects: [makeRect(1000, 0, 2000, 2000)],
          atoms: [],
        },
        {
          parentLayerIndex: 0,
          role: 'embedded',
          siblingDrawOrder: { parentKey: 'm106', childIndex: 3 },
          backdropRects: halfPlus256,
          atoms: [],
        },
      ],
      vp,
      true,
    );
    expect(m106Plan.overflowByLayer[1]).toBeUndefined();
    expect(m106Plan.occlusionsByLayer[1]).toEqual([makeRect(0, 0, 2000, 2000)]);

    // 3. Multi-sibling cumulative ref budget > 256 (kills L588 MUT-TRUNC & L612 continue!):
    // sib3 has 130 staggered rects; sib2 gets 130 (total=130 <= 256); sib1 triggers budgetExceeded (total=260 > 256)
    // AND carries 10 distinct own backdropRects. Under real code L612 skips merging sib1's 10 rects into suffixRects,
    // so sib0's reported overflow count stays 260 (under M-101/M-106 sib1's 10 rects leak into suffixRects -> 270!).
    const rects130 = makeStaggeredRects(130, 0, 0);
    const rects10Extra = makeStaggeredRects(10, 1000, 1000);
    const sibBudgetPlan = computeSharedFrameOpticalOcclusionPlan(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        { parentLayerIndex: 0, role: 'embedded', siblingDrawOrder: { parentKey: 'p', childIndex: 0 }, atoms: [] },
        {
          parentLayerIndex: 0,
          role: 'embedded',
          siblingDrawOrder: { parentKey: 'p', childIndex: 1 },
          backdropRects: rects10Extra,
          atoms: [],
        },
        { parentLayerIndex: 0, role: 'embedded', siblingDrawOrder: { parentKey: 'p', childIndex: 2 }, atoms: [] },
        {
          parentLayerIndex: 0,
          role: 'embedded',
          siblingDrawOrder: { parentKey: 'p', childIndex: 3 },
          backdropRects: rects130,
          atoms: [],
        },
      ],
      vp,
      true,
    );
    expect(sibBudgetPlan.siblingBackdropPropagationTruncated).toBe(true);
    expect(sibBudgetPlan.occlusionsByLayer[3]?.length).toBe(130);
    expect(sibBudgetPlan.overflowByLayer[2]).toEqual({
      count: 260,
      limit: 256,
      scope: 'sibling-propagation',
    });
    expect(sibBudgetPlan.overflowByLayer[1]).toEqual({
      count: 260,
      limit: 256,
      scope: 'sibling-propagation',
    });

    // 4. Descendant combining inherited + own: exact 128 + 128 = 256 must NOT overflow (kills L689 > -> >=!),
    // while 130 + 130 = 260 > 256 MUST overflow (L689-690)!
    const rects128b = makeStaggeredRects(128, 600, 600);
    const exactDesc256Plan = computeSharedFrameOpticalOcclusionPlan(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        { parentLayerIndex: 0, role: 'embedded', siblingDrawOrder: { parentKey: 'outerEq', childIndex: 0 }, atoms: [] },
        {
          parentLayerIndex: 0,
          role: 'embedded',
          siblingDrawOrder: { parentKey: 'outerEq', childIndex: 1 },
          backdropRects: rects128,
          atoms: [],
        },
        { parentLayerIndex: 1, role: 'embedded', siblingDrawOrder: { parentKey: 'innerEq', childIndex: 0 }, atoms: [] },
        {
          parentLayerIndex: 1,
          role: 'embedded',
          siblingDrawOrder: { parentKey: 'innerEq', childIndex: 1 },
          backdropRects: rects128b,
          atoms: [],
        },
      ],
      vp,
      true,
    );
    expect(exactDesc256Plan.siblingBackdropPropagationTruncated).toBe(false);
    expect(exactDesc256Plan.overflowByLayer[3]).toBeUndefined();
    expect(exactDesc256Plan.occlusionsByLayer[3]?.length).toBe(256);

    const rects130b = makeStaggeredRects(130, 600, 600);
    const combinedDescPlan = computeSharedFrameOpticalOcclusionPlan(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        { parentLayerIndex: 0, role: 'embedded', siblingDrawOrder: { parentKey: 'outer', childIndex: 0 }, atoms: [] },
        {
          parentLayerIndex: 0,
          role: 'embedded',
          siblingDrawOrder: { parentKey: 'outer', childIndex: 1 },
          backdropRects: rects130,
          atoms: [],
        },
        { parentLayerIndex: 1, role: 'embedded', siblingDrawOrder: { parentKey: 'inner', childIndex: 0 }, atoms: [] },
        {
          parentLayerIndex: 1,
          role: 'embedded',
          siblingDrawOrder: { parentKey: 'inner', childIndex: 1 },
          backdropRects: rects130b,
          atoms: [],
        },
      ],
      vp,
      true,
    );
    expect(combinedDescPlan.siblingBackdropPropagationTruncated).toBe(true);
    expect(combinedDescPlan.overflowByLayer[3]).toEqual({ count: 260, limit: 256, scope: 'layer' });

    // 5. Earlier sibling with full-viewport backdrop short-circuits suffixFull & subsumes smaller later rects (L603, L614)
    const fullShortPlan = computeSharedFrameOpticalOcclusionPlan(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        { parentLayerIndex: 0, role: 'embedded', siblingDrawOrder: { parentKey: 'fs', childIndex: 0 }, atoms: [] },
        {
          parentLayerIndex: 0,
          role: 'embedded',
          siblingDrawOrder: { parentKey: 'fs', childIndex: 1 },
          backdropRects: [makeRect(10, 10, 50, 50)],
          atoms: [],
        },
        {
          parentLayerIndex: 0,
          role: 'embedded',
          siblingDrawOrder: { parentKey: 'fs', childIndex: 2 },
          backdropRects: [makeRect(0, 0, 2000, 2000)],
          atoms: [],
        },
      ],
      vp,
      true,
    );
    expect(fullShortPlan.occlusionsByLayer[1]).toEqual([makeRect(0, 0, 2000, 2000)]);
    expect(fullShortPlan.occlusionsByLayer[2]).toEqual([makeRect(0, 0, 2000, 2000)]);

    // 6. Out-of-bounds parentLayerIndex === nodeCount is handled safely without throwing (L466, L514, L648)
    const badParentPlan = computeSharedFrameOpticalOcclusionPlan(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        { parentLayerIndex: 2, role: 'embedded', surfaceRect: makeRect(10, 10, 50, 50), atoms: [] },
      ],
      vp,
      true,
    );
    expect(badParentPlan.occlusionsByLayer[0]).toBeUndefined();
  });
});
