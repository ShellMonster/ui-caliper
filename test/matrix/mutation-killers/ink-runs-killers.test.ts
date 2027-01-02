import { describe, expect, it } from 'vitest';
import { extractAndSeparateInkRuns } from '../../../src/core/optical/ink-runs.js';
import type { PillContourBounds } from '../../../src/core/optical/contour.js';
import type { Rgb } from '../../../src/core/optical/primitives.js';
import type { PillWallInfo } from '../../../src/core/optical/wall.js';
import type { PixelImage } from '../../../src/core/png-codec.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';

const BG: Rgb = [255, 255, 255];
const DARK: Rgb = [20, 20, 20];

function makeImg(width: number, height: number, bg: Rgb = BG): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = bg[0];
    data[i * 4 + 1] = bg[1];
    data[i * 4 + 2] = bg[2];
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

function paintRect(img: PixelImage, x: number, y: number, w: number, h: number, rgb: Rgb): void {
  for (let yy = y; yy < y + h; yy++) {
    for (let xx = x; xx < x + w; xx++) {
      if (xx < 0 || yy < 0 || xx >= img.width || yy >= img.height) continue;
      const idx = (yy * img.width + xx) * 4;
      img.data[idx] = rgb[0];
      img.data[idx + 1] = rgb[1];
      img.data[idx + 2] = rgb[2];
      img.data[idx + 3] = 255;
    }
  }
}

function paintSparseRect(
  img: PixelImage,
  x: number,
  y: number,
  w: number,
  h: number,
  rgb: Rgb,
  targetPixels: number,
): void {
  // Always paint border corners so bounding box is exact (x..x+w-1, y..y+h-1), then fill up to targetPixels.
  const coords: Array<[number, number]> = [
    [x, y],
    [x + w - 1, y],
    [x, y + h - 1],
    [x + w - 1, y + h - 1],
  ];
  const seen = new Set<string>(coords.map(([cx, cy]) => `${cx},${cy}`));
  for (let yy = y; yy < y + h && coords.length < targetPixels; yy++) {
    for (let xx = x; xx < x + w && coords.length < targetPixels; xx++) {
      const k = `${xx},${yy}`;
      if (!seen.has(k)) {
        seen.add(k);
        coords.push([xx, yy]);
      }
    }
  }
  for (const [cx, cy] of coords) {
    paintRect(img, cx, cy, 1, 1, rgb);
  }
}

function makeEnv(
  width: number,
  height: number,
  overrides: {
    atom?: Partial<VisualAtom>;
    wall?: Partial<PillWallInfo>;
    radius?: number;
  } = {},
) {
  const atom: VisualAtom = {
    id: 'BTN-1',
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    selector: '#btn',
    label: 'Action',
    text: 'Action',
    rect: { left: 0, top: 0, right: width, bottom: height, width, height, midX: width / 2, midY: height / 2 },
    regionId: 'main',
    ancestorAtomIds: [],
    ...overrides.atom,
  };
  const wall: PillWallInfo = {
    outerBg: [BG[0], BG[1], BG[2]],
    pillBg: [BG[0], BG[1], BG[2]],
    bgUniformSolid: true,
    hasDistinctSurface: true,
    pillLeftPx: 0,
    pillTopPx: 0,
    pillRightPx: width,
    pillBottomPx: height,
    pillW: width,
    pillH: height,
    borderInset: 0,
    borderTopPx: 0,
    borderBotPx: 0,
    borderLeftPx: 0,
    borderRightPx: 0,
    aaPad: 0,
    hInsetLeft: 0,
    hInsetRight: 0,
    scanLeft: 0,
    scanRight: width,
    scanTop: 0,
    scanBottom: height,
    scanW: width,
    scanH: height,
    badgeMasks: [],
    hasBadgeMasks: false,
    ...overrides.wall,
  };
  const contour: PillContourBounds = {
    rowSafeLeft: new Int32Array(wall.scanH).fill(wall.scanLeft),
    rowSafeRight: new Int32Array(wall.scanH).fill(wall.scanLeft + wall.scanW),
    effectiveRadiusPx: overrides.radius ?? 0,
    pillCenterXPx: (wall.pillLeftPx + wall.pillRightPx) / 2,
    pillCenterYPx: (wall.pillTopPx + wall.pillBottomPx) / 2,
    pillHalfWPx: wall.pillW / 2,
    pillHalfHPx: wall.pillH / 2,
  };
  return { atom, wall, contour };
}

