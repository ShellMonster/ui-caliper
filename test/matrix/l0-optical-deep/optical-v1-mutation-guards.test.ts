import { describe, expect, it } from 'vitest';
import { evaluateCardSurfaceBoundaries } from '../../../src/core/optical/card-surface.js';
import {
  analyzeDarkSurfaceGlare,
  MAX_GLARE_ROI_DIM_PX,
  MAX_GLARE_ROIS,
  MAX_GLARE_TOTAL_PIXELS,
} from '../../../src/core/optical/dark-surface-glare.js';
import { measurePillOpticalDetails } from '../../../src/core/optical/measure-pill.js';
import { probePillWallAndFill } from '../../../src/core/optical/wall.js';
import { createPixelImage } from '../../../src/core/png-codec.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { LayoutFinding } from '../../../src/core/types/l0/finding.js';
import {
  expectCleanWithExecutionProof,
  expectFindingContract,
} from '../../kit/contracts/index.js';
import { renderControlPillPng, renderSynthScene } from '../../kit/pixel-synth/index.js';
import {
  makeOpticalCardAtom,
  makeOpticalControlAtom,
  rectOf,
  runOpticalPipeline,
  synthToPixelImage,
} from './_helpers.js';

describe('L0 optical-deep (v1): strict boundary & bidirectional mutation-killer guards', () => {
  it('locks measurePillOpticalDetails scaleFactor (0,10], isWrappedActionLink, orientedQuad & image bounds guards', () => {
    const base = renderControlPillPng({
      canvasWidth: 200,
      canvasHeight: 200,
      canvasBg: [241, 245, 249, 1],
      boxX: 40,
      boxY: 82,
      boxWidth: 120,
      boxHeight: 36,
      radii: 6,
      fill: [15, 23, 42, 1],
      template: 'HE',
      textColor: [255, 255, 255, 1],
      textWidth: 64,
      textHeight: 16,
      ssaaFactor: 2,
    });
    const img = synthToPixelImage(base);
    const atom = makeOpticalControlAtom('mp-guard', rectOf(40, 82, 120, 36), { text: 'SAVE' });
    const opts = { bgDiffThreshold: 16, inkDiffThreshold: 28 };

    // scaleFactor bounds: 0 throws, 10.1 throws, 10 valid (on appropriately sized image)
    expect(() => measurePillOpticalDetails(atom, img, 0, 'px', opts)).toThrow(RangeError);
    expect(() => measurePillOpticalDetails(atom, img, 10.1, 'px', opts)).toThrow(RangeError);
    const bigImg = createPixelImage(400, 200, [241, 245, 249, 255]);
    const scaledAtom = makeOpticalControlAtom('mp-10x', rectOf(4, 4, 20, 12), { text: 'HI' });
    expect(measurePillOpticalDetails(scaledAtom, bigImg, 10, 'px', opts)).toBeNull(); // no ink, did not throw!

    // Positive control returns non-null measurement
    expect(measurePillOpticalDetails(atom, img, 1, 'px', opts)).not.toBeNull();
    // isWrappedActionLink & orientedQuad MUST return null
    expect(
      measurePillOpticalDetails({ ...atom, isWrappedActionLink: true }, img, 1, 'px', opts),
    ).toBeNull();
    expect(
      measurePillOpticalDetails(
        { ...atom, orientedQuad: [40, 82, 160, 86, 158, 122, 38, 118] },
        img,
        1,
        'px',
        opts,
      ),
    ).toBeNull();
    // Out-of-bounds rect edges (left < 0, top < 0, right > width+0.5, bottom > height+0.5) return null
    expect(
      measurePillOpticalDetails({ ...atom, rect: rectOf(-1, 82, 120, 36) }, img, 1, 'px', opts),
    ).toBeNull();
    expect(
      measurePillOpticalDetails({ ...atom, rect: rectOf(40, -1, 120, 36) }, img, 1, 'px', opts),
    ).toBeNull();
    expect(
      measurePillOpticalDetails({ ...atom, rect: rectOf(100, 82, 120, 36) }, img, 1, 'px', opts),
    ).toBeNull();
    expect(
      measurePillOpticalDetails({ ...atom, rect: rectOf(40, 180, 120, 36) }, img, 1, 'px', opts),
    ).toBeNull();
    // Exact valid edge left=0, top=0, right=200 stays evaluable (kills `<` -> `<=` on left/top!)
    const edgeScene = renderControlPillPng({
      canvasWidth: 200,
      canvasHeight: 200,
      canvasBg: [241, 245, 249, 1],
      boxX: 0,
      boxY: 0,
      boxWidth: 120,
      boxHeight: 36,
      radii: 0,
      fill: [15, 23, 42, 1],
      template: 'HE',
      textColor: [255, 255, 255, 1],
      textWidth: 64,
      textHeight: 16,
      ssaaFactor: 2,
    });
    const edgeAtom = makeOpticalControlAtom('mp-zero-origin', rectOf(0, 0, 120, 36), { text: 'SAVE' });
    expect(
      measurePillOpticalDetails(edgeAtom, synthToPixelImage(edgeScene), 1, 'px', opts),
    ).not.toBeNull();
  });

  it('locks probePillWallAndFill minimum box width/height (20x12) and top-edge outerBg sampling knife-edges', () => {
    const img = createPixelImage(120, 80, [240, 244, 248, 255]);
    const paintBox = (x0: number, y0: number, w: number, h: number) => {
      for (let y = y0; y < y0 + h; y++) {
        for (let x = x0; x < x0 + w; x++) {
          const idx = (y * img.width + x) * 4;
          img.data[idx] = 15;
          img.data[idx + 1] = 23;
          img.data[idx + 2] = 42;
          img.data[idx + 3] = 255;
        }
      }
    };
    // Exact 20x12 box succeeds; 19x12 and 20x11 return null (kills M-001/M-002/M-003 in wall.ts)
    paintBox(30, 30, 20, 12);
    expect(probePillWallAndFill(makeOpticalControlAtom('w20h12', rectOf(30, 30, 20, 12)), img, 1, 16)).not.toBeNull();
    expect(probePillWallAndFill(makeOpticalControlAtom('w19h12', rectOf(30, 30, 19, 12)), img, 1, 16)).toBeNull();
    expect(probePillWallAndFill(makeOpticalControlAtom('w20h11', rectOf(30, 30, 20, 11)), img, 1, 16)).toBeNull();

    // Box starting at y=2 samples outTopY = y-2 = 0 (distinguishes >= 2 vs > 2 / >= 3!)
    const topImg = createPixelImage(120, 80, [240, 244, 248, 255]);
    // Paint row y=1 dark (matching box) while row y=0 is light canvas bg:
    // outTopY = rawY0 >= 2 ? rawY0 - 2 : rawY0 => at rawY0=2, outTopY=0 (light bg -> distinct surface!)
    for (let x = 0; x < 120; x++) {
      const idx = (1 * 120 + x) * 4;
      topImg.data[idx] = 15;
      topImg.data[idx + 1] = 23;
      topImg.data[idx + 2] = 42;
    }
    for (let y = 2; y < 30; y++) {
      for (let x = 20; x < 100; x++) {
        const idx = (y * 120 + x) * 4;
        topImg.data[idx] = 15;
        topImg.data[idx + 1] = 23;
        topImg.data[idx + 2] = 42;
      }
    }
    const wallAtY2 = probePillWallAndFill(makeOpticalControlAtom('y2-box', rectOf(20, 2, 80, 28)), topImg, 1, 16);
    expect(wallAtY2).not.toBeNull();
    expect(wallAtY2!.hasDistinctSurface).toBe(true);
    expect(wallAtY2!.outerBg[0]).toBeGreaterThan(200);
  });

  it('locks single.ts thin-stroke CJK AA gates (fontSize <= 14, fontWeight <= 500, CJK regex & CSS WCAG >= min)', () => {
    const cjkImg = synthToPixelImage(
      renderControlPillPng({
        canvasWidth: 220,
        canvasHeight: 200,
        canvasBg: [226, 232, 240, 1],
        boxX: 40,
        boxY: 82,
        boxWidth: 140,
        boxHeight: 36,
        radii: 6,
        fill: [255, 255, 255, 1],
        stroke: { color: [148, 163, 184, 1], width: 1 },
        template: 'cjk-sparse',
        textColor: [135, 140, 150, 1],
        textWidth: 72,
        textHeight: 14,
        ssaaFactor: 2,
      }),
    );

    // Exact boundary fontSizePx=14 & fontWeight=500 with dark CSS textColorRgb -> EXEMPT (0 FP)
    const passAtom = makeOpticalControlAtom('cjk-14-500', rectOf(40, 82, 140, 36), {
      text: '一二',
      fontSizePx: 14,
      fontWeight: 500,
      textColorRgb: [15, 23, 42],
    });
    const passRes = runOpticalPipeline({ atoms: [passAtom], image: cjkImg, viewport: { width: 220, height: 200 } });
    expectCleanWithExecutionProof(
      { analysis: passRes, atoms: [passAtom] },
      { expectedTargets: ['cjk-14-500'], requireOpticalExecuted: true },
    );

    // Flip each gate past its knife-edge -> MUST fire low-contrast-text!
    const rejectCases: ReadonlyArray<{ readonly id: string; readonly patch: Partial<VisualAtom> }> = [
      { id: 'cjk-fs15', patch: { fontSizePx: 15 } },
      { id: 'cjk-fw550', patch: { fontWeight: 550 } },
      { id: 'latin-no-cjk', patch: { text: 'AB' } },
      { id: 'cjk-low-css', patch: { textColorRgb: [140, 140, 140] } },
    ];
    for (const rc of rejectCases) {
      const atom = makeOpticalControlAtom(rc.id, rectOf(40, 82, 140, 36), {
        text: '一二',
        fontSizePx: 14,
        fontWeight: 500,
        textColorRgb: [15, 23, 42],
        ...rc.patch,
      });
      const res = runOpticalPipeline({ atoms: [atom], image: cjkImg, viewport: { width: 220, height: 200 } });
      expectFindingContract(res.findings, {
        rule: 'low-contrast-text',
        subject: rc.id,
        axis: 'optical',
        signedDelta: -1.1,
        tolerance: 0.6,
      });
    }
  });

  it('locks card-surface non-card filter, 40x40 min screenshot gate & dark-glare 128px/524288px exact caps', () => {
    // 1. evaluateCardSurfaceBoundaries: tiny 39x39 screenshot skips; non-card atom is never flagged
    const tiny39 = createPixelImage(39, 39, [254, 254, 254, 255]);
    for (let x = 0; x < 39; x++) {
      const idx = (35 * 39 + x) * 4;
      tiny39.data[idx] = 10;
      tiny39.data[idx + 1] = 10;
      tiny39.data[idx + 2] = 10;
    }
    const card39 = makeOpticalCardAtom('c39', rectOf(8, 8, 20, 20));
    const findings39: LayoutFinding[] = [];
    evaluateCardSurfaceBoundaries([card39], tiny39, 1, 'px', 'en', new Uint8Array(1), findings39);
    expect(findings39).toHaveLength(0);

    // 160x120 screenshot WITH melted card (>=120x60) flags card while ignoring non-card control atom
    const img160 = createPixelImage(160, 120, [254, 254, 254, 255]);
    for (let y = 96; y < 120; y++) {
      for (let x = 0; x < 160; x++) {
        const idx = (y * 160 + x) * 4;
        img160.data[idx] = 15;
        img160.data[idx + 1] = 23;
        img160.data[idx + 2] = 42;
      }
    }
    const melted120 = makeOpticalCardAtom('c120', rectOf(16, 12, 128, 68));
    const notCard120 = makeOpticalControlAtom('btn120', rectOf(16, 12, 128, 68), { text: 'OK' });
    const findings160: LayoutFinding[] = [];
    evaluateCardSurfaceBoundaries([notCard120, melted120], img160, 1, 'px', 'en', new Uint8Array(2), findings160);
    expect(findings160.map((f) => f.subject.id)).toEqual(['c120']);

    // 2. dark-surface-glare exact MAX_GLARE_ROI_DIM_PX=128 & MAX_GLARE_TOTAL_PIXELS=524,288 boundary
    expect(MAX_GLARE_ROIS).toBe(32);
    expect(MAX_GLARE_ROI_DIM_PX).toBe(128);
    expect(MAX_GLARE_TOTAL_PIXELS).toBe(524_288);
    // 32 non-overlapping 64x64 logical icons @ 2x = 128x128 physical each => 32 * 16,384 = 524,288 exact!
    const darkBig = createPixelImage(1200, 700, [10, 12, 18, 255]);
    const exact32: VisualAtom[] = [];
    for (let i = 0; i < 32; i++) {
      const col = i % 8;
      const row = Math.floor(i / 8);
      exact32.push(
        makeOpticalControlAtom(`g32-${i}`, rectOf(10 + col * 72, 10 + row * 72, 64, 64), {
          tag: 'img',
          role: 'img',
          text: '',
          controlTag: 'icon-button',
          isGraphicControl: true,
        }),
      );
    }
    const exactRes = analyzeDarkSurfaceGlare({
      screenshot: darkBig,
      atoms: exact32,
      viewport: { width: 600, height: 350 },
      scaleFactor: 2,
    });
    expect(exactRes.state).toBe('measured');
    expect(exactRes.roisEvaluated).toBe(32);
    expect(exactRes.roisTruncated).toBe(0);
    expect(exactRes.totalPixelsProcessed).toBe(524_288);

    // 3. peers.ts vertical-stack & translucent-over-media exclusions in pill-group-text-padding-drift
    const peerScene = renderSynthScene({
      width: 360,
      height: 200,
      ssaaFactor: 2,
      background: [241, 245, 249, 1],
      boxes: [
        { id: 'b1', x: 30, y: 80, width: 120, height: 40, radii: 8, fill: [15, 23, 42, 1] },
        { id: 'b2', x: 180, y: 80, width: 120, height: 40, radii: 8, fill: [15, 23, 42, 1] },
      ],
      glyphs: [
        { id: 't1', template: 'HE', x: 60, y: 90, width: 60, height: 18, color: [255, 255, 255, 1], containerBoxId: 'b1' },
        { id: 't2', template: 'HE', x: 210, y: 92.5, width: 60, height: 18, color: [255, 255, 255, 1], containerBoxId: 'b2' },
      ],
    });
    const peerImg = synthToPixelImage(peerScene);
    const a1 = makeOpticalControlAtom('excl-1', rectOf(30, 80, 120, 40), { text: 'SAVE', controlTag: 'pill' });
    const a2 = makeOpticalControlAtom('excl-2', rectOf(180, 80, 120, 40), {
      text: 'NEXT',
      controlTag: 'pill',
      isVerticalStackControl: true,
    });
    const exclRes = runOpticalPipeline({ atoms: [a1, a2], image: peerImg, viewport: { width: 360, height: 200 } });
    expectCleanWithExecutionProof(
      { analysis: exclRes, atoms: [a1, a2] },
      { expectedTargets: ['excl-1', 'excl-2'], requireOpticalExecuted: true, minOpticalEvaluated: 2 },
    );
  });
});
