import { describe, expect, it } from 'vitest';
import { resolveExactAtomOverlap } from '../../../src/core/rules/spacing/overlap-exact.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';

function makeRect(left: number, top: number, width: number, height: number): BoxRect {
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

function makeAtom(id: string, rect: BoxRect, overrides: Partial<VisualAtom> = {}): VisualAtom {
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
    ...overrides,
  };
}

describe('mutation killers: spacing/overlap-exact.ts', () => {
  it('sorts unordered textLineRects by top then left and preserves first match on equal overlap area (L56, L82, L83, L104)', () => {
    // Unordered by top: single cur line at top [10..30], peer has [80..100] then [15..25] ->
    // if sort flips to descending, rb[0].top(80) >= ra.bottom(30) breaks immediately and returns null (kills L56 a.top-b.top)
    const cur = makeAtom('cur', makeRect(0, 0, 200, 120), {
      kind: 'heading',
      textLineRects: [makeRect(10, 10, 100, 20)],
    });
    const peer = makeAtom('peer', makeRect(0, 0, 200, 120), {
      kind: 'heading',
      textLineRects: [makeRect(50, 80, 60, 20), makeRect(50, 15, 60, 10)],
    });
    const resTop = resolveExactAtomOverlap(cur, peer, true, true, 100, 100, 2, 8);
    expect(resTop).not.toBeNull();
    expect(resTop!.hitOx).toBe(60);
    expect(resTop!.hitOy).toBe(10);

    // Same top, two identical-area overlaps at left=10 and left=110 -> first (left=10) must win (kills a.left-b.left & hitW*hitH > bestArea)
    const curSameTop = makeAtom('curST', makeRect(0, 0, 200, 40), {
      kind: 'heading',
      textLineRects: [makeRect(110, 10, 40, 20), makeRect(10, 10, 40, 20)],
    });
    const peerSameTop = makeAtom('peerST', makeRect(0, 0, 200, 40), {
      kind: 'heading',
      textLineRects: [makeRect(120, 15, 20, 10), makeRect(20, 15, 20, 10)],
    });
    const resLeft = resolveExactAtomOverlap(curSameTop, peerSameTop, true, true, 200, 40, 2, 8);
    expect(resLeft).not.toBeNull();
    expect(resLeft!.overlapRect.left).toBe(20);
  });

  it('enforces exact >= minDim and >= minArea boundaries for line-box overlap (L84, L93, L104)', () => {
    // Exact lOx === minDim (2), lOy = 10, area = 20 >= 8
    const curX = makeAtom('curX', makeRect(0, 0, 100, 30), { textLineRects: [makeRect(0, 0, 52, 20)] });
    const peerX = makeAtom('peerX', makeRect(50, 5, 40, 20));
    const mX = resolveExactAtomOverlap(curX, peerX, true, false, 2, 15, 2, 8);
    expect(mX).not.toBeNull();
    expect(mX!.hitOx).toBe(2);

    // Exact lOy === minDim (2), lOx = 10, area = 20 >= 8
    const curY = makeAtom('curY', makeRect(0, 0, 100, 30), { textLineRects: [makeRect(0, 0, 50, 22)] });
    const peerY = makeAtom('peerY', makeRect(10, 20, 10, 20));
    const mY = resolveExactAtomOverlap(curY, peerY, true, false, 10, 2, 2, 8);
    expect(mY).not.toBeNull();
    expect(mY!.hitOy).toBe(2);

    // Exact lOx * lOy === minArea (4 * 2 = 8)
    const curA = makeAtom('curA', makeRect(0, 0, 100, 30), { textLineRects: [makeRect(0, 0, 50, 22)] });
    const peerA = makeAtom('peerA', makeRect(46, 20, 20, 20));
    const mA = resolveExactAtomOverlap(curA, peerA, true, false, 4, 2, 2, 8);
    expect(mA).not.toBeNull();
    expect(mA!.hitOx * mA!.hitOy).toBe(8);

    // Line-box AABB overlaps, but rotated peer OBB does NOT intersect -> must return null (kills L93)
    // Diamond rotated 45 deg inside [100..200, 100..200]: corners at (150,100),(200,150),(150,200),(100,150).
    // Corner box [100..120, 100..120] is strictly outside the diamond!
    const curCorner = makeAtom('curC', makeRect(100, 100, 20, 20), { textLineRects: [makeRect(100, 100, 20, 20)] });
    const peerDiamond = makeAtom('peerD', makeRect(100, 100, 100, 100), {
      orientedQuad: [150, 100, 200, 150, 150, 200, 100, 150],
    });
    expect(resolveExactAtomOverlap(curCorner, peerDiamond, true, false, 20, 20, 2, 8)).toBeNull();
  });

  it('enforces non-line-box OBB/SAT separation (L127) and exact minDim/minArea thresholds (L138)', () => {
    // Non-line rotated OBB separated in corner of AABB -> null (kills L127)
    const boxCorner = makeAtom('boxC', makeRect(100, 100, 20, 20));
    const diamond = makeAtom('dia', makeRect(100, 100, 100, 100), {
      orientedQuad: [150, 100, 200, 150, 150, 200, 100, 150],
    });
    expect(resolveExactAtomOverlap(boxCorner, diamond, false, false, 20, 20, 2, 8)).toBeNull();

    // Non-line rotated OBB separated in corner of AABB -> null even when minDim=0 (kills L127 independent of L140!)
    expect(resolveExactAtomOverlap(boxCorner, diamond, false, false, 20, 20, 0, 0)).toBeNull();

    // Non-line exact minDim on BOTH axes (hitOx=2, hitOy=4 AND hitOx=4, hitOy=2, area=8) -> kills all L138 `< -> <=`
    const a1 = makeAtom('a1', makeRect(0, 0, 50, 20));
    const a2 = makeAtom('a2', makeRect(48, 16, 50, 20));
    const hitExact = resolveExactAtomOverlap(a1, a2, false, false, 2, 4, 2, 8);
    expect(hitExact).not.toBeNull();
    expect(hitExact!.hitOx).toBe(2);
    expect(hitExact!.hitOy).toBe(4);

    const a2y = makeAtom('a2y', makeRect(46, 18, 50, 20));
    const hitExactY = resolveExactAtomOverlap(a1, a2y, false, false, 4, 2, 2, 8);
    expect(hitExactY).not.toBeNull();
    expect(hitExactY!.hitOx).toBe(4);
    expect(hitExactY!.hitOy).toBe(2);

    // Non-line area below minArea (hitOx=2, hitOy=3, area=6 < 8) -> null (kills L138 -> false)
    const a3 = makeAtom('a3', makeRect(48, 17, 50, 20));
    expect(resolveExactAtomOverlap(a1, a3, false, false, 2, 3, 2, 8)).toBeNull();
  });
});