describe('mutation killers: optical/ink-runs.ts', () => {
  it('handles empty canvas, badge masks, low-contrast fallback boundary (6px & dist=8), and tightGap/wordGap merging', () => {
    const empty = makeImg(100, 40);
    const env = makeEnv(100, 40);
    expect(extractAndSeparateInkRuns(env.atom, empty, 1, env.wall, env.contour, 18)).toBeNull();

    // Badge mask completely covers the ink -> returns null (kills L82, L183)
    const maskedImg = makeImg(100, 40);
    paintRect(maskedImg, 20, 12, 30, 14, DARK);
    const maskedEnv = makeEnv(100, 40, {
      wall: { hasBadgeMasks: true, badgeMasks: [{ x0: 18, y0: 10, x1: 54, y1: 28 }] },
    });
    expect(extractAndSeparateInkRuns(maskedEnv.atom, maskedImg, 1, maskedEnv.wall, maskedEnv.contour, 18)).toBeNull();

    // Low-contrast fallback: dist exactly 8 ([247, 255, 255]), count=6 succeeds, count=5 returns null (kills L88, L117, L129, L135)
    const lowColor: Rgb = [247, 255, 255]; // dist = 8 exact
    const lowOk = makeImg(100, 40);
    paintRect(lowOk, 20, 18, 6, 1, lowColor);
    const resLowOk = extractAndSeparateInkRuns(env.atom, lowOk, 1, env.wall, env.contour, 18);
    expect(resLowOk).not.toBeNull();
    expect(resLowOk!.geomInkThreshold).toBe(8);

    const lowShort = makeImg(100, 40);
    paintRect(lowShort, 20, 18, 5, 1, lowColor);
    expect(extractAndSeparateInkRuns(env.atom, lowShort, 1, env.wall, env.contour, 18)).toBeNull();

    // Empty text must NOT trigger low-contrast fallback (kills L129)
    const blankTextEnv = makeEnv(100, 40, { atom: { text: '   ' } });
    expect(extractAndSeparateInkRuns(blankTextEnv.atom, lowOk, 1, blankTextEnv.wall, blankTextEnv.contour, 18)).toBeNull();

    // tightGap (s=1 -> 2) and wordGap (s=1 -> 3):
    // gap=3 between 2 runs stays 1 group; gap=4 splits into 2 groups (kills L210, L236)
    const gap3 = makeImg(120, 40);
    paintRect(gap3, 10, 12, 20, 16, DARK); // cols 10..29 (end=30)
    paintRect(gap3, 33, 12, 30, 16, DARK); // cols 33..62 (start - prev.end = 3 === wordGap)
    const resGap3 = extractAndSeparateInkRuns(env.atom, gap3, 1, env.wall, env.contour, 18);
    expect(resGap3).not.toBeNull();
    expect(resGap3!.textRuns).toHaveLength(1);

    const gap4 = makeImg(120, 40);
    paintRect(gap4, 10, 12, 20, 16, DARK); // end=30
    paintRect(gap4, 34, 12, 30, 16, DARK); // start=34 (gap=4 > wordGap=3)
    const resGap4 = extractAndSeparateInkRuns(env.atom, gap4, 1, env.wall, env.contour, 18);
    expect(resGap4).not.toBeNull();
    expect(resGap4!.leadingIconRun).not.toBeNull();
    expect(resGap4!.textRuns).toHaveLength(1);
  });

  it('enforces isLikelyIconRun aspect (0.65..1.45), maxIconWidth, corner-wall, arc-band, and iconTextHint boundaries', () => {
    // Aspect lower bound 0.65: rw=13, rh=20 (0.65 exact -> icon); rw=12, rh=20 (0.60 -> NOT icon)
    const testAspect = (rw: number, rh: number, atomOverrides: Partial<VisualAtom> = {}) => {
      const img = makeImg(160, 40);
      paintRect(img, 10, 10, rw, rh, DARK);
      paintRect(img, 10 + rw + 8, 12, 60, 16, DARK);
      const env = makeEnv(160, 40, { atom: atomOverrides });
      return extractAndSeparateInkRuns(env.atom, img, 1, env.wall, env.contour, 18)!;
    };
    expect(testAspect(13, 20).leadingIconRun).not.toBeNull();
    expect(testAspect(12, 20).leadingIconRun).toBeNull();
    // Aspect upper bound 1.45: rw=29, rh=20 (1.45 exact -> icon); rw=30, rh=20 (1.50 -> NOT icon)
    expect(testAspect(29, 20).leadingIconRun).not.toBeNull();
    expect(testAspect(30, 20).leadingIconRun).toBeNull();
    // maxIconWidth: pillH=40 -> 0.95*40=38 (rw=38, rh=30 -> aspect=1.27 -> icon; rw=39 -> NOT icon)
    expect(testAspect(38, 30).leadingIconRun).not.toBeNull();
    expect(testAspect(39, 30).leadingIconRun).toBeNull();

    // Corner-wall filter (L271, L273, L274): pillH=40 -> cornerWallTol=3, 0.55*40=22.
    // Top-left corner touching within 3px with rh=21 (<22) -> rejected; at offset 4 -> accepted; at rh=22 -> accepted!
    const makeCorner = (x: number, y: number, w: number, h: number, side: 'left' | 'right') => {
      const img = makeImg(140, 40);
      if (side === 'left') {
        paintRect(img, x, y, w, h, DARK);
        paintRect(img, 40, 12, 50, 16, DARK);
      } else {
        paintRect(img, 20, 12, 50, 16, DARK);
        paintRect(img, x, y, w, h, DARK);
      }
      const env = makeEnv(140, 40);
      return extractAndSeparateInkRuns(env.atom, img, 1, env.wall, env.contour, 18)!;
    };
    expect(makeCorner(3, 3, 18, 20, 'left').leadingIconRun).toBeNull();
    expect(makeCorner(4, 3, 18, 20, 'left').leadingIconRun).not.toBeNull();
    expect(makeCorner(3, 4, 18, 20, 'left').leadingIconRun).not.toBeNull();
    expect(makeCorner(3, 3, 22, 22, 'left').leadingIconRun).not.toBeNull(); // rh=22 === 0.55*40
    // Bottom-right corner touching within 3px: right=137 (140-137=3), bottom=37 (40-37=3)
    expect(makeCorner(119, 17, 18, 20, 'right').trailingIconRun).toBeNull();
    expect(makeCorner(118, 17, 18, 20, 'right').trailingIconRun).not.toBeNull();
    expect(makeCorner(119, 16, 18, 20, 'right').trailingIconRun).not.toBeNull();

    // Arc-band filter (L277, L280-289): effectiveRadiusPx=16, pillH=40, rh=10 (<22).
    // Top-left quadrant: arcCx=16, arcCy=16, arcBandInner = 16 - 3.5 = 12.5.
    // Place 10x10 icon at x=4, y=4 -> center (9,9) -> dist = hypot(-7,-7) = 9.9 < 12.5 (accepted);
    // Place 8x8 icon at x=4, y=2 -> wait touchesVertWall<=3; use effectiveRadiusPx=20 -> arcCx=20, arcCy=20, arcBandInner=20-3.6=16.4:
    // icon 6x6 at x=4,y=4 -> center (7,7) -> dist=hypot(13,13)=18.38 >= 16.4 -> rejected!
    // Bottom-right with radius=20: arcCx=120, arcCy=20, icon 6x6 at x=130,y=30 -> center (133,33) -> dist=18.38 >= 16.4 -> rejected!
    // Arc-band filter with NON-ZERO pillLeftPx=40, pillTopPx=40 (kills sign flips on L280-286!)
    // Also place a centered icon at x=65 (dist from left=25 >= radius=20) to verify sign flip doesn't misclassify it into left quad!
    const arcEnv = makeEnv(140, 40, {
      radius: 20,
      wall: { pillLeftPx: 40, pillTopPx: 40, pillRightPx: 180, pillBottomPx: 80, scanLeft: 40, scanTop: 40, scanW: 140, scanH: 40 },
    });
    const arcLeftReject = makeImg(220, 120);
    paintRect(arcLeftReject, 44, 44, 6, 6, DARK); // top-left arc corner -> rejected!
    paintRect(arcLeftReject, 80, 52, 60, 16, DARK);
    expect(extractAndSeparateInkRuns(arcEnv.atom, arcLeftReject, 1, arcEnv.wall, arcEnv.contour, 18)!.leadingIconRun).toBeNull();

    const arcRightReject = makeImg(220, 120);
    paintRect(arcRightReject, 60, 52, 60, 16, DARK);
    paintRect(arcRightReject, 170, 70, 6, 6, DARK); // bottom-right arc corner -> rejected!
    expect(extractAndSeparateInkRuns(arcEnv.atom, arcRightReject, 1, arcEnv.wall, arcEnv.contour, 18)!.trailingIconRun).toBeNull();

    const arcCenterAccept = makeImg(220, 120);
    // y=52, h=12 -> centerY=58 (58-40=18 < radius=20 -> inTopQuad=true!), centerX=68 (68-40=28 >= 20 -> inLeftQuad=false, unless L280 flips sign!)
    paintRect(arcCenterAccept, 62, 52, 12, 12, DARK);
    paintRect(arcCenterAccept, 84, 52, 60, 16, DARK);
    expect(extractAndSeparateInkRuns(arcEnv.atom, arcCenterAccept, 1, arcEnv.wall, arcEnv.contour, 18)!.leadingIconRun).not.toBeNull();

    // Exact effectiveRadiusPx = 4 boundary (L277): radius=4, 1x1? No, radius=4 -> arcBandInner=0.5, center inside quad [0..4, 0..4] touches wall.
    // Instead, check iconTextHint exact boundaries (L295, L297): hint.left=20, hint.right=32 -> hintL=16, hintR=36.
    const hintBox = { left: 20, top: 10, right: 32, bottom: 26, width: 12, height: 16, midX: 26, midY: 18 };
    const hintOkL = makeImg(140, 40);
    paintRect(hintOkL, 4, 12, 12, 16, DARK); // runRightPx = 16 === hintL -> accepted
    paintRect(hintOkL, 50, 12, 50, 16, DARK);
    const hintEnv = makeEnv(140, 40, { atom: { iconTextHint: { icon: hintBox, text: hintBox, textColor: DARK } } });
    expect(extractAndSeparateInkRuns(hintEnv.atom, hintOkL, 1, hintEnv.wall, hintEnv.contour, 18)!.leadingIconRun).not.toBeNull();

    const hintOutL = makeImg(140, 40);
    paintRect(hintOutL, 4, 12, 11, 16, DARK); // runRightPx = 15 < hintL -> rejected
    paintRect(hintOutL, 50, 12, 50, 16, DARK);
    expect(extractAndSeparateInkRuns(hintEnv.atom, hintOutL, 1, hintEnv.wall, hintEnv.contour, 18)!.leadingIconRun).toBeNull();

    const hintOkR = makeImg(140, 40);
    paintRect(hintOkR, 36, 12, 12, 16, DARK); // runLeftPx = 36 === hintR -> accepted
    paintRect(hintOkR, 60, 12, 50, 16, DARK);
    expect(extractAndSeparateInkRuns(hintEnv.atom, hintOkR, 1, hintEnv.wall, hintEnv.contour, 18)!.leadingIconRun).not.toBeNull();

    const hintOutR = makeImg(140, 40);
    paintRect(hintOutR, 37, 12, 12, 16, DARK); // runLeftPx = 37 > hintR -> rejected
    paintRect(hintOutR, 60, 12, 50, 16, DARK);
    expect(extractAndSeparateInkRuns(hintEnv.atom, hintOutR, 1, hintEnv.wall, hintEnv.contour, 18)!.leadingIconRun).toBeNull();
  });

  it('enforces fillDensity (0.55), baseline/center/peerW boundaries (L311-317), dual icon split (L330-343), and tightRun split (L362-365)', () => {
    const env = makeEnv(160, 40);
    // Centered icon 20x20 (area=400), peerW=20 (=1.0*rw -> >=0.85, <1.25), same centerY (no distinct baseline):
    // fillDensity=220/400=0.55 exact -> icon; fillDensity=210/400=0.525 (<0.55, >0.495) -> NOT icon! (kills L311 x3)
    const densOk = makeImg(160, 40);
    paintSparseRect(densOk, 10, 10, 20, 20, DARK, 220);
    paintRect(densOk, 40, 10, 20, 20, DARK);
    expect(extractAndSeparateInkRuns(env.atom, densOk, 1, env.wall, env.contour, 18)!.leadingIconRun).not.toBeNull();

    const densLow = makeImg(160, 40);
    paintSparseRect(densLow, 10, 10, 20, 20, DARK, 210);
    paintRect(densLow, 40, 10, 20, 20, DARK);
    expect(extractAndSeparateInkRuns(env.atom, densLow, 1, env.wall, env.contour, 18)!.leadingIconRun).toBeNull();

    // hasDistinctBaseline exact 1.0px: low-density icon centerY=20, peer centerY=21 (diff=1.0), peerW=17 (=0.85*20 exact) -> icon! (kills L312, L315)
    const baseOk = makeImg(160, 40);
    paintSparseRect(baseOk, 10, 10, 20, 20, DARK, 80); // centerY = 20
    paintRect(baseOk, 40, 11, 17, 20, DARK); // centerY = 21, peerW = 17 = 0.85*20
    expect(extractAndSeparateInkRuns(env.atom, baseOk, 1, env.wall, env.contour, 18)!.leadingIconRun).not.toBeNull();

    // isCenteredIcon exact 1.5px and peerW exact 1.25*rw: pillCenterY=20, icon 20x19 at y=12 -> centerY=21.5 (diff=1.5), peer same centerY, peerW=25 (=1.25*20)
    const centOk = makeImg(160, 40);
    paintSparseRect(centOk, 10, 12, 20, 19, DARK, 80); // minY=12, maxY=30 -> centerY=(12+31)/2=21.5
    paintRect(centOk, 40, 12, 25, 19, DARK);
    expect(extractAndSeparateInkRuns(env.atom, centOk, 1, env.wall, env.contour, 18)!.leadingIconRun).not.toBeNull();

    // Dual icon split: [leadIcon, text, trailIcon] -> both leadingIconRun and trailingIconRun populated (kills L330, L334, L343 x3)
    const dual = makeImg(180, 40);
    paintRect(dual, 10, 10, 18, 18, DARK);
    paintRect(dual, 40, 12, 70, 16, DARK);
    paintRect(dual, 125, 10, 18, 18, DARK);
    const resDual = extractAndSeparateInkRuns(env.atom, dual, 1, env.wall, env.contour, 18)!;
    expect(resDual.leadingIconRun).not.toBeNull();
    expect(resDual.trailingIconRun).not.toBeNull();
    expect(resDual.textRuns).toHaveLength(1);

    // Single group split via tightRuns (gap=3 <= wordGap=3, > tightGap=2) when firstHeight > fontSizePx (kills L362, L365)
    const tightSplit = makeImg(160, 40);
    paintRect(tightSplit, 10, 10, 20, 20, DARK); // end=30, height=20
    paintRect(tightSplit, 33, 12, 50, 16, DARK); // start=33 (gap=3)
    const envFont = makeEnv(160, 40, { atom: { fontSizePx: 14 } });
    const resTight = extractAndSeparateInkRuns(envFont.atom, tightSplit, 1, envFont.wall, envFont.contour, 18)!;
    expect(resTight.leadingIconRun).not.toBeNull();
    expect(resTight.textRuns).toHaveLength(1);
  });

  it('exercises M9 mixed-contrast recovery: leading-only, trailing-only, dual-icon, refined-text, and tryRecover rejection boundaries', () => {
    // High-contrast icon: [0, 0, 0] -> dist = 441.67 -> geomInkThreshold = min(60, 442*0.28) = 60.
    // Low-contrast text: [230, 230, 230] -> dist = 43.3 (below 60, above inkDiffThreshold=18) -> zThresh = max(18, 43*0.28=12) = 18!
    const HIGH: Rgb = [0, 0, 0];
    const LOW: Rgb = [230, 230, 230];
    const env = makeEnv(200, 40);

    // Leading-only M9 (onlyRun.end = 90 === 200*0.45 exact -> kills L420)
    const m9Lead = makeImg(200, 40);
    paintRect(m9Lead, 70, 10, 20, 20, HIGH); // end=90 === 200*0.45
    paintRect(m9Lead, 100, 12, 50, 16, LOW);
    const resM9L = extractAndSeparateInkRuns(env.atom, m9Lead, 1, env.wall, env.contour, 18)!;
    expect(resM9L.leadingIconRun).not.toBeNull();
    expect(resM9L.textGeomThreshold).toBeLessThan(resM9L.geomInkThreshold);

    // Trailing-only M9 (scanW=160 -> 160*0.55 = 88 exact in IEEE-754! onlyRun.start=88 -> kills L429, L430)
    const env160 = makeEnv(160, 40);
    const m9Trail = makeImg(160, 40);
    paintRect(m9Trail, 20, 12, 50, 16, LOW);
    paintRect(m9Trail, 88, 10, 20, 20, HIGH); // start=88 === 160*0.55 exact
    const resM9T = extractAndSeparateInkRuns(env160.atom, m9Trail, 1, env160.wall, env160.contour, 18)!;
    expect(resM9T.trailingIconRun).not.toBeNull();
    expect(resM9T.textGeomThreshold).toBeLessThan(resM9T.geomInkThreshold);

    // Dual-icon M9 (groups[0].end = 80 === 200*0.40, groups[1].start = 120 === 200*0.60 -> kills L445, L446, L450)
    const m9Dual = makeImg(200, 40);
    paintRect(m9Dual, 60, 10, 20, 20, HIGH); // end=80
    paintRect(m9Dual, 86, 12, 28, 16, LOW);
    paintRect(m9Dual, 120, 10, 20, 20, HIGH); // start=120
    const resM9D = extractAndSeparateInkRuns(env.atom, m9Dual, 1, env.wall, env.contour, 18)!;
    expect(resM9D.leadingIconRun).not.toBeNull();
    expect(resM9D.trailingIconRun).not.toBeNull();
    expect(resM9D.textGeomThreshold).toBeLessThan(resM9D.geomInkThreshold);

    // Already-detected icon + mixed text zone refinement (kills L462, L464, L466, L468):
    // First word is 25x2 HIGH (50px -> satisfies peerW=25 >= 20*0.85=17) + 1920px LOW (97% -> zone p95=LOW=43 -> zThresh=18 < 60!)
    // Paint LOW first, then HIGH on top so LOW doesn't overwrite the 25x2 HIGH word!
    const m9Ref2 = makeImg(200, 40);
    paintRect(m9Ref2, 16, 12, 120, 16, LOW);
    paintRect(m9Ref2, 10, 19, 25, 2, HIGH);
    paintRect(m9Ref2, 150, 10, 20, 20, HIGH);
    const resRef = extractAndSeparateInkRuns(env.atom, m9Ref2, 1, env.wall, env.contour, 18)!;
    expect(resRef.trailingIconRun).not.toBeNull();
    expect(resRef.textGeomThreshold).toBe(18);

    // isCompactIconCandidate boundaries (L379): aspect=0.45 vs 0.42; aspect=1.8 vs 1.9; rw=46 (=40*1.15)
    const compactTest = (rw: number, rh: number) => {
      const img = makeImg(200, 40);
      paintRect(img, 10, 5, rw, rh, HIGH);
      paintRect(img, 10 + rw + 10, 12, 50, 16, LOW);
      return extractAndSeparateInkRuns(env.atom, img, 1, env.wall, env.contour, 18)!.leadingIconRun !== null;
    };
    expect(compactTest(9, 20)).toBe(true);   // 9/20 = 0.45 exact
    expect(compactTest(13, 30)).toBe(false); // 13/30 = 0.433 (between 0.405 and 0.45 -> kills 0.45->0.405!)
    expect(compactTest(36, 20)).toBe(true);  // 36/20 = 1.80 exact
    expect(compactTest(38, 20)).toBe(false); // 38/20 = 1.90 (> 1.80)
    expect(compactTest(46, 26)).toBe(true);  // rw=46 === 40*1.15, aspect=1.77

    // tryRecoverLowContrastTextZone rejection boundaries with NON-ZERO scanTop=40 (kills L397, L398, L400-402!):
    const offEnv = makeEnv(200, 40, {
      wall: { pillLeftPx: 20, pillTopPx: 40, pillRightPx: 220, pillBottomPx: 80, scanLeft: 20, scanTop: 40, scanW: 200, scanH: 40 },
    });
    const shadeImg = makeImg(240, 100);
    paintRect(shadeImg, 30, 50, 20, 20, HIGH);
    paintRect(shadeImg, 60, 42, 60, 37, LOW); // zTopMargin=2===ceil(1.5), zBotMargin=0<=2, zInkH=37===40-3 -> rejected!
    expect(extractAndSeparateInkRuns(offEnv.atom, shadeImg, 1, offEnv.wall, offEnv.contour, 18)!.leadingIconRun).toBeNull();

    // Non-shading text at zTopMargin=3 (> ceil(1.5)=2) -> accepted! (kills L400 <= -> <)
    const nonShadeImg = makeImg(240, 100);
    paintRect(nonShadeImg, 30, 50, 20, 20, HIGH);
    paintRect(nonShadeImg, 60, 43, 60, 34, LOW); // zTopMargin=3, zBotMargin=2, h=34 (0.85 <= 0.92) -> accepted!
    expect(extractAndSeparateInkRuns(offEnv.atom, nonShadeImg, 1, offEnv.wall, offEnv.contour, 18)!.leadingIconRun).not.toBeNull();

    // 2. zInkH / pillH boundary: pillH=100 -> 0.16*100=16 (ok) vs 15 (reject); 0.92*100=92 (ok) vs 93 (reject)
    const tallEnv = makeEnv(200, 100);
    const makeHeightRatio = (h: number) => {
      const img = makeImg(200, 100);
      paintRect(img, 10, 35, 30, 30, HIGH);
      paintRect(img, 60, Math.floor((100 - h) / 2), 60, h, LOW);
      return extractAndSeparateInkRuns(tallEnv.atom, img, 1, tallEnv.wall, tallEnv.contour, 18)!.leadingIconRun !== null;
    };
    expect(makeHeightRatio(16)).toBe(true);  // 0.16 exact
    expect(makeHeightRatio(15)).toBe(false); // 0.15 < 0.16 (kills 0.16->0.144 & < -> <=)
    expect(makeHeightRatio(92)).toBe(true);  // 0.92 exact
    expect(makeHeightRatio(93)).toBe(false); // 0.93 > 0.92 (kills 0.92->1.012 & > -> >=)

    // 3. zInkW = 4 (ok) vs 3 (reject) and zTotalInk = 6 (ok) vs 5 (reject) (L385, L387, L409, L410)
    const narrowOk = makeImg(200, 40);
    paintRect(narrowOk, 10, 10, 20, 20, HIGH);
    paintRect(narrowOk, 40, 16, 4, 8, LOW); // w=4, h=8 (0.20), ink=32
    expect(extractAndSeparateInkRuns(env.atom, narrowOk, 1, env.wall, env.contour, 18)!.leadingIconRun).not.toBeNull();

    const narrowReject = makeImg(200, 40);
    paintRect(narrowReject, 10, 10, 20, 20, HIGH);
    paintRect(narrowReject, 40, 16, 3, 8, LOW); // w=3 < 4 -> reject
    expect(extractAndSeparateInkRuns(env.atom, narrowReject, 1, env.wall, env.contour, 18)!.leadingIconRun).toBeNull();

    const sparseOk = makeImg(200, 40);
    paintRect(sparseOk, 10, 10, 20, 20, HIGH);
    paintSparseRect(sparseOk, 40, 16, 6, 8, LOW, 6); // 6 pixels exact -> ok
    expect(extractAndSeparateInkRuns(env.atom, sparseOk, 1, env.wall, env.contour, 18)!.leadingIconRun).not.toBeNull();

    const sparseReject = makeImg(200, 40);
    paintRect(sparseReject, 10, 10, 20, 20, HIGH);
    paintSparseRect(sparseReject, 40, 16, 6, 8, LOW, 5); // 5 pixels < 6 -> reject
    expect(extractAndSeparateInkRuns(env.atom, sparseReject, 1, env.wall, env.contour, 18)!.leadingIconRun).toBeNull();

    // 4. zoneEnd - zoneStart exact 4 vs 3 (L385): scanW=40, icon end=34, tightGap=2 -> zoneStart=36 -> zoneW=4 (ok) vs icon end=35 -> zoneW=3 (reject)
    const tinyZoneEnv = makeEnv(40, 40);
    const zone4 = makeImg(40, 40);
    paintRect(zone4, 4, 12, 12, 12, HIGH); // end=16 <= 40*0.45(18), zoneStart=18
    paintRect(zone4, 36, 16, 4, 8, LOW);
    expect(extractAndSeparateInkRuns(tinyZoneEnv.atom, zone4, 1, tinyZoneEnv.wall, tinyZoneEnv.contour, 18)!.leadingIconRun).not.toBeNull();

    // 5. geomInkThreshold <= inkDiffThreshold + 1 skips M9 recovery (L417):
    // icon dist = 68 -> geomInkThreshold = 68 * 0.28 = 19.04 <= 18 + 1 (19.04 > 19 triggers; dist=67 -> 18.76 <= 19 skips!)
    const borderlineIcon: Rgb = [188, 255, 255]; // dist = 67 -> geomInkThreshold = 18.76 <= 19
    const borderlineText: Rgb = [237, 255, 255]; // dist = 18 -> below 18.76, >= 18
    const skipM9 = makeImg(200, 40);
    paintRect(skipM9, 10, 10, 20, 20, borderlineIcon);
    paintRect(skipM9, 50, 12, 50, 16, borderlineText);
    expect(extractAndSeparateInkRuns(env.atom, skipM9, 1, env.wall, env.contour, 18)!.leadingIconRun).toBeNull();
  });
});
