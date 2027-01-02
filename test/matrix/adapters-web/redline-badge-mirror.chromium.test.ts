import { afterAll, describe, expect, it } from 'vitest';
import { clearRailCanvasOverlayInBrowser } from '../../../src/adapters/web/programs/clearRailCanvasOverlayInBrowser.js';
import { renderRailCanvasOverlayInBrowser } from '../../../src/adapters/web/programs/renderRailCanvasOverlayInBrowser.js';
import { renderRedlinePngBuffer } from '../../../src/core/offscreen-redline.js';
import { decodePng, encodePng } from '../../../src/core/png-codec.js';
import { placeRedlineBadge } from '../../../src/core/redline-badge-layout.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { OverlayDto } from '../../../src/core/types/l0/overlay.js';
import {
  closeSharedBrowser,
  setDeterministicHtml,
  withIsolatedPage,
} from '../../kit/browser-pool/index.js';

function makeBox(left: number, top: number, width: number, height: number): BoxRect {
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

function makeDenseClusterDto(): OverlayDto {
  // Four findings anchored at the exact same (x=80, top=120, bottom=152) slot so their default
  // rawAbove badges collide 100% unless collision-avoidance placement shifts them apart.
  const sharedRect = makeBox(80, 120, 160, 32);
  const anchorRect = makeBox(80, 60, 160, 32);
  return {
    hudTitle: 'REDLINE MIRROR HUD',
    metrics: {
      gridScore: 62,
      strongXRails: 1,
      strongYRails: 1,
      findingCount: 4,
      totalAtoms: 8,
    },
    xRails: [{ coord: 80, weight: 4 }],
    yRails: [{ coord: 120, weight: 4 }],
    findings: [
      {
        id: 'F-1',
        rule: 'x-rail-left-drift',
        axis: 'x',
        severity: 'error',
        deltaPx: 6,
        badgeText: 'F-1 x-drift (+6px)',
        subjectRect: sharedRect,
        anchorRect,
        railCoord: 80,
      },
      {
        id: 'F-2',
        rule: 'y-rail-row-misalign',
        axis: 'y',
        severity: 'error',
        deltaPx: 5,
        badgeText: 'F-2 y-drift (+5px)',
        subjectRect: sharedRect,
        anchorRect,
        railCoord: 120,
      },
      {
        id: 'F-3',
        rule: 'row-height-inconsistent',
        axis: 'size',
        severity: 'warn',
        deltaPx: 8,
        badgeText: 'F-3 height (+8px)',
        subjectRect: sharedRect,
        anchorRect,
      },
      {
        id: 'F-4',
        rule: 'x-rail-right-drift',
        axis: 'x',
        severity: 'warn',
        deltaPx: 4,
        badgeText: 'F-4 right (+4px)',
        subjectRect: sharedRect,
        anchorRect,
        railCoord: 240,
      },
    ],
  };
}

function rectOverlapArea(
  a: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  b: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
): number {
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return ox > 0 && oy > 0 ? ox * oy : 0;
}

afterAll(async () => {
  await closeSharedBrowser();
});

describe('Web redline canvas badge collision-avoidance mirror vs Node offscreen-redline (shared Chromium)', () => {
  it('verifies browser renderRailCanvasOverlayInBrowser executes collision-free badge layout matching Node placeRedlineBadge and renders distinct offscreen badge pixels', async () => {
    const dto = makeDenseClusterDto();

    await withIsolatedPage({ viewport: { width: 800, height: 480 } }, async (page) => {
      await setDeterministicHtml(
        page,
        '<main style="width: 800px; height: 480px; background: #ffffff;"></main>',
      );

      // Capture exact badge rectangles painted by renderRailCanvasOverlayInBrowser via Canvas2D fillRect/fillText hook
      const browserBadges = await page.evaluate(
        ({ renderSrc, payload }) => {
          const badgeDraws: Array<{ x: number; y: number; w: number; h: number; fill: string; label?: string }> = [];
          let hudBox: { x: number; y: number; w: number; h: number } | undefined;
          const origFillRect = CanvasRenderingContext2D.prototype.fillRect;
          const origFillText = CanvasRenderingContext2D.prototype.fillText;

          CanvasRenderingContext2D.prototype.fillRect = function (x, y, w, h) {
            const fill = String(this.fillStyle).toLowerCase();
            if (fill === '#dc2626' || fill === '#d97706') {
              badgeDraws.push({ x, y, w, h, fill });
            } else if (fill.startsWith('rgba(15, 23, 42') && h === 22) {
              hudBox = { x, y, w, h };
            }
            return origFillRect.call(this, x, y, w, h);
          };
          CanvasRenderingContext2D.prototype.fillText = function (text, x, y, maxWidth) {
            if (badgeDraws.length > 0 && String(this.fillStyle).toLowerCase() === '#ffffff') {
              badgeDraws[badgeDraws.length - 1].label = String(text);
            }
            return origFillText.call(this, text, x, y, maxWidth);
          };

          try {
            const renderFn = new Function(`return (${renderSrc});`)() as (p: unknown) => void;
            renderFn(payload);
          } finally {
            CanvasRenderingContext2D.prototype.fillRect = origFillRect;
            CanvasRenderingContext2D.prototype.fillText = origFillText;
          }

          const canvas = document.querySelector<HTMLCanvasElement>('[data-spatial-redline-layer="true"]');
          return {
            hasCanvas: Boolean(canvas),
            canvasW: canvas?.width ?? 0,
            canvasH: canvas?.height ?? 0,
            hudBox,
            badgeDraws,
          };
        },
        {
          renderSrc: renderRailCanvasOverlayInBrowser.toString(),
          payload: { dto, options: { showGlobalRails: true, showHud: true } },
        },
      );

      expect(browserBadges.hasCanvas).toBe(true);
      expect(browserBadges.canvasW).toBe(800);
      expect(browserBadges.canvasH).toBe(480);
      expect(browserBadges.badgeDraws.length).toBe(4);

      // 1. Every pair of browser-rendered badges MUST have strictly zero overlap (kills M21!)
      for (let i = 0; i < browserBadges.badgeDraws.length; i++) {
        const bi = browserBadges.badgeDraws[i];
        expect(bi.label).toBe(dto.findings[i].badgeText);
        for (let j = i + 1; j < browserBadges.badgeDraws.length; j++) {
          const bj = browserBadges.badgeDraws[j];
          expect(rectOverlapArea(bi, bj)).toBe(0);
        }
      }

      // 2. Mirror parity against Node SSOT `placeRedlineBadge` using identical measured badge widths
      const nodePlaced: Array<{ x: number; y: number; w: number; h: number }> = browserBadges.hudBox
        ? [{ ...browserBadges.hudBox }]
        : [];
      for (let i = 0; i < dto.findings.length; i++) {
        const f = dto.findings[i];
        const b = browserBadges.badgeDraws[i];
        const expected = placeRedlineBadge({
          anchorX: f.subjectRect.left,
          anchorTop: f.subjectRect.top,
          anchorBottom: f.subjectRect.bottom,
          badgeW: b.w,
          badgeH: b.h,
          minX: 6,
          maxX: 800 - b.w - 6,
          minY: 6,
          maxY: 480 - b.h - 6,
          gap: 4,
          placed: nodePlaced,
        });
        expect(expected.overlapped).toBe(false);
        expect(b.x).toBe(expected.x);
        expect(b.y).toBe(expected.y);
        nodePlaced.push({ x: expected.x, y: expected.y, w: expected.w, h: expected.h });
      }

      // 3. Verify Node offscreen PNG renderer actually paints vivid red/amber pixels & white badge text
      const blankWhitePng = encodePng({
        width: 800,
        height: 480,
        data: new Uint8ClampedArray(800 * 480 * 4).fill(255),
      });
      const offscreenPng = renderRedlinePngBuffer(blankWhitePng, dto, {
        scaleFactor: 1,
        showGlobalRails: true,
        showHud: true,
      });
      const decodedOff = decodePng(offscreenPng);
      expect(decodedOff.width).toBe(800);
      expect(decodedOff.height).toBe(480);

      let redBadgePixels = 0;
      let amberBadgePixels = 0;
      for (let p = 0; p < decodedOff.data.length; p += 4) {
        const r = decodedOff.data[p];
        const g = decodedOff.data[p + 1];
        const b = decodedOff.data[p + 2];
        if (r > 190 && g < 60 && b < 60) redBadgePixels += 1;
        else if (r > 190 && g > 90 && g < 150 && b < 40) amberBadgePixels += 1;
      }
      // Two error badges + two warn badges must paint substantial red & amber badge regions
      expect(redBadgePixels).toBeGreaterThan(800);
      expect(amberBadgePixels).toBeGreaterThan(800);

      // 4. Clearing browser overlay leaves zero redline canvas or style nodes
      await page.evaluate(clearRailCanvasOverlayInBrowser, {});
      const residual = await page.evaluate(() => ({
        canvas: document.querySelectorAll('[data-spatial-redline-layer]').length,
        style: document.querySelectorAll('[data-spatial-redline-style]').length,
      }));
      expect(residual).toEqual({ canvas: 0, style: 0 });
    });
  });
});
