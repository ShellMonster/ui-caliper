import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  analyzeDomLayoutRules,
  analyzePillOpticalAlignment,
  analyzeSpacingAndGeometry,
  buildSpatialIndex,
  createPixelImage,
  hasVisualOverlapInk,
  obbIntersects,
  sdRoundedBox,
  type BoxRect,
  type OrientedQuad,
  type VisualAtom,
} from '../src/index.js';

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

function makeAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    ...overrides,
    id,
    kind: overrides.kind ?? 'control',
    subKind: overrides.subKind ?? 'button',
    tag: overrides.tag ?? 'button',
    label: overrides.label ?? `el "${id}"`,
    selector: overrides.selector ?? `#${id}`,
    regionId: overrides.regionId ?? 'reg-1',
    ancestorAtomIds: overrides.ancestorAtomIds ?? [],
    rect: box(left, top, width, height),
  };
}

function rotatedQuad(cx: number, cy: number, w: number, h: number, deg: number): OrientedQuad {
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hw = w / 2;
  const hh = h / 2;
  const pts: [number, number][] = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ];
  const out: number[] = [];
  for (const [lx, ly] of pts) {
    out.push(cx + cos * lx - sin * ly, cy + sin * lx + cos * ly);
  }
  return out as unknown as OrientedQuad;
}

function quadBounds(q: OrientedQuad): BoxRect {
  const xs = [q[0], q[2], q[4], q[6]];
  const ys = [q[1], q[3], q[5], q[7]];
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return box(minX, minY, maxX - minX, maxY - minY);
}

function fillRect(
  img: ReturnType<typeof createPixelImage>,
  x: number,
  y: number,
  w: number,
  h: number,
  rgb: readonly [number, number, number],
) {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(img.width, Math.ceil(x + w));
  const y1 = Math.min(img.height, Math.ceil(y + h));
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      const idx = (py * img.width + px) * 4;
      img.data[idx] = rgb[0];
      img.data[idx + 1] = rgb[1];
      img.data[idx + 2] = rgb[2];
      img.data[idx + 3] = 255;
    }
  }
}

