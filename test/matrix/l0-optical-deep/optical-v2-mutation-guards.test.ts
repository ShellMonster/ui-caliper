import { describe, expect, it } from 'vitest';
import {
  sanitizeBorderlessNavLinkInkRect,
} from '../../../src/core/optical/v2/action-text.js';
import { apcaContrastLc } from '../../../src/core/optical/v2/apca.js';
import {
  HALO_ANNULUS_MAX_PX,
  HALO_ANNULUS_MIN_PX,
  measureHaloAnnulusContrast,
  MIN_HALO_BIN_COHESION,
} from '../../../src/core/optical/v2/halo.js';
import { createColumnVerticalEnclosureIndex } from '../../../src/core/optical/v2/halo-column-index.js';
import { measureIconVisualCentroid } from '../../../src/core/optical/v2/icon-centroid.js';
import { createPixelImage } from '../../../src/core/png-codec.js';
import { makeOpticalControlAtom, rectOf } from './_helpers.js';

function paintRect(
  img: ReturnType<typeof createPixelImage>,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgb: readonly [number, number, number],
): void {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
      const idx = (y * img.width + x) * 4;
      img.data[idx] = rgb[0];
      img.data[idx + 1] = rgb[1];
      img.data[idx + 2] = rgb[2];
      img.data[idx + 3] = 255;
    }
  }
}

