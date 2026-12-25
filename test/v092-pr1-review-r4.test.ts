import { describe, expect, it } from 'vitest';
import { measureHaloAnnulusContrast } from '../src/core/optical/v2/halo.js';
import { createColumnVerticalEnclosureIndex } from '../src/core/optical/v2/halo-column-index.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import type { PixelImage } from '../src/core/png-codec.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { BoxRect } from '../src/core/types/bounds.js';
import type { ProbeVerdict } from '../src/core/types/l0/extensions.js';
import type { ExtractedPageContext } from '../src/core/types/observation.js';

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

function makeSolidImage(width: number, height: number, r: number, g: number, b: number): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return { width, height, data };
}

function setPixel(img: PixelImage, x: number, y: number, r: number, g: number, b: number): void {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const idx = (y * img.width + x) * 4;
  img.data[idx] = r;
  img.data[idx + 1] = g;
  img.data[idx + 2] = b;
  img.data[idx + 3] = 255;
}

describe('v0.9.2 PR1 Round-4 Review Fixes', () => {
  it('[Review-R4-1] prunes bimodal micro-perturbed stripes via 2-sub-balls, never starves bottom enclosed pocket, and returns tri-state budget-exhausted', () => {
    const width = 24;
    const height = 524;
    const roiX = 6;
    const roiY = 6;
    const roiW = 12;
    const roiH = 512;
    const img = makeSolidImage(width, height, 255, 255, 255);

    // Top halo border rows y = 4, 5 across x = 6..20
    for (let y = 4; y <= 5; y++) {
      for (let x = 6; x <= 20; x++) {
        setPixel(img, x, y, 0, 0, 0);
      }
    }

    const rowLightColor = (j: number): [number, number, number] => {
      if (j <= 255) {
        return [216 + (j % 8), 216 + (Math.floor(j / 8) % 8), 212 + (Math.floor(j / 64) % 16)];
      }
      if (j <= 496) {
        return j % 2 === 0 ? [246, 220, 220 + (j % 3)] : [220, 246, 220 + (j % 3)];
      }
      if (j === 497) return [255, 255, 255];
      if (j === 498 || j === 511) return [0, 0, 0];
      return [255, 255, 255 - (511 - j)];
    };

    for (let j = 0; j < roiH; j++) {
      const y = roiY + j;
      const light = rowLightColor(j);
      for (let x = 6; x <= 20; x++) {
        const isBlackCol = Math.floor((x - 6) / 3) % 2 === 0;
        const c = isBlackCol ? ([0, 0, 0] as const) : light;
        setPixel(img, x, y, c[0], c[1], c[2]);
      }
    }

    // 1. Direct index check on column x = 10: all 12 bottom pocket pixels (j = 499..510) MUST be 'enclosed'
    let totalVisits = 0;
    const query = createColumnVerticalEnclosureIndex(img, roiX, roiW, roiY - 4, roiH + 8, () => {
      totalVisits++;
    });
    for (let j = 0; j < roiH; j++) {
      const y = roiY + j;
      const c = rowLightColor(j);
      if (j === 498 || j === 511) continue;
      const verdict = query(10, y, c, [0, 0, 0]);
      if (j >= 499 && j <= 510) {
        expect(verdict).toBe('enclosed');
      } else {
        expect(verdict).toBe('not-enclosed');
      }
    }
    expect(totalVisits).toBeLessThan(20_000);

    // 2. Full measureHaloAnnulusContrast must detect protectiveHaloDetected=true, truncated=undefined, P15 ~ 20.99
    const halo = measureHaloAnnulusContrast(img, makeRect(roiX, roiY, roiW, roiH), 1, {
      distantBg: [255, 255, 255],
    });
    expect(halo).not.toBeNull();
    expect(halo!.truncated).toBeUndefined();
    expect(halo!.protectiveHaloDetected).toBe(true);
    expect(halo!.haloContrastRatio).toBeGreaterThan(20);

    // 3. Explicit tiny per-query budget (maxQueryVisits=2) returns tri-state 'budget-exhausted' (never 'not-enclosed')
    const tightQuery = createColumnVerticalEnclosureIndex(
      img,
      roiX,
      roiW,
      roiY - 4,
      roiH + 8,
      undefined,
      2,
    );
    expect(tightQuery(10, roiY + 100, rowLightColor(100), [0, 0, 0])).toBe('budget-exhausted');
  });

  it('[Review-R4-2] revokes contrastPassedAtomIds only by real action atomId, never colliding with synthetic witness.subject.id', () => {
    const width = 300;
    const height = 220;
    const img = makeSolidImage(width, height, 255, 255, 255);

    // Top failing action #a (gray #aaa text bars, y = 20..50)
    for (let y = 28; y < 40; y++) {
      for (let x = 40; x < 220; x++) {
        if (x % 6 < 2) setPixel(img, x, y, 0xaa, 0xaa, 0xaa);
      }
    }
    // Bottom passing atom #b (black #000 text bars, y = 120..160)
    for (let y = 132; y < 146; y++) {
      for (let x = 40; x < 220; x++) {
        if (x % 6 < 2) setPixel(img, x, y, 0, 0, 0);
      }
    }

    const atomB: VisualAtom = {
      id: 'b',
      kind: 'control',
      subKind: 'nav-link',
      tag: 'a',
      label: 'Link B',
      text: 'Link B',
      selector: '#b',
      regionId: 'main',
      ancestorAtomIds: [],
      hasDistinctSurface: false,
      fontSizePx: 14,
      rect: makeRect(30, 120, 220, 40),
    };

    const context: ExtractedPageContext = {
      key: {
        ordinal: 0,
        requested: 'http://127.0.0.1/id-collision',
        effective: 'http://127.0.0.1/id-collision',
        platform: 'web',
        profile: 'default',
        width,
        height,
        scheme: 'no-preference',
        motion: 'no-preference',
        step: 0,
        fold: 0,
        scrollX: 0,
        scrollY: 0,
        layerPath: [],
      },
      generation: 1,
      frameId: 'frame:0',
      unit: 'px',
      scaleFactor: 1,
      scopes: [],
      atoms: [atomB],
      targets: { state: 'not-run', reason: 'not-requested' },
      masks: { state: 'measured', data: [], truncated: false },
      witnesses: {
        state: 'measured',
        truncated: false,
        data: [
          {
            kind: 'action',
            frameId: 'frame:0',
            subject: {
              // Synthetic witness ID happens to match atomB.id ('b'), while atomId is undefined!
              id: 'b',
              scope: 'doc:0',
              container: 'main',
              selector: '#a',
              label: 'Link A',
              rect: makeRect(30, 20, 220, 36),
            },
            lines: [makeRect(36, 24, 200, 22)],
            size: 14,
            weight: 400,
            wall: false,
            enabled: true,
          },
        ],
      },
      styles: { state: 'not-run', reason: 'not-requested' },
      workspace: { state: 'not-run', reason: 'not-requested' },
      stats: { probedOpticalAtomIds: ['b'] },
    };

    for (const opticalV2 of [false, true]) {
      const verdicts: ProbeVerdict[] = [];
      const res = analyzeAtomsAndOptical({
        atoms: [atomB],
        viewport: { width, height },
        decodedScreenshot: img,
        stats: { probedOpticalAtomIds: ['b'] },
        extendedChecks: true,
        opticalV2,
        extendedContext: context,
        probeVerdictsOut: verdicts,
      });
      expect(verdicts).toHaveLength(1);
      expect(verdicts[0].state).toBe('failed');
      expect(res.findings.some((f) => f.rule === 'low-contrast-text' && f.subject.selector === '#a')).toBe(true);
      // Real atom 'b' must NOT be revoked by unlinked witness with synthetic id 'b'
      expect(res.coverage?.optical.contrastPassedAtomIds).toEqual(['b']);
    }
  });
});
