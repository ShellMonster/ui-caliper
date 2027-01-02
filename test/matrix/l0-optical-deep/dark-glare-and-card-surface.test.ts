import { describe, expect, it } from 'vitest';
import { analyzeDarkSurfaceGlare } from '../../../src/core/optical/dark-surface-glare.js';
import { createPixelImage } from '../../../src/core/png-codec.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import {
  expectCleanWithExecutionProof,
  expectFindingContract,
} from '../../kit/contracts/index.js';
import { renderSynthScene } from '../../kit/pixel-synth/index.js';
import {
  makeOpticalCardAtom,
  makeOpticalControlAtom,
  rectOf,
  runOpticalPipeline,
  synthToPixelImage,
} from './_helpers.js';

function makeIconSlot(id: string, x: number, y: number, w: number, h: number, overrides: Partial<VisualAtom> = {}): VisualAtom {
  return makeOpticalControlAtom(id, rectOf(x, y, w, h), {
    tag: 'img',
    role: 'img',
    text: '',
    label: `icon "${id}"`,
    controlTag: 'icon-button',
    isGraphicControl: true,
    ...overrides,
  });
}

describe('L0 optical-deep: dark-surface glare ROI engine & soft-shadow card boundary visibility', () => {
  it('decouples dark-canvas luminance (<=0.07) and darkRatio (>=0.55) gates and locks 225 eroded core area knife-edge', () => {
    // 1. Missing screenshot & invalid scaleFactor honest skips
    expect(
      analyzeDarkSurfaceGlare({
        atoms: [],
        viewport: { width: 300, height: 240 },
        scaleFactor: 1,
      }).skipReason,
    ).toBe('missing-screenshot');
    expect(
      analyzeDarkSurfaceGlare({
        screenshot: createPixelImage(200, 200, [10, 12, 18, 255]),
        atoms: [],
        viewport: { width: 200, height: 200 },
        scaleFactor: 0,
      }).skipReason,
    ).toBe('invalid-scale-factor');

    // 2a. Decoupled dominantLuminance <= 0.07 gate (darkRatio === 1.00 >= 0.55 ALWAYS holds!):
    //     - [79,79,79] => lum ≈ 0.0782 <= 0.08 (darkRatio = 1.00), round2(lum) = 0.08 > 0.07 -> SKIP!
    //     - [75,75,75] => lum ≈ 0.0704 <= 0.08 (darkRatio = 1.00), round2(lum) = 0.07 <= 0.07 -> MEASURED!
    const lumFail = analyzeDarkSurfaceGlare({
      screenshot: createPixelImage(240, 200, [79, 79, 79, 255]),
      atoms: [makeIconSlot('ic-lum-fail', 60, 60, 32, 32)],
      viewport: { width: 240, height: 200 },
      scaleFactor: 1,
    });
    expect(lumFail.state).toBe('skipped');
    expect(lumFail.skipReason).toBe('not-dark-canvas');
    expect(lumFail.canvasDarkRatio).toBe(1);
    expect(lumFail.canvasDominantLuminance).toBe(0.08);

    const lumPass = analyzeDarkSurfaceGlare({
      screenshot: createPixelImage(240, 200, [75, 75, 75, 255]),
      atoms: [makeIconSlot('ic-lum-pass', 60, 60, 32, 32)],
      viewport: { width: 240, height: 200 },
      scaleFactor: 1,
    });
    expect(lumPass.state).toBe('measured');
    expect(lumPass.canvasDarkRatio).toBe(1);
    expect(lumPass.canvasDominantLuminance).toBe(0.07);

    // 2b. Decoupled darkRatio >= 0.55 gate (dominantLuminance === 0.05 <= 0.07 ALWAYS holds!):
    //     On a 256x256 canvas (16x16 sampling grid of 16x16px tiles):
    //     - 133 dark tiles [60,60,60] + 123 light tiles [220,220,220] => median=0.05 (raw 0.045), darkRatio=0.52 < 0.55 -> SKIP!
    //     - 144 dark tiles [60,60,60] + 112 light tiles [220,220,220] => median=0.05 (raw 0.045), darkRatio=0.56 >= 0.55 -> MEASURED!
    const buildTiledCanvas = (darkTileCount: number) => {
      const img = createPixelImage(256, 256, [220, 220, 220, 255]);
      for (let t = 0; t < darkTileCount; t++) {
        const tx = (t % 16) * 16;
        const ty = Math.floor(t / 16) * 16;
        for (let y = ty; y < ty + 16; y++) {
          for (let x = tx; x < tx + 16; x++) {
            const idx = (y * 256 + x) * 4;
            img.data[idx] = 60;
            img.data[idx + 1] = 60;
            img.data[idx + 2] = 60;
            img.data[idx + 3] = 255;
          }
        }
      }
      return img;
    };
    const ratioFail = analyzeDarkSurfaceGlare({
      screenshot: buildTiledCanvas(133),
      atoms: [makeIconSlot('ic-ratio-fail', 16, 16, 32, 32)],
      viewport: { width: 256, height: 256 },
      scaleFactor: 1,
    });
    expect(ratioFail.state).toBe('skipped');
    expect(ratioFail.skipReason).toBe('not-dark-canvas');
    expect(ratioFail.canvasDominantLuminance).toBe(0.05);
    expect(ratioFail.canvasDarkRatio).toBe(0.52);

    const ratioPass = analyzeDarkSurfaceGlare({
      screenshot: buildTiledCanvas(144),
      atoms: [makeIconSlot('ic-ratio-pass', 16, 16, 32, 32)],
      viewport: { width: 256, height: 256 },
      scaleFactor: 1,
    });
    expect(ratioPass.state).toBe('measured');
    expect(ratioPass.canvasDominantLuminance).toBe(0.05);
    expect(ratioPass.canvasDarkRatio).toBe(0.56);

    // 3. Eroded core area knife-edge at scaleFactor=2 (erosionRadiusPx=5 => trims 10px physical = 5px logical):
    //    - 20x20 logical white sticker => (40-10)^2 / 4 = 225 logical sq px -> EXACT TRIGGER!
    //    - 19x19 logical white sticker => (38-10)^2 / 4 = 196 logical sq px -> CLEAN!
    const knifeScene = renderSynthScene({
      width: 480,
      height: 400,
      ssaaFactor: 2,
      background: [12, 16, 24, 1],
      boxes: [
        { id: 'hit-20', x: 80, y: 120, width: 40, height: 40, fill: [255, 255, 255, 1] },
        { id: 'miss-19', x: 240, y: 120, width: 38, height: 38, fill: [255, 255, 255, 1] },
      ],
    });
    const hitAtom = makeIconSlot('sticker-20', 40, 60, 20, 20);
    const missAtom = makeIconSlot('sticker-19', 120, 60, 19, 19);
    const glareRes = analyzeDarkSurfaceGlare({
      screenshot: synthToPixelImage(knifeScene),
      atoms: [hitAtom, missAtom],
      viewport: { width: 240, height: 200 },
      scaleFactor: 2,
    });
    expect(glareRes.state).toBe('measured');
    expect(glareRes.roisEvaluated).toBe(2);
    expect(glareRes.roisTruncated).toBe(0);
    expect(glareRes.patches).toHaveLength(1);
    expect(glareRes.patches[0].atomId).toBe('sticker-20');
    expect(glareRes.patches[0].erodedCoreAreaLogicalSq).toBe(225);
  });

  it('distinguishes white square glare stickers from transparent outline icons, photo avatars, QR codes & 1px sparklines', () => {
    const img = createPixelImage(420, 220, [14, 18, 28, 255]);
    const paintPx = (x: number, y: number, r: number, g: number, b: number) => {
      const idx = (y * img.width + x) * 4;
      img.data[idx] = r;
      img.data[idx + 1] = g;
      img.data[idx + 2] = b;
      img.data[idx + 3] = 255;
    };

    // 1. TP: 32x32 solid white square sticker with small dark inner glyph at (20, 40)
    for (let y = 40; y < 72; y++) {
      for (let x = 20; x < 52; x++) paintPx(x, y, 252, 252, 252);
    }
    for (let y = 52; y < 58; y++) {
      for (let x = 32; x < 38; x++) paintPx(x, y, 30, 41, 59);
    }

    // 2. HN-A: Transparent-bg crisp white outline icon (1.5px strokes only) at (80, 40)
    for (let i = 0; i < 32; i++) {
      paintPx(80 + i, 44, 255, 255, 255);
      paintPx(80 + i, 68, 255, 255, 255);
      paintPx(84, 40 + i, 255, 255, 255);
      paintPx(108, 40 + i, 255, 255, 255);
    }

    // 3. HN-B: Colorful circular portrait avatar at (140, 40) (high saturation + dark circular corners)
    for (let y = 40; y < 72; y++) {
      for (let x = 140; x < 172; x++) {
        const d = Math.hypot(x - 156, y - 56);
        if (d <= 15) {
          paintPx(x, y, d < 7 ? 240 : 60, d < 7 ? 170 : 120, d < 7 ? 130 : 210);
        }
      }
    }

    // 4. HN-C: 1px bright sparkline polyline at (200, 40)
    for (let dx = 0; dx < 32; dx++) {
      const sy = 56 + Math.round(Math.sin(dx * 0.4) * 8);
      paintPx(200 + dx, sy, 255, 255, 255);
    }

    // 5. HN-D: High-frequency QR-like checkerboard pattern (2px modules) at (260, 40)
    for (let y = 40; y < 72; y++) {
      for (let x = 260; x < 292; x++) {
        const cell = ((x - 260) >> 1) + ((y - 40) >> 1);
        const v = cell % 2 === 0 ? 250 : 15;
        paintPx(x, y, v, v, v);
      }
    }

    // 6. HN-E: White sticker sitting inside a deliberate light card island at (320, 40) -> outer ring NOT dark!
    for (let y = 26; y < 86; y++) {
      for (let x = 306; x < 366; x++) paintPx(x, y, 240, 244, 248);
    }
    for (let y = 40; y < 72; y++) {
      for (let x = 320; x < 352; x++) paintPx(x, y, 255, 255, 255);
    }

    const atoms: VisualAtom[] = [
      makeIconSlot('tp-sticker', 20, 40, 32, 32),
      makeIconSlot('hn-outline', 80, 40, 32, 32),
      makeIconSlot('hn-avatar', 140, 40, 32, 32, { isCircularControl: true }),
      makeIconSlot('hn-sparkline', 200, 40, 32, 32),
      makeIconSlot('hn-qr', 260, 40, 32, 32),
      makeIconSlot('hn-light-island', 320, 40, 32, 32),
      // Primary white CTA with visible text -> excluded by positive icon identity gate
      makeOpticalControlAtom('hn-cta-btn', rectOf(20, 120, 64, 32), {
        text: 'Sign Up',
        isGraphicControl: false,
        controlTag: 'button',
      }),
    ];

    const res = analyzeDarkSurfaceGlare({
      screenshot: img,
      atoms,
      viewport: { width: 420, height: 220 },
      scaleFactor: 1,
    });
    expect(res.state).toBe('measured');
    expect(res.roisEvaluated).toBe(6);
    expect(res.patches.map((p) => p.atomId)).toEqual(['tp-sticker']);
    expect(res.patches[0].erodedCoreAreaLogicalSq).toBeGreaterThanOrEqual(225);
    expect(res.patches[0].brightPixelRatio).toBeGreaterThan(0.9);
  });

  it('enforces MAX_GLARE_ROIS=32, MAX_GLARE_ROI_DIM_PX=128, and IoU deduplication budget bounds', () => {
    const img = createPixelImage(800, 400, [10, 12, 18, 255]);
    const atoms: VisualAtom[] = [];
    // 35 non-overlapping 24x24 icon slots -> capped at 32 evaluated, 3 truncated
    for (let i = 0; i < 35; i++) {
      const col = i % 10;
      const row = Math.floor(i / 10);
      atoms.push(makeIconSlot(`slot-${i}`, 10 + col * 40, 10 + row * 40, 24, 24));
    }
    // Add duplicate overlapping slot (IoU = 1.0 with slot-0) -> deduplicated before cap
    atoms.unshift(makeIconSlot('slot-0-dup', 10, 10, 24, 24));

    const capRes = analyzeDarkSurfaceGlare({
      screenshot: img,
      atoms,
      viewport: { width: 800, height: 400 },
      scaleFactor: 1,
    });
    expect(capRes.state).toBe('measured');
    expect(capRes.roisEvaluated).toBe(32);
    expect(capRes.roisTruncated).toBe(3);

    // Oversized physical ROI: 70x70 logical @ 2x = 140x140 > 128px -> truncated cleanly
    const bigImg = createPixelImage(400, 400, [10, 12, 18, 255]);
    const dimCapRes = analyzeDarkSurfaceGlare({
      screenshot: bigImg,
      atoms: [makeIconSlot('too-big-phys', 20, 20, 70, 70)],
      viewport: { width: 200, height: 200 },
      scaleFactor: 2,
    });
    expect(dimCapRes.state).toBe('measured');
    expect(dimCapRes.roisEvaluated).toBe(0);
    expect(dimCapRes.roisTruncated).toBe(1);
  });

  it('passes soft-shadow borderless white card on #f8fafc (0 FP) while flagging melted cards across 1x/2x/3x DPR and 4 platforms', () => {
    const configs = [
      { platform: 'web' as const, unit: 'px' as const, dpr: 1 },
      { platform: 'android' as const, unit: 'dp' as const, dpr: 2 },
      { platform: 'ios' as const, unit: 'pt' as const, dpr: 3 },
      { platform: 'macos' as const, unit: 'pt' as const, dpr: 2 },
    ] as const;

    for (const cfg of configs) {
      const s = cfg.dpr;
      const vw = 280;
      const vh = 200;

      // Modern borderless #ffffff card on #f8fafc with soft Gaussian drop shadow -> 0 FP!
      const shadowScene = renderSynthScene({
        width: vw * s,
        height: vh * s,
        ssaaFactor: s === 3 ? 2 : 4,
        background: [248, 250, 252, 1],
        boxes: [
          // Footer strip provides non-uniform page variance so card-surface check runs
          { id: 'footer-bar', x: 0, y: 158 * s, width: vw * s, height: 42 * s, fill: [15, 23, 42, 1] },
          {
            id: 'soft-card',
            x: 40 * s,
            y: 30 * s,
            width: 200 * s,
            height: 110 * s,
            radii: 10 * s,
            fill: [255, 255, 255, 1],
            outerShadow: { offsetY: 2 * s, blur: 6 * s, color: [15, 23, 42, 0.22] },
          },
        ],
      });
      const shadowCard = makeOpticalCardAtom(`shadow-${cfg.platform}`, rectOf(40, 30, 200, 110));
      const shadowRes = runOpticalPipeline({
        atoms: [shadowCard],
        image: synthToPixelImage(shadowScene),
        viewport: { width: vw, height: vh },
        platform: cfg.platform,
        unit: cfg.unit,
        scaleFactor: s,
      });
      expectCleanWithExecutionProof(
        { analysis: shadowRes, atoms: [shadowCard] },
        { expectedTargets: [`shadow-${cfg.platform}`], requireOpticalExecuted: true },
      );

      // Melted card (#ffffff on #fcfdfe, no border, no shadow across all 4 edges) -> MUST fire #034!
      const meltedScene = renderSynthScene({
        width: vw * s,
        height: vh * s,
        ssaaFactor: 2,
        background: [252, 253, 254, 1],
        boxes: [
          { id: 'footer-bar', x: 0, y: 158 * s, width: vw * s, height: 42 * s, fill: [15, 23, 42, 1] },
          {
            id: 'melted-card',
            x: 40 * s,
            y: 30 * s,
            width: 200 * s,
            height: 110 * s,
            radii: 8 * s,
            fill: [255, 255, 255, 1],
          },
        ],
      });
      const meltedCard = makeOpticalCardAtom(`melted-${cfg.platform}`, rectOf(40, 30, 200, 110));
      const meltedRes = runOpticalPipeline({
        atoms: [meltedCard],
        image: synthToPixelImage(meltedScene),
        viewport: { width: vw, height: vh },
        platform: cfg.platform,
        unit: cfg.unit,
        scaleFactor: s,
      });
      expectFindingContract(meltedRes.findings, {
        rule: 'surface-boundary-invisible',
        subject: `melted-${cfg.platform}`,
        axis: 'optical',
        severity: 'warn',
        signedDelta: 2,
        tolerance: 3.5,
      });
    }

    // Knife-edge: card with 2 visible bordered edges + 2 melted edges (< 3 invisible edges) -> 0 FP!
    const twoEdgeScene = renderSynthScene({
      width: 280,
      height: 200,
      ssaaFactor: 2,
      background: [254, 254, 254, 1],
      boxes: [
        { id: 'footer-bar', x: 0, y: 158, width: 280, height: 42, fill: [15, 23, 42, 1] },
        { id: 'card', x: 40, y: 30, width: 200, height: 110, fill: [255, 255, 255, 1] },
        // Top and left visible accent borders only (2 visible edges, 2 melted edges => invisibleEdges = 2 < 3)
        { id: 'top-line', x: 40, y: 30, width: 200, height: 2, fill: [100, 116, 139, 1] },
        { id: 'left-line', x: 40, y: 30, width: 2, height: 110, fill: [100, 116, 139, 1] },
      ],
    });
    const twoEdgeCard = makeOpticalCardAtom('two-edge-card', rectOf(40, 30, 200, 110));
    const twoEdgeRes = runOpticalPipeline({
      atoms: [twoEdgeCard],
      image: synthToPixelImage(twoEdgeScene),
      viewport: { width: 280, height: 200 },
    });
    expectCleanWithExecutionProof(
      { analysis: twoEdgeRes, atoms: [twoEdgeCard] },
      { expectedTargets: ['two-edge-card'], requireOpticalExecuted: true },
    );

    // Near-identical #fcfdfe backdrop (fillDelta ≈ 0.012 < 0.032) where ONLY soft outer shadow
    // prevents #034 surface-boundary-invisible (proves shadow borderDelta >= 0.04 decides 0 FP!)
    const nearMeltedShadowScene = renderSynthScene({
      width: 280,
      height: 200,
      ssaaFactor: 2,
      background: [252, 253, 254, 1],
      boxes: [
        { id: 'footer-bar', x: 0, y: 158, width: 280, height: 42, fill: [15, 23, 42, 1] },
        {
          id: 'shadow-only-card',
          x: 40,
          y: 30,
          width: 200,
          height: 110,
          radii: 8,
          fill: [255, 255, 255, 1],
          outerShadow: { offsetY: 2, blur: 6, color: [15, 23, 42, 0.22] },
        },
      ],
    });
    const shadowOnlyCard = makeOpticalCardAtom('shadow-only-fcfdfe', rectOf(40, 30, 200, 110));
    const shadowOnlyRes = runOpticalPipeline({
      atoms: [shadowOnlyCard],
      image: synthToPixelImage(nearMeltedShadowScene),
      viewport: { width: 280, height: 200 },
    });
    expectCleanWithExecutionProof(
      { analysis: shadowOnlyRes, atoms: [shadowOnlyCard] },
      { expectedTargets: ['shadow-only-fcfdfe'], requireOpticalExecuted: true },
    );
  });
});