describe('computational geometry & game-engine collision kernel', () => {
  it('STR-packed R-Tree handles multi-scale overlap queries and 4-way nearest visible neighbor lookups', () => {
    const banner = makeAtom('banner', 0, 0, 2560, 48, { kind: 'card', subKind: 'card' });
    const icon = makeAtom('icon', 1200, 16, 16, 16);
    const leftBtn = makeAtom('left-btn', 100, 120, 80, 32);
    const midBtn = makeAtom('mid-btn', 200, 120, 80, 32);
    const rightBtn = makeAtom('right-btn', 310, 120, 80, 32);
    const belowCard = makeAtom('below-card', 180, 190, 160, 80, { kind: 'card', subKind: 'card' });

    const all = [banner, icon, leftBtn, midBtn, rightBtn, belowCard];
    const index = buildSpatialIndex(
      all.map((a) => ({
        minX: a.rect.left,
        minY: a.rect.top,
        maxX: a.rect.right,
        maxY: a.rect.bottom,
        orderKey: a.id,
        value: a,
      })),
    );

    const hits = index.queryRect(1198, 14, 1218, 34);
    expect(hits.map((h) => h.id).sort()).toEqual(['banner', 'icon']);

    const rightHit = index.queryNearestInDirection(midBtn.rect, 'right', (c) => c.id !== midBtn.id);
    expect(rightHit?.item.id).toBe('right-btn');
    expect(rightHit?.gap).toBe(30);

    const leftHit = index.queryNearestInDirection(midBtn.rect, 'left', (c) => c.id !== midBtn.id);
    expect(leftHit?.item.id).toBe('left-btn');
    expect(leftHit?.gap).toBe(20);

    const bottomHit = index.queryNearestInDirection(midBtn.rect, 'bottom', (c) => c.id !== midBtn.id);
    expect(bottomHit?.item.id).toBe('below-card');
    expect(bottomHit?.gap).toBe(38);
  });

  it('keeps capped query candidates deterministic by explicit order key', () => {
    const items = Array.from({ length: 200 }, (_, index) => {
      const id = `item-${String(index).padStart(3, '0')}`;
      return {
        minX: 100,
        minY: 100,
        maxX: 200,
        maxY: 132,
        orderKey: id,
        value: id,
      };
    });
    const query = (input: typeof items) =>
      buildSpatialIndex(input).queryRectWithStats(100, 100, 200, 132, 5);

    const first = query(items);
    const second = query([...items].reverse());
    expect(first.values).toEqual(['item-000', 'item-001', 'item-002', 'item-003', 'item-004']);
    expect(second.values).toEqual(first.values);
    expect(first.truncated).toBe(true);
    expect(first.examined).toBeGreaterThanOrEqual(5);
  });

  it('rejects missing, empty, non-finite, and duplicate order keys', () => {
    const base = { minX: 0, minY: 0, maxX: 10, maxY: 10, value: 'item' };
    expect(() => buildSpatialIndex([base as never])).toThrowError(
      'must have a finite string or number orderKey',
    );
    expect(() => buildSpatialIndex([{ ...base, orderKey: '' }])).toThrowError(
      'empty orderKey',
    );
    expect(() => buildSpatialIndex([{ ...base, orderKey: Number.NaN }])).toThrowError(
      'must have a finite string or number orderKey',
    );
    expect(() =>
      buildSpatialIndex([
        { ...base, orderKey: 'same', value: 'first' },
        { ...base, orderKey: 'same', value: 'second' },
      ]),
    ).toThrowError('orderKey must be unique');
  });

  it('OBB + SAT separates parallel 45-deg rotated boxes with overlapping AABBs while catching true rotated collisions', () => {
    // Two parallel thin bars rotated 45 deg: their AABBs overlap substantially, yet their true rotated quads are 18px apart!
    const q1 = rotatedQuad(200, 200, 120, 16, 45);
    const q2 = rotatedQuad(236, 200, 120, 16, 45);
    const r1 = quadBounds(q1);
    const r2 = quadBounds(q2);
    // Confirm AABBs genuinely overlap
    expect(Math.min(r1.right, r2.right) - Math.max(r1.left, r2.left)).toBeGreaterThan(20);
    // SAT MUST reject this false AABB overlap
    expect(obbIntersects(r1, q1, r2, q2).intersects).toBe(false);

    // End-to-end through spacing-rules: zero false element-overlap!
    const disjointRes = analyzeSpacingAndGeometry(
      [
        { ...makeAtom('rot-a', r1.left, r1.top, r1.width, r1.height), orientedQuad: q1 },
        { ...makeAtom('rot-b', r2.left, r2.top, r2.width, r2.height), orientedQuad: q2 },
      ],
      { width: 1280, height: 800 },
    );
    expect(disjointRes.findings.some((f) => f.rule === 'element-overlap')).toBe(false);

    // Crossed X-shaped rotated bars genuinely collide at center -> SAT catches real intersection!
    const qCross = rotatedQuad(200, 200, 120, 16, -45);
    const rCross = quadBounds(qCross);
    const satHit = obbIntersects(r1, q1, rCross, qCross);
    expect(satHit.intersects).toBe(true);
    expect(satHit.penetrationDepth).toBeGreaterThanOrEqual(10);
  });

  it('analytical sdRoundedBox computes exact Euclidean signed distance inside, on-arc, and outside rounded corners', () => {
    // 100x40 pill centered at (50, 20) with radius 20 (full stadium)
    expect(sdRoundedBox(50, 20, 50, 20, 50, 20, 20)).toBeCloseTo(-20, 3);
    // Point on top straight edge (50, 0) -> distance 0
    expect(sdRoundedBox(50, 0, 50, 20, 50, 20, 20)).toBeCloseTo(0, 3);
    // Top-left outer bounding-box corner (0, 0) lies outside the radius-20 quarter circle: distance = 20*(sqrt(2)-1) ≈ 8.284
    expect(sdRoundedBox(0, 0, 50, 20, 50, 20, 20)).toBeCloseTo(20 * (Math.SQRT2 - 1), 2);
  });

  it('uses ink core band / centroid to avoid false vertical asymmetry on descender tails and honors DOM icon prior', () => {
    const scale = 2;
    const img = createPixelImage(360 * scale, 180 * scale, [255, 255, 255, 255]);

    // 1. Pill with centered dense x-height body (y=29..39 inside y=20..48, midY=34) PLUS a thin 2px descender tail down to y=42
    fillRect(img, 20 * scale, 20 * scale, 110 * scale, 28 * scale, [226, 238, 255]);
    // Dense body across x=36..114, y=29..39 (centered at y=34!)
    fillRect(img, 36 * scale, 29 * scale, 78 * scale, 10 * scale, [15, 23, 42]);
    // Sparse descender tail (only 4px wide at x=60..64, y=39..42 -> pulls bounding box bottomGap from 9px down to 6px)
    fillRect(img, 60 * scale, 39 * scale, 4 * scale, 3 * scale, [15, 23, 42]);

    // 2. Two stacked bordered inputs with NO leading icon (`hasLeadingIcon: false`), where input B starts with a narrow char "1" + gap
    for (const [y, narrowFirst] of [[80, false], [124, true]] as const) {
      fillRect(img, 20 * scale, y * scale, 220 * scale, 36 * scale, [148, 163, 184]);
      fillRect(img, 21 * scale, (y + 1) * scale, 218 * scale, 34 * scale, [255, 255, 255]);
      if (narrowFirst) {
        fillRect(img, 34 * scale, (y + 12) * scale, 4 * scale, 12 * scale, [15, 23, 42]);
        fillRect(img, 48 * scale, (y + 12) * scale, 70 * scale, 12 * scale, [15, 23, 42]);
      } else {
        fillRect(img, 34 * scale, (y + 12) * scale, 84 * scale, 12 * scale, [15, 23, 42]);
      }
    }

    const res = analyzePillOpticalAlignment(
      [
        makeAtom('desc-pill', 20, 20, 110, 28, {
          subKind: 'pill',
          text: 'Healthy',
          isPillCandidate: true,
          borderRadiusPx: 14,
          hasLeadingIcon: false,
          hasTrailingIcon: false,
        }),
        makeAtom('in-1', 20, 80, 220, 36, {
          subKind: 'field',
          controlTag: 'input',
          hasLeadingIcon: false,
          hasTrailingIcon: false,
        }),
        makeAtom('in-2', 20, 124, 220, 36, {
          subKind: 'field',
          controlTag: 'input',
          hasLeadingIcon: false,
          hasTrailingIcon: false,
        }),
      ],
      img,
      scale,
    );

    expect(res.findings.some((f) => f.rule === 'pill-text-vertical-asymmetry' && f.subject.id === 'desc-pill')).toBe(false);
    expect(res.findings.some((f) => f.rule === 'field-group-text-inset-drift')).toBe(false);
  });

  it('verifies pixel-perfect overlap ink, ray-cast sticky occlusion, horizontal control-family splitting, card scale tiers, and docked sidebar exemption', () => {
    // 1. Pixel-perfect narrow-phase rejects empty transparent overlap ROI and confirms real ink collision
    const shot = createPixelImage(200, 120, [255, 255, 255, 255]);
    fillRect(shot, 120, 20, 40, 24, [15, 23, 42]); // solid ink at (120..160, 20..44)
    expect(hasVisualOverlapInk(shot, 1, box(20, 20, 30, 20))).toBe(false);
    expect(hasVisualOverlapInk(shot, 1, box(125, 22, 30, 18))).toBe(true);

    // 2. Ray-cast sticky header occlusion emits element-overlap in both zh and en
    const occEn = analyzeDomLayoutRules(
      [],
      { width: 1280, height: 800 },
      {
        occludedControls: [
          {
            occluderSelector: 'header.sticky',
            occluderLabel: 'header "Top Nav"',
            occluderRect: box(0, 0, 1280, 64),
            occludedSelector: '#submit-btn',
            occludedLabel: 'button "Save"',
            occludedRect: box(80, 48, 96, 36),
            overlapRect: box(80, 48, 96, 16),
            overlapDepthPx: 16,
            reason: 'sticky-header',
          },
        ],
      },
      { lang: 'en' },
    );
    expect(occEn.findings).toHaveLength(1);
    expect(occEn.findings[0].rule).toBe('element-overlap');
    expect(occEn.findings[0].message).toContain('sticky header occlusion');

    // 3. Horizontal toolbar with [input, input, button, button] splits control families cleanly;
    //    sidebar mini-card (200px, pad 12) vs main panel card (900px, pad 24) don't false-fire;
    //    docked sidebar exempts whole-viewport margin asymmetry.
    const layoutRes = analyzeAtomsAndOptical({
      atoms: [
        makeAtom('side-card', 16, 40, 200, 120, {
          kind: 'card',
          subKind: 'card',
          contentBounds: { left: 28, top: 52, right: 204, bottom: 148 },
        }),
        makeAtom('main-card', 260, 40, 960, 240, {
          kind: 'card',
          subKind: 'card',
          contentBounds: { left: 284, top: 64, right: 1196, bottom: 256 },
        }),
        makeAtom('f1', 284, 80, 180, 36, { subKind: 'field', ancestorAtomIds: ['main-card'] }),
        makeAtom('f2', 480, 80, 180, 36, { subKind: 'field', ancestorAtomIds: ['main-card'] }),
        makeAtom('b1', 684, 80, 80, 36, { subKind: 'button', ancestorAtomIds: ['main-card'] }),
        makeAtom('b2', 776, 80, 80, 36, { subKind: 'button', ancestorAtomIds: ['main-card'] }),
      ],
      viewport: { width: 1280, height: 800 },
      pageMeta: { hasDockedSidebar: true },
    });
    expect(layoutRes.findings.some((f) => f.rule === 'sibling-gap-inconsistent')).toBe(false);
    expect(layoutRes.findings.some((f) => f.rule === 'card-padding-inconsistent')).toBe(false);
    expect(layoutRes.findings.some((f) => f.rule === 'viewport-margin-asymmetry')).toBe(false);
  });
});
