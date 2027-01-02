import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyzePillOpticalAlignment as runPillOptical,
  analyzeRailGrid as runRailGrid,
} from '../../src/index.js';
import { computeSharedFrameOpticalOcclusionPlan as planNativeOcclusions } from '../../src/adapters/native-layer-occlusions.js';
import { computeClippedUnionArea, makeBoxRect } from '../../src/core/geometry.js';
import type { VisualAtom } from '../../src/core/types/atom.js';
import type { BoxRect } from '../../src/core/types/bounds.js';
import {
  box,
  makeAtom,
  randInt,
  renderSyntheticPillImage,
  runProperty,
  shrinkArrayCandidates,
} from './harness.js';

const REPO_ROOT = resolve(__dirname, '../..');

function pointInAnyRect(x: number, y: number, rects: readonly BoxRect[]): boolean {
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true;
  }
  return false;
}

describe('L-B.4 Extreme Finite Numbers, Piecewise Monotonicity & Exact Zero-Expansion Union', () => {
  it('terminates quickly in a watchdog-guarded subprocess on extreme finite coordinates while preserving normal detections', () => {
    const script = `
      import {
        analyzeRailGrid,
        analyzeSpacingAndGeometry,
        buildSpatialIndex,
        obbIntersects,
        sdRoundedBox,
      } from './src/index.ts';
      import { computeClippedUnionArea, makeBoxRect } from './src/core/geometry.ts';

      const mk = (id, l, t, w, h, grp = 'normal') => ({
        id,
        kind: 'control',
        subKind: 'button',
        tag: 'button',
        label: id,
        selector: '#' + id,
        regionId: 'main',
        directParentId: grp,
        controlGroupId: grp,
        ancestorAtomIds: [],
        rect: {
          left: l,
          top: t,
          right: l + w,
          bottom: t + h,
          width: w,
          height: h,
          midX: l + w / 2,
          midY: t + h / 2,
        },
      });

      const normals = [
        mk('n1', 60, 60, 120, 36, 'n'),
        mk('n2', 60, 112, 120, 36, 'n'),
        mk('n3', 64, 164, 120, 36, 'n'),
        mk('ov1', 300, 60, 120, 40, 'ov'),
        mk('ov2', 350, 70, 120, 40, 'ov'),
      ];
      const extremes = [
        mk('z0', -0, -0, 0, 0, 'ext-z'),
        mk('e52', 2 ** 52, 2 ** 52, 128, 36, 'ext-52'),
        mk('e53', 2 ** 53, 0, 64, 32, 'ext-53'),
        mk('e20', 1e20, -1e20, 0, 0, 'ext-20'),
        mk('e308', 1e308, -1e308, 0, 0, 'ext-308'),
      ];

      const atoms = [...normals, ...extremes];
      const viewport = { width: 1280, height: 800 };
      const rail = analyzeRailGrid(atoms, viewport);
      const spacing = analyzeSpacingAndGeometry(atoms, viewport, { platform: 'web' });
      const idx = buildSpatialIndex(atoms.map((a, i) => ({
        minX: a.rect.left,
        minY: a.rect.top,
        maxX: a.rect.right,
        maxY: a.rect.bottom,
        orderKey: i,
        value: a.id,
      })));
      const hits = idx.queryRect(50, 50, 500, 300);
      const sd = sdRoundedBox(-0, 1e20, 0, 0, 100, 50, 12);
      const obb = obbIntersects(normals[3].rect, undefined, normals[4].rect, undefined);
      const union = computeClippedUnionArea(
        makeBoxRect(0, 0, 1000, 1000),
        [makeBoxRect(-0, -0, 100, 100), makeBoxRect(50, 50, 150, 150)],
      );

      console.log(JSON.stringify({
        railHasNormal: rail.findings.some((f) => f.rule === 'x-rail-left-drift' && f.subject.id === 'n3'),
        spacingHasOverlap: spacing.findings.some((f) => f.rule === 'element-overlap'),
        hitsCount: hits.length,
        sdFinite: Number.isFinite(sd),
        obbIntersects: obb.intersects,
        union,
      }));
    `;

    const raw = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      timeout: 15_000,
    });
    const parsed = JSON.parse(raw.trim()) as {
      railHasNormal: boolean;
      spacingHasOverlap: boolean;
      hitsCount: number;
      sdFinite: boolean;
      obbIntersects: boolean;
      union: number;
    };
    expect(parsed.railHasNormal).toBe(true);
    expect(parsed.spacingHasOverlap).toBe(true);
    expect(parsed.hitsCount).toBeGreaterThanOrEqual(5);
    expect(parsed.sdFinite).toBe(true);
    expect(parsed.obbIntersects).toBe(true);
    expect(parsed.union).toBe(17500);
  }, 20_000);

  it('exhibits strict piecewise-monotonic transitions across rail alignment and contrast thresholds', () => {
    // 1. Rail X offset d: [0..0.75] aligned (0) -> [2..10] off-rail finding (1) -> [11..20] new-rail (0)
    // (With alignTolerancePx = 0.75, sparse rail maxDiameter = 1.5 so d=2 cleanly leaves the anchor rail)
    const viewport = { width: 1280, height: 800 };
    const deltas = [0, 0.25, 0.5, 0.75, 2.0, 3.0, 5.0, 8.0, 10.0, 11.0, 14.0, 20.0];
    const phases: Array<'aligned' | 'off_rail' | 'new_rail'> = [];

    for (const d of deltas) {
      const atoms: VisualAtom[] = [
        makeAtom('ref-1', 100, 60, 120, 36, { directParentId: 'g', controlGroupId: 'g' }),
        makeAtom('ref-2', 100, 116, 120, 36, { directParentId: 'g', controlGroupId: 'g' }),
        makeAtom('ref-3', 100, 172, 120, 36, { directParentId: 'g', controlGroupId: 'g' }),
        makeAtom('probe', 100 + d, 228, 120, 36, { directParentId: 'g', controlGroupId: 'g' }),
      ];
      const res = runRailGrid(atoms, viewport, {
        alignTolerancePx: 0.75,
        nearMissMinPx: 2,
        xCaptureRadiusPx: 10,
      });
      const hit = res.findings.some(
        (f) => f.rule === 'x-rail-left-drift' && f.subject.id === 'probe',
      );
      if (d <= 0.75) {
        expect(hit).toBe(false);
        phases.push('aligned');
      } else if (d >= 2 && d <= 10) {
        expect(hit).toBe(true);
        phases.push('off_rail');
      } else {
        expect(hit).toBe(false);
        phases.push('new_rail');
      }
    }
    expect(phases).toEqual([
      'aligned',
      'aligned',
      'aligned',
      'aligned',
      'off_rail',
      'off_rail',
      'off_rail',
      'off_rail',
      'off_rail',
      'new_rail',
      'new_rail',
      'new_rail',
    ]);

    // 2. Contrast monotonicity: darkening text luminance on white pill monotonically transitions fail -> pass
    const pillRect = box(30, 30, 140, 40);
    const inkRect = box(50, 41, 100, 18);
    const atom = makeAtom('c-pill', 30, 30, 140, 40, {
      text: 'Action',
      hasDistinctSurface: true,
      borderRadiusPx: 0,
      fontSizePx: 14,
    });
    const grays = [220, 180, 150, 120, 90, 60, 20];
    let seenPass = false;
    let failCount = 0;
    let passCount = 0;
    for (const g of grays) {
      const img = renderSyntheticPillImage({
        widthLogical: 200,
        heightLogical: 100,
        scaleFactor: 2,
        pillRect,
        inkRect,
        bgRgba: [240, 240, 240, 255],
        pillRgba: [255, 255, 255, 255],
        inkRgba: [g, g, g, 255],
      });
      const res = runPillOptical([atom], img, 2, 'px');
      const failed = res.findings.some((f) => f.rule === 'low-contrast-text');
      if (failed) {
        expect(seenPass).toBe(false); // once passed, darker text must never regress to failing
        failCount++;
      } else {
        seenPass = true;
        passCount++;
      }
    }
    expect(failCount).toBeGreaterThan(0);
    expect(passCount).toBeGreaterThan(0);
  });

  it('guarantees zero-expansion exact union containment for mergeAlignedBandRects & computeClippedUnionArea across grid points', () => {
    const viewport = { width: 120, height: 120 };
    const unitRect = (x: number, y: number, w: number, h: number) => makeBoxRect(x, y, x + w, y + h);

    // Deterministic L-shape, staircase, and split-gap stress fixtures + PRNG grid cases
    runProperty({
      name: 'merge-aligned-band-zero-expansion',
      seed: 55123,
      trials: 40,
      generate: (rng, trial) => {
        if (trial === 0) {
          // L-shape + separated island (naive bounding box would falsely bridge the corner!)
          return [unitRect(10, 10, 20, 20), unitRect(30, 10, 20, 20), unitRect(10, 30, 20, 20), unitRect(70, 70, 20, 20)];
        }
        if (trial === 1) {
          // Staircase diagonals touching only at corners
          return [unitRect(0, 0, 20, 20), unitRect(20, 20, 20, 20), unitRect(40, 40, 20, 20)];
        }
        const count = randInt(rng, 2, 10);
        const rects: BoxRect[] = [];
        for (let i = 0; i < count; i++) {
          const x = randInt(rng, 0, 5) * 20;
          const y = randInt(rng, 0, 5) * 20;
          const w = randInt(rng, 1, 2) * 20;
          const h = randInt(rng, 1, 2) * 20;
          rects.push(unitRect(x, y, Math.min(w, 120 - x), Math.min(h, 120 - y)));
        }
        return rects;
      },
      check: (rects) => {
        // Drive mergeAlignedBandRects via computeSharedFrameOpticalOcclusionPlan (node 1 has backdropRects)
        const plan = planNativeOcclusions(
          [
            { parentLayerIndex: null, role: 'base', atoms: [] },
            { parentLayerIndex: 0, role: 'embedded', backdropRects: rects, atoms: [] },
          ],
          viewport,
          true,
        );
        const outRects = plan.occlusionsByLayer[0] ?? [];
        if (rects.length > 0 && outRects.length === 0) return 'empty output for non-empty rects';

        // Exact discrete cell-center containment equivalence on 10px grid (all coords are multiples of 20)
        let exactCellCount = 0;
        for (let y = 5; y < 120; y += 10) {
          for (let x = 5; x < 120; x += 10) {
            const inInput = pointInAnyRect(x, y, rects);
            const inOutput = pointInAnyRect(x, y, outRects);
            if (inInput !== inOutput) {
              return `point (${x},${y}) mismatch: inInput=${inInput}, inOutput=${inOutput}`;
            }
            if (inInput) exactCellCount++;
          }
        }
        const expectedArea = exactCellCount * 100;
        const computedArea = computeClippedUnionArea(makeBoxRect(0, 0, 120, 120), outRects);
        if (Math.abs(computedArea - expectedArea) > 1e-6) {
          return `union area mismatch: computed=${computedArea}, expected=${expectedArea}`;
        }
        return null;
      },
      shrink: (rects) => shrinkArrayCandidates(rects, 2),
      summarize: (rects) => rects.map((r) => [r.left, r.top, r.right, r.bottom]),
    });
  });
});