describe('L0 optical-deep (v2): strict boundary & mutation-killer guards', () => {
  it('locks APCA soft-clamp boundary, Halo annulus max radius, cohesion 0.50 knife-edge & excludeMasks', () => {
    expect(HALO_ANNULUS_MIN_PX).toBe(2);
    expect(HALO_ANNULUS_MAX_PX).toBe(4);
    expect(MIN_HALO_BIN_COHESION).toBe(0.5);

    // APCA exact black vs near-black (checks softClampBlack y<=0 & DELTA_Y_MIN boundaries)
    expect(apcaContrastLc([0, 0, 0], [0, 0, 0])).toBe(0);
    expect(apcaContrastLc([0, 0, 0], [255, 255, 255])).toBeCloseTo(106.04, 1);
    expect(apcaContrastLc([255, 255, 255], [0, 0, 0])).toBeCloseTo(-107.88, 1);

    // Halo excludeMasks: high-contrast black ink sits inside an excluded mask -> MUST return null!
    const maskImg = createPixelImage(160, 80, [255, 255, 255, 255]);
    paintRect(maskImg, 40, 30, 80, 16, [10, 10, 10]);
    const unmasked = measureHaloAnnulusContrast(maskImg, rectOf(36, 26, 88, 24), 1);
    expect(unmasked).not.toBeNull();
    const maskedOut = measureHaloAnnulusContrast(maskImg, rectOf(36, 26, 88, 24), 1, {
      excludeMasks: [{ x0: 40, y0: 30, x1: 120, y1: 46 }],
    });
    expect(maskedOut).toBeNull();
    // Exact half-open boundary of excludeMask: mask [40..119) leaves x=120 unmasked;
    // shifting `x < m.x1` to `<=` or `x >= m.x0` to `>` leaks/blocks the single edge column!
    const singleBarImg = createPixelImage(120, 80, [255, 255, 255, 255]);
    paintRect(singleBarImg, 50, 30, 1, 16, [10, 10, 10]);
    const edgeKept = measureHaloAnnulusContrast(singleBarImg, rectOf(46, 26, 20, 24), 1, {
      excludeMasks: [{ x0: 40, y0: 30, x1: 50, y1: 46 }],
    });
    expect(edgeKept).not.toBeNull();
    const edgeBlocked = measureHaloAnnulusContrast(singleBarImg, rectOf(46, 26, 20, 24), 1, {
      excludeMasks: [{ x0: 50, y0: 30, x1: 51, y1: 46 }],
    });
    expect(edgeBlocked).toBeNull();

    // Halo annulus outer radius = 4px vs 3px/5px:
    // White bg with thin horizontal text bar at y=40; dark strip at y=36 (dy=-4) and y=44 (dy=+4).
    // If rMax shrinks to 3, annulus misses y=36/44 (stays pure white); if rMax grows to 5,
    // a contrasting stripe at y=35/45 shifts annulusBgRgb!
    const radImg = createPixelImage(160, 90, [255, 255, 255, 255]);
    paintRect(radImg, 20, 40, 120, 2, [10, 10, 10]); // glyph bar
    paintRect(radImg, 20, 36, 120, 1, [140, 140, 140]); // exact distance 4 above
    paintRect(radImg, 20, 45, 120, 1, [140, 140, 140]); // exact distance 4 below
    const radDefault = measureHaloAnnulusContrast(radImg, rectOf(20, 39, 120, 4), 1, {
      foregroundRgb: [10, 10, 10],
      distantBg: [255, 255, 255],
    });
    expect(radDefault).not.toBeNull();
    expect(radDefault!.totalAnnulusSamples).toBeGreaterThan(200);
    // Explicit rMax=3 has strictly fewer annulus samples than default rMax=4
    const radR3 = measureHaloAnnulusContrast(radImg, rectOf(20, 39, 120, 4), 1, {
      annulusOuterPx: 3,
      foregroundRgb: [10, 10, 10],
      distantBg: [255, 255, 255],
    });
    expect(radR3).not.toBeNull();
    expect(radDefault!.totalAnnulusSamples).toBeGreaterThan(radR3!.totalAnnulusSamples);
  });

  it('locks halo-column-index CORE_TOL=32 (1024), HALO_MATCH_TOL=40 (1600) & MAX_NODE_DISTINCT_COLORS=4 knife-edges', () => {
    // 1. CORE_TOL_SQ = 1024 (rgbDist <= 32 stays inside core; >= 33 stops boundary!)
    //    HALO_MATCH_TOL_SQ = 1600 (rgbDist <= 40 matches halo -> 'enclosed'; >= 41 -> 'not-enclosed')
    const buildColumn = (coreDrift: number, haloDrift: number) => {
      const img = createPixelImage(16, 40, [255, 255, 255, 255]);
      for (let y = 0; y < 40; y++) {
        const idx = (y * 16 + 8) * 4;
        if (y === 6 || y === 34) {
          // Top & bottom halo boundary pixels at distance `haloDrift` from [10, 10, 10] along R
          img.data[idx] = 10 + haloDrift;
          img.data[idx + 1] = 10;
          img.data[idx + 2] = 10;
        } else if (y > 6 && y < 34) {
          // Interior core pixels at distance `coreDrift` from [250, 250, 250] along R
          img.data[idx] = 250 - (y === 20 ? 0 : coreDrift);
          img.data[idx + 1] = 250;
          img.data[idx + 2] = 250;
        }
        img.data[idx + 3] = 255;
      }
      return img;
    };

    // Core drift 32 (<= 32): reaches halo at y=6 and y=34 -> 'enclosed'
    const c32 = createColumnVerticalEnclosureIndex(buildColumn(32, 0), 0, 16, 0, 40);
    expect(c32(8, 20, [250, 250, 250], [10, 10, 10])).toBe('enclosed');
    // Core drift 33 (> 32): stops inside interior at [217,250,250] (not halo) -> 'not-enclosed'
    const c33 = createColumnVerticalEnclosureIndex(buildColumn(33, 0), 0, 16, 0, 40);
    expect(c33(8, 20, [250, 250, 250], [10, 10, 10])).toBe('not-enclosed');

    // Halo match drift 40 (<= 40): matches halo -> 'enclosed'
    const h40 = createColumnVerticalEnclosureIndex(buildColumn(0, 40), 0, 16, 0, 40);
    expect(h40(8, 20, [250, 250, 250], [10, 10, 10])).toBe('enclosed');
    // Halo match drift 41 (> 40): fails halo match -> 'not-enclosed'
    const h41 = createColumnVerticalEnclosureIndex(buildColumn(0, 41), 0, 16, 0, 40);
    expect(h41(8, 20, [250, 250, 250], [10, 10, 10])).toBe('not-enclosed');

    // 2. 4 distinct colors within core tolerance -> pruned in O(log H) visits without descending all leaves!
    const col4 = createPixelImage(16, 64, [250, 250, 250, 255]);
    const fourShades: readonly (readonly [number, number, number])[] = [
      [250, 250, 250],
      [230, 250, 250],
      [250, 230, 250],
      [250, 250, 230],
    ];
    for (let y = 0; y < 64; y++) {
      const idx = (y * 16 + 8) * 4;
      const c = y === 2 || y === 61 ? ([10, 10, 10] as const) : fourShades[y % 4];
      col4.data[idx] = c[0];
      col4.data[idx + 1] = c[1];
      col4.data[idx + 2] = c[2];
      col4.data[idx + 3] = 255;
    }
    let visits4 = 0;
    const enc4 = createColumnVerticalEnclosureIndex(col4, 0, 16, 0, 64, () => {
      visits4++;
    });
    expect(enc4(8, 32, [250, 250, 250], [10, 10, 10])).toBe('enclosed');
    expect(visits4).toBeLessThan(24);
  });

  it('locks sanitizeBorderlessNavLinkInkRect single-char/fontSize=0 boundaries & measureIconVisualCentroid bounds', () => {
    // 1. sanitizeBorderlessNavLinkInkRect: single-char textLen=1 uses 0.6*fontSize vs textLen=2 uses 0.9*fontSize
    const nav1 = makeOpticalControlAtom('nav-1ch', rectOf(10, 10, 40, 24), {
      subKind: 'nav-link',
      hasDistinctSurface: false,
      text: 'X',
      fontSizePx: 20,
      textLineRects: [rectOf(14, 14, 20, 16)],
    });
    // textLen=1 -> minExpectedW = max(8, 20*0.6=12) = 12; width=13 >= 12 -> NOT collapsed!
    expect(sanitizeBorderlessNavLinkInkRect(nav1, rectOf(14, 14, 13, 14)).collapsedFallbackApplied).toBe(false);
    // textLen=2 -> minExpectedW = max(8, 20*0.9=18) = 18; width=13 < 18 -> COLLAPSED!
    const nav2 = { ...nav1, text: 'OK', label: 'link "OK"' };
    expect(sanitizeBorderlessNavLinkInkRect(nav2, rectOf(14, 14, 13, 14)).collapsedFallbackApplied).toBe(true);
    // Exact boundary width === minExpectedW (18) -> NOT collapsed (`<` vs `<=` knife-edge!)
    expect(sanitizeBorderlessNavLinkInkRect(nav2, rectOf(14, 14, 18, 14)).collapsedFallbackApplied).toBe(false);
    // fontSizePx=0 falls back to 14px -> minExpectedW = max(8, 14*0.9=12.6)
    const nav0 = { ...nav2, fontSizePx: 0 };
    expect(sanitizeBorderlessNavLinkInkRect(nav0, rectOf(14, 14, 10, 14)).collapsedFallbackApplied).toBe(true);

    // 2. measureIconVisualCentroid scaleFactor upper bound (10 valid vs 10.1 RangeError) & w<6/h<6 null guard
    const icImg = createPixelImage(160, 160, [20, 25, 35, 255]);
    paintRect(icImg, 75, 75, 50, 50, [255, 255, 255]);
    expect(measureIconVisualCentroid(icImg, rectOf(5, 5, 10, 10), 10)).not.toBeNull();
    expect(() => measureIconVisualCentroid(icImg, rectOf(5, 5, 10, 10), 10.1)).toThrow(RangeError);
    // Tiny 5x5 container (< 6px) MUST return null
    const tinyImg = createPixelImage(40, 40, [20, 25, 35, 255]);
    paintRect(tinyImg, 11, 11, 3, 3, [255, 255, 255]);
    expect(measureIconVisualCentroid(tinyImg, rectOf(10, 10, 5, 5), 1)).toBeNull();

    // Non-uniform outer page with bright top/left canvas outside container so estimateContainerBg
    // must sample inside container bounds (kills sign-flip mutants on x1-1-inset / y1-1-inset!)
    const rimImg = createPixelImage(160, 160, [245, 245, 245, 255]);
    paintRect(rimImg, 60, 60, 60, 60, [15, 23, 42]);
    paintRect(rimImg, 78, 78, 24, 24, [255, 255, 255]);
    const rimM = measureIconVisualCentroid(rimImg, rectOf(60, 60, 60, 60), 1);
    expect(rimM).not.toBeNull();
    expect(Math.abs(rimM!.visualOffset.x)).toBeLessThan(0.5);
    expect(Math.abs(rimM!.visualOffset.y)).toBeLessThan(0.5);
  });
});
