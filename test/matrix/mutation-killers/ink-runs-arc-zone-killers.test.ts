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

function makeEnv(
  imgW: number,
  imgH: number,
  overrides: {
    atom?: Partial<VisualAtom>;
    wall?: Partial<PillWallInfo>;
    radius?: number;
  } = {},
) {
  const pillLeftPx = overrides.wall?.pillLeftPx ?? 0;
  const pillTopPx = overrides.wall?.pillTopPx ?? 0;
  const pillRightPx = overrides.wall?.pillRightPx ?? imgW;
  const pillBottomPx = overrides.wall?.pillBottomPx ?? imgH;
  const pillW = overrides.wall?.pillW ?? (pillRightPx - pillLeftPx);
  const pillH = overrides.wall?.pillH ?? (pillBottomPx - pillTopPx);
  const scanLeft = overrides.wall?.scanLeft ?? pillLeftPx;
  const scanRight = overrides.wall?.scanRight ?? pillRightPx;
  const scanTop = overrides.wall?.scanTop ?? pillTopPx;
  const scanBottom = overrides.wall?.scanBottom ?? pillBottomPx;
  const scanW = overrides.wall?.scanW ?? (scanRight - scanLeft);
  const scanH = overrides.wall?.scanH ?? (scanBottom - scanTop);

  const atom: VisualAtom = {
    id: 'BTN-1',
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    selector: '#btn',
    label: 'Action',
    text: 'Action',
    rect: {
      left: pillLeftPx,
      top: pillTopPx,
      right: pillRightPx,
      bottom: pillBottomPx,
      width: pillW,
      height: pillH,
      midX: (pillLeftPx + pillRightPx) / 2,
      midY: (pillTopPx + pillBottomPx) / 2,
    },
    regionId: 'main',
    ancestorAtomIds: [],
    ...overrides.atom,
  };
  const wall: PillWallInfo = {
    outerBg: [BG[0], BG[1], BG[2]],
    pillBg: [BG[0], BG[1], BG[2]],
    bgUniformSolid: true,
    hasDistinctSurface: true,
    pillLeftPx,
    pillTopPx,
    pillRightPx,
    pillBottomPx,
    pillW,
    pillH,
    borderInset: 0,
    borderTopPx: 0,
    borderBotPx: 0,
    borderLeftPx: 0,
    borderRightPx: 0,
    aaPad: 0,
    hInsetLeft: 0,
    hInsetRight: 0,
    scanLeft,
    scanRight,
    scanTop,
    scanBottom,
    scanW,
    scanH,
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

describe('mutation killers: optical/ink-runs.ts (arc band, M9 inset wall-touch, badgeMasks & noise guard)', () => {
  it('enforces M9 recovery scan-wall touch guard (L397-402 M-104..M-110) without L408 masking', () => {
    // Bordered/inset pill: pillTop=40, pillBottom=84 (pillH=44), scanTop=43, scanBottom=81 (scanH=38).
    // zInkH=35 gives zInkH/pillH = 35/44 = 0.795 <= 0.92 so L408 never masks L397-402!
    // At s=1: ceil(1.5*1)=2, ceil(3*1)=3 -> wall-touch rejects iff zTopMargin<=2 && zBotMargin<=2 && zInkH>=35.
    const lowContrast: Rgb = [232, 232, 232]; // dist ~40 < geomInkThreshold (60), > inkDiffThreshold (10)
    const runInsetCase = (zMinY: number, zMaxY: number) => {
      const img = makeImg(220, 120);
      paintRect(img, 20, 54, 16, 16, DARK); // high-contrast leading icon inside scanLeft=10..210
      paintRect(img, 70, zMinY, 40, zMaxY - zMinY + 1, lowContrast);
      const env = makeEnv(220, 120, {
        wall: {
          pillLeftPx: 10,
          pillRightPx: 210,
          pillTopPx: 40,
          pillBottomPx: 84,
          pillW: 200,
          pillH: 44,
          scanLeft: 10,
          scanRight: 210,
          scanTop: 43,
          scanBottom: 81,
          scanW: 200,
          scanH: 38,
        },
      });
      return extractAndSeparateInkRuns(env.atom, img, 1, env.wall, env.contour, 10);
    };

    // 1. zTopMargin=2 (45-43), zBotMargin=1 (80-79), zInkH=35 (79-45+1) -> ALL 3 hold -> REJECTED!
    const rejExact = runInsetCase(45, 79);
    expect(rejExact).not.toBeNull();
    expect(rejExact!.leadingIconRun).toBeNull();

    // 2. zTopMargin=1 (44-43), zBotMargin=2 (80-78), zInkH=35 (78-44+1) -> ALL 3 hold -> REJECTED (kills zBotMargin <= -> <)
    const rejBot2 = runInsetCase(44, 78);
    expect(rejBot2).not.toBeNull();
    expect(rejBot2!.leadingIconRun).toBeNull();

    // 3. zTopMargin=3 (46-43 > 2), zBotMargin=0 (80-80), zInkH=35 -> ACCEPTED (kills L400 <= -> < / 1.5*s increase)
    const accTop3 = runInsetCase(46, 80);
    expect(accTop3).not.toBeNull();
    expect(accTop3!.leadingIconRun).not.toBeNull();

    // 4. zTopMargin=0 (43-43), zBotMargin=3 (80-77 > 2), zInkH=35 -> ACCEPTED (kills L401 <= -> < / 1.5*s increase)
    const accBot3 = runInsetCase(43, 77);
    expect(accBot3).not.toBeNull();
    expect(accBot3!.leadingIconRun).not.toBeNull();

    // 5. zTopMargin=2 (45-43), zBotMargin=2 (80-78), zInkH=34 (< 38 - 3 = 35) -> ACCEPTED (kills L402 >= -> > / 3*s)
    const accH34 = runInsetCase(45, 78);
    expect(accH34).not.toBeNull();
    expect(accH34!.leadingIconRun).not.toBeNull();
  });

  it('enforces rounded-capsule corner arc band quadrants and exact arcBandInner boundary (L280-289 M-055..M-065)', () => {
    // Part A: Capsule pillLeft=40, pillTop=40, pillRight=180, pillBottom=80 (pillH=40), radius=20, s=1.
    // cornerWallTol = ceil(2.5) = 3; arcBandInner = 20 - max(3.5, 3.6) = 16.4.
    const runCapsule = (iconX: number, iconY: number, iconSize: number, textX: number) => {
      const img = makeImg(220, 120);
      paintRect(img, iconX, iconY, iconSize, iconSize, DARK);
      paintRect(img, textX, 52, 56, 16, DARK);
      const env = makeEnv(220, 120, {
        radius: 20,
        wall: {
          pillLeftPx: 40,
          pillRightPx: 180,
          pillTopPx: 40,
          pillBottomPx: 80,
          pillW: 140,
          pillH: 40,
          scanLeft: 40,
          scanRight: 180,
          scanTop: 40,
          scanBottom: 80,
          scanW: 140,
          scanH: 40,
        },
      });
      return extractAndSeparateInkRuns(env.atom, img, 1, env.wall, env.contour, 10);
    };

    // Valid trailing icon inside right-bottom arc safe zone (cx=167, cy=63 -> dist=hypot(7,3)=7.62 < 16.4) -> ACCEPTED!
    const validTrail = runCapsule(162, 58, 10, 65);
    expect(validTrail).not.toBeNull();
    expect(validTrail!.trailingIconRun).not.toBeNull();

    // Right-top arc artifact (x=170..176, y=44..50 -> 4px > cornerWallTol=3 from both walls, cx=173, cy=47, dist=18.38 >= 16.4) -> REJECTED!
    const rejRightTop = runCapsule(170, 44, 6, 65);
    expect(rejRightTop).not.toBeNull();
    expect(rejRightTop!.trailingIconRun).toBeNull();

    // Right-bottom arc artifact (x=170..176, y=70..76 -> 4px from both walls, cx=173, cy=73, dist=18.38 >= 16.4) -> REJECTED!
    const rejRightBot = runCapsule(170, 70, 6, 65);
    expect(rejRightBot).not.toBeNull();
    expect(rejRightBot!.trailingIconRun).toBeNull();

    // Left-bottom arc artifact (x=44..50, y=70..76 -> 4px from both walls, cx=47, cy=73, dist=18.38 >= 16.4) -> REJECTED!
    const rejLeftBot = runCapsule(44, 70, 6, 95);
    expect(rejLeftBot).not.toBeNull();
    expect(rejLeftBot!.leadingIconRun).toBeNull();

    // Part B: Exact quad equality boundaries (L280, L281, L282, L283 < -> <=):
    // pillLeft=40, pillTop=40, pillRight=220, pillBottom=110 (pillH=70), radius=30 -> arcBandInner = 30 - 5.4 = 24.6.
    // A 4x4 block placed at exact quad boundary (distance = 30 === radius) with orthogonal offset 25 >= 24.6
    // MUST be accepted under strict `<`, whereas `<=` enters arc check and rejects it!
    const runQuadEdge = (iconX: number, iconY: number, textX: number) => {
      const img = makeImg(260, 150);
      paintRect(img, iconX, iconY, 4, 4, DARK);
      paintRect(img, textX, 62, 70, 20, DARK);
      const env = makeEnv(260, 150, {
        radius: 30,
        wall: {
          pillLeftPx: 40,
          pillRightPx: 220,
          pillTopPx: 40,
          pillBottomPx: 110,
          pillW: 180,
          pillH: 70,
          scanLeft: 40,
          scanRight: 220,
          scanTop: 40,
          scanBottom: 110,
          scanW: 180,
          scanH: 70,
        },
      });
      return extractAndSeparateInkRuns(env.atom, img, 1, env.wall, env.contour, 10);
    };

    // L280: runCenterX - pillLeftPx === 30 (x=68..72 -> cx=70), y=43..47 (cy=45, dy=-25, |dy|=25 >= 24.6)
    const qLeft = runQuadEdge(68, 43, 100);
    expect(qLeft).not.toBeNull();
    expect(qLeft!.leadingIconRun).not.toBeNull();
    // L281: pillRightPx - runCenterX === 30 (x=188..192 -> cx=190), y=43..47 (cy=45, |dy|=25 >= 24.6)
    const qRight = runQuadEdge(188, 43, 80);
    expect(qRight).not.toBeNull();
    expect(qRight!.trailingIconRun).not.toBeNull();
    // L282: runCenterY - pillTopPx === 30 (y=68..72 -> cy=70), x=43..47 (cx=45, |dx|=25 >= 24.6)
    const qTop = runQuadEdge(43, 68, 85);
    expect(qTop).not.toBeNull();
    expect(qTop!.leadingIconRun).not.toBeNull();
    // L283: pillBottomPx - runCenterY === 30 (y=78..82 -> cy=80), x=43..47 (cx=45, |dx|=25 >= 24.6)
    const qBot = runQuadEdge(43, 78, 85);
    expect(qBot).not.toBeNull();
    expect(qBot!.leadingIconRun).not.toBeNull();

    // Part C: Exact Pythagorean distFromArcCenter === arcBandInner (kills L289 >= -> >):
    // s=2, radius=20 -> arcBandInner = 20 - max(3.5*2, 20*0.18) = 20 - 7 = 13 (exact integer!).
    // pillLeft=40, pillTop=40, pillRight=240, pillBottom=120 (pillH=80), arcCx=60, arcCy=60, cornerWallTol=5.
    const runExactArc = (iconY: number) => {
      const img = makeImg(280, 160);
      // x=52..58 (w=6, cx=55 -> dx=-5; 52-40=12 > 5 so touchesHorizWall=false)
      paintRect(img, 52, iconY, 6, 6, DARK);
      paintRect(img, 96, 64, 90, 28, DARK);
      const env = makeEnv(280, 160, {
        radius: 20,
        wall: {
          pillLeftPx: 40,
          pillRightPx: 240,
          pillTopPx: 40,
          pillBottomPx: 120,
          pillW: 200,
          pillH: 80,
          scanLeft: 40,
          scanRight: 240,
          scanTop: 40,
          scanBottom: 120,
          scanW: 200,
          scanH: 80,
        },
      });
      return extractAndSeparateInkRuns(env.atom, img, 2, env.wall, env.contour, 10);
    };
    // y=45..51 -> cy=48 -> dy=-12 -> hypot(-5, -12) === 13 === arcBandInner -> REJECTED!
    const arcRej = runExactArc(45);
    expect(arcRej).not.toBeNull();
    expect(arcRej!.leadingIconRun).toBeNull();
    // y=46..52 -> cy=49 -> dy=-11 -> hypot(-5, -11) = 12.08 < 13 -> ACCEPTED!
    const arcAcc = runExactArc(46);
    expect(arcAcc).not.toBeNull();
    expect(arcAcc!.leadingIconRun).not.toBeNull();
  });

  it('respects badgeMasks inside M9 non-cached sub-zone scan (L183 M-025) and rejects high-thresh noise in M9 (L389 M-101)', () => {
    // 1. L183 M-025: M9 sub-zone has valid low-contrast text (y=12..28) PLUS a full-height masked strip (y=0..39).
    // If L183 badgeMasks skip is removed, extractRunsInZone includes the masked strip -> zInkH=40 fails L400/L408 -> leadingIconRun becomes null!
    const lowContrast: Rgb = [232, 232, 232];
    const imgMask = makeImg(180, 40);
    paintRect(imgMask, 10, 12, 16, 16, DARK); // high-contrast leading icon
    paintRect(imgMask, 52, 12, 48, 16, lowContrast); // valid low-contrast text
    paintRect(imgMask, 118, 0, 6, 40, lowContrast); // full-height strip covered by badgeMasks
    const envMask = makeEnv(180, 40, {
      wall: {
        hasBadgeMasks: true,
        badgeMasks: [{ x0: 116, y0: 0, x1: 126, y1: 40 }],
      },
    });
    const resMask = extractAndSeparateInkRuns(envMask.atom, imgMask, 1, envMask.wall, envMask.contour, 10);
    expect(resMask).not.toBeNull();
    expect(resMask!.leadingIconRun).not.toBeNull();
    expect(resMask!.textRuns).toHaveLength(1);
    expect(resMask!.textRuns[0].maxY).toBe(27);

    // 2. L389 M-101 (`if (zThresh >= geomInkThreshold - 1) return null`):
    // With inkDiffThreshold=0.1 (non-zero so background d=0 is skipped):
    // Case A (REJECT): icon dist=4 (rgb=[251,255,255]) -> geomInkThreshold = 4*0.28 = 1.12 > 0.1+1 = 1.10.
    // Right zone has faint noise dist=1 (rgb=[254,255,255], missed by Pass 1 since 1 < 1.12) -> zStats.p95=1 ->
    // zThresh = 0.28 >= geomInkThreshold - 1 (0.12) -> L389 MUST reject recovery!
    const imgRejNoise = makeImg(180, 40);
    paintRect(imgRejNoise, 10, 12, 16, 16, [251, 255, 255]);
    paintRect(imgRejNoise, 60, 12, 48, 16, [254, 255, 255]);
    const envNoise = makeEnv(180, 40);
    const rejNoise = extractAndSeparateInkRuns(envNoise.atom, imgRejNoise, 1, envNoise.wall, envNoise.contour, 0.1);
    expect(rejNoise).not.toBeNull();
    expect(rejNoise!.leadingIconRun).toBeNull();

    // Case B (ACCEPT): icon dist=5 (rgb=[250,255,255]) -> geomInkThreshold = 5*0.28 = 1.40 > 1.10.
    // Right zone dist=1 -> zThresh = 0.28 < geomInkThreshold - 1 (0.40) -> L389 allows recovery!
    const imgAccLow = makeImg(180, 40);
    paintRect(imgAccLow, 10, 12, 16, 16, [250, 255, 255]);
    paintRect(imgAccLow, 60, 12, 48, 16, [254, 255, 255]);
    const accLow = extractAndSeparateInkRuns(envNoise.atom, imgAccLow, 1, envNoise.wall, envNoise.contour, 0.1);
    expect(accLow).not.toBeNull();
    expect(accLow!.leadingIconRun).not.toBeNull();
  });
});
