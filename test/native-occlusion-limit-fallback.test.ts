import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MAX_OPTICAL_OCCLUSIONS,
  analyzeAtomsAndOptical,
  analyzeCaptureSnapshot,
  createOpticalOcclusionIndex,
  createPixelImage,
  encodePng,
  loadIosDumpSnapshots,
  scanMobileTarget,
  validateOpticalOcclusions,
  type BoxRect,
  type CaptureSnapshot,
  type PixelImage,
  type VisualAtom,
} from '../src/index.js';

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

function makeButtonAtom(id: string, rect: BoxRect, label: string): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'Button',
    label,
    selector: `Button#${id}`,
    regionId: 'root',
    ancestorAtomIds: [],
    rect,
    isPillCandidate: true,
    hasDistinctSurface: true,
  };
}

function fillRect(
  img: PixelImage,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgba: readonly [number, number, number, number],
): void {
  const xEnd = Math.min(img.width, Math.max(0, Math.round(x0 + w)));
  const yEnd = Math.min(img.height, Math.max(0, Math.round(y0 + h)));
  const xStart = Math.max(0, Math.round(x0));
  const yStart = Math.max(0, Math.round(y0));
  for (let y = yStart; y < yEnd; y++) {
    for (let x = xStart; x < xEnd; x++) {
      const idx = (y * img.width + x) * 4;
      img.data[idx] = rgba[0];
      img.data[idx + 1] = rgba[1];
      img.data[idx + 2] = rgba[2];
      img.data[idx + 3] = rgba[3];
    }
  }
}

/** Draw a high-contrast solid-filled pill with strongly top-biased text ink that reliably triggers `text-vertical-offcenter`. */
function drawOffcenterPill(img: PixelImage, rect: BoxRect): void {
  fillRect(img, rect.left, rect.top, rect.width, rect.height, [30, 64, 175, 255]);
  // White ink band shifted near the top edge (topGap ~3, bottomGap ~15 on a 28pt pill)
  fillRect(img, rect.left + 14, rect.top + 3, rect.width - 28, 10, [255, 255, 255, 255]);
}

function iosButton(x: number, y: number, width: number, height: number, label: string) {
  return {
    type: 'XCUIElementTypeButton',
    frame: { x, y, width, height },
    label,
    children: [],
  };
}

function buildFramelessPopoverTree(
  popoverButtonCount: number,
  extraBaseChildren: readonly Record<string, unknown>[] = [],
) {
  const popoverChildren = Array.from({ length: popoverButtonCount }, (_, i) =>
    iosButton((i % 16) * 28, Math.floor(i / 16) * 20, 24, 18, `pop-${i}`),
  );
  return {
    type: 'XCUIElementTypeApplication',
    frame: { x: 0, y: 0, width: 480, height: 680 },
    children: [
      iosButton(0, 0, 24, 18, 'behind'),
      iosButton(10, 650, 120, 24, 'clear'),
      ...extraBaseChildren,
      {
        type: 'XCUIElementTypePopover',
        children: popoverChildren,
      },
    ],
  };
}

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'ui-caliper-occ-fallback-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe('native occlusion limit conservative fallback', () => {
  it('handles 257 and 512 frameless iOS popover occlusions in scanMobileTarget while distinguishing disabledReason and emitting bilingual JSON/HTML reports', async () => {
    await withTempDir(async (dir) => {
      const pngPath = join(dir, 'shared.png');
      await writeFile(pngPath, encodePng(createPixelImage(480, 680, [255, 255, 255, 255])));

      for (const count of [257, 512]) {
        const treePath = join(dir, `tree-${count}.json`);
        await writeFile(treePath, JSON.stringify(buildFramelessPopoverTree(count)), 'utf8');

        // Adapter snapshot itself still preserves full un-truncated, un-merged masks
        const [rawBase, rawPopover] = await loadIosDumpSnapshots({
          treePath,
          screenshotPath: pngPath,
          scaleFactor: 1,
          splitDetectedLayers: true,
        });
        expect(rawBase.opticalOcclusions).toHaveLength(count);
        expect(rawPopover.opticalOcclusions).toBeUndefined();

        // 1) Default optical enabled: conservative fallback on affected base layer only; popover still runs optical
        const outEn = join(dir, `report-en-${count}`);
        const scanEn = await scanMobileTarget({
          platform: 'ios',
          treePath,
          screenshotPath: pngPath,
          scaleFactor: 1,
          splitDetectedLayers: true,
          lang: 'en',
          outDir: outEn,
          captureScreenshots: 'never',
        });

        expect(scanEn.results).toHaveLength(2);
        const [baseEn, popoverEn] = scanEn.results;
        expect(baseEn.analysis.coverage?.optical).toEqual({
          executed: false,
          disabledReason: 'occlusion-limit-exceeded',
          occlusionCount: count,
          occlusionLimit: MAX_OPTICAL_OCCLUSIONS,
          eligible: 2,
          skippedOccluded: 0,
          skippedTruncated: 0,
          evaluable: 0,
          evaluated: 0,
          insufficientEvidence: 0,
          occludedAtoms: [],
        });
        expect(baseEn.analysis.coverage?.geometry.railsExecuted).toBe(true);
        expect(baseEn.analysis.coverage?.geometry.spacingExecuted).toBe(true);

        // Unaffected overlay layer executes optical checks normally
        expect(popoverEn.analysis.coverage?.optical.executed).toBe(true);
        expect(popoverEn.analysis.coverage?.optical.disabledReason).toBeUndefined();
        expect(popoverEn.analysis.coverage?.optical.occlusionCount).toBeUndefined();
        expect(popoverEn.analysis.coverage?.optical.occlusionLimit).toBeUndefined();

        // English JSON & HTML passthrough
        expect(scanEn.reportJsonPath).toBeDefined();
        expect(scanEn.reportHtmlPath).toBeDefined();
        expect(scanEn.reportWriteErrors).toBeUndefined();
        const jsonEn = JSON.parse(await readFile(scanEn.reportJsonPath!, 'utf8'));
        expect(jsonEn[0].analysis.coverage.optical.disabledReason).toBe(
          'occlusion-limit-exceeded',
        );
        expect(jsonEn[0].analysis.coverage.optical.occlusionCount).toBe(count);
        expect(jsonEn[0].analysis.coverage.optical.occlusionLimit).toBe(
          MAX_OPTICAL_OCCLUSIONS,
        );
        expect(jsonEn[0].coverageSummary.optical).toMatchObject({
          state: 'not-run',
          executed: false,
          disabledReason: 'occlusion-limit-exceeded',
          occlusionCount: count,
          occlusionLimit: MAX_OPTICAL_OCCLUSIONS,
        });
        expect(jsonEn[0].coverageSummary.optical.label).toContain(
          `occlusion mask limit exceeded (${count}/${MAX_OPTICAL_OCCLUSIONS})`,
        );
        expect(jsonEn[1].coverageSummary.optical.state).toBe('measured');

        const htmlEn = await readFile(scanEn.reportHtmlPath!, 'utf8');
        expect(htmlEn).toContain(`occlusion mask limit exceeded (${count}/${MAX_OPTICAL_OCCLUSIONS})`);
        expect(htmlEn).toContain(`occlusion-limit-exceeded: ${count}/${MAX_OPTICAL_OCCLUSIONS}`);

        // Chinese JSON & HTML passthrough
        const outZh = join(dir, `report-zh-${count}`);
        const scanZh = await scanMobileTarget({
          platform: 'ios',
          treePath,
          screenshotPath: pngPath,
          scaleFactor: 1,
          splitDetectedLayers: true,
          lang: 'zh',
          outDir: outZh,
          captureScreenshots: 'never',
        });
        const jsonZh = JSON.parse(await readFile(scanZh.reportJsonPath!, 'utf8'));
        expect(jsonZh[0].coverageSummary.optical.label).toContain(
          `遮挡掩码超上限（${count}/${MAX_OPTICAL_OCCLUSIONS}）`,
        );
        const htmlZh = await readFile(scanZh.reportHtmlPath!, 'utf8');
        expect(htmlZh).toContain(`遮挡掩码超上限（${count}/${MAX_OPTICAL_OCCLUSIONS}）`);
        expect(htmlZh).toContain(`遮挡掩码超上限：${count}/${MAX_OPTICAL_OCCLUSIONS}`);

        // 2) Explicitly disabled optical: does not throw and preserves 'optical-disabled'
        const disabledScan = await scanMobileTarget({
          platform: 'ios',
          treePath,
          screenshotPath: pngPath,
          scaleFactor: 1,
          splitDetectedLayers: true,
          checkPillOptical: false,
        });
        expect(disabledScan.results).toHaveLength(2);
        expect(disabledScan.results[0].analysis.coverage?.optical).toMatchObject({
          executed: false,
          disabledReason: 'optical-disabled',
        });
        expect(disabledScan.results[0].analysis.coverage?.optical.occlusionCount).toBeUndefined();
        expect(disabledScan.results[0].analysis.coverage?.optical.occlusionLimit).toBeUndefined();

        // 3) No screenshot: preserves 'no-screenshot'
        const noShotScan = await scanMobileTarget({
          platform: 'ios',
          treePath,
          screenshotPath: undefined,
          scaleFactor: 1,
          splitDetectedLayers: true,
        });
        expect(noShotScan.results).toHaveLength(2);
        expect(noShotScan.results[0].analysis.coverage?.optical).toMatchObject({
          executed: false,
          disabledReason: 'no-screenshot',
        });
        expect(noShotScan.results[0].analysis.coverage?.optical.occlusionCount).toBeUndefined();
        expect(noShotScan.results[0].analysis.coverage?.optical.occlusionLimit).toBeUndefined();
      }
    });
  });

  it('preserves geometric findings without pixel overlap suppression or pixel sampling on the degraded layer', async () => {
    await withTempDir(async (dir) => {
      const clearPillRect = makeRect(20, 610, 120, 28);
      const img = createPixelImage(480, 680, [255, 255, 255, 255]);
      // Draw a clearly off-center pill at clearPillRect (which is NOT covered by the 257 popover buttons)
      drawOffcenterPill(img, clearPillRect);
      const pngPath = join(dir, 'shared-geom.png');
      await writeFile(pngPath, encodePng(img));

      // Add a NavigationBar heading overlapping a Button on pure-white (zero-ink) pixels.
      // Without occlusion-limit-exceeded fallback, `hasVisualOverlapInk` would suppress this empty-ink heading overlap.
      const extraBaseChildren = [
        {
          type: 'XCUIElementTypeNavigationBar',
          frame: { x: 0, y: 500, width: 480, height: 60 },
          children: [
            {
              type: 'XCUIElementTypeStaticText',
              frame: { x: 40, y: 510, width: 140, height: 28 },
              label: 'Section Heading',
              children: [],
            },
            iosButton(100, 514, 120, 28, 'OverlapBtn'),
          ],
        },
        iosButton(clearPillRect.left, clearPillRect.top, clearPillRect.width, clearPillRect.height, 'OffcenterPill'),
      ];

      const treePath = join(dir, 'tree-257-geom.json');
      await writeFile(
        treePath,
        JSON.stringify(buildFramelessPopoverTree(257, extraBaseChildren)),
        'utf8',
      );

      for (const checkPillOptical of [true, false]) {
        const { results } = await scanMobileTarget({
          platform: 'ios',
          treePath,
          screenshotPath: pngPath,
          scaleFactor: 1,
          splitDetectedLayers: true,
          checkPillOptical,
        });

        const base = results[0];
        // Geometric heading/button element-overlap is PRESERVED (hasVisualOverlapInk did NOT suppress it)
        const headingOverlap = base.analysis.findings.find(
          (f) =>
            f.rule === 'element-overlap' &&
            (f.subject.kind === 'heading' || f.anchor.kind === 'heading'),
        );
        expect(headingOverlap).toBeDefined();

        // Mobile geometric touch-target finding is preserved on the 24x18 base button
        expect(
          base.analysis.findings.some((f) => f.rule === 'touch-target-too-small'),
        ).toBe(true);

        // Zero optical findings emitted on the degraded layer (clearPillRect was NOT pixel-sampled)
        expect(base.analysis.findings.filter((f) => f.axis === 'optical')).toHaveLength(0);
      }
    });
  });

  it('keeps normal optical execution and occlusion skipping at 255 and 256 masks without bridging gaps', async () => {
    await withTempDir(async (dir) => {
      const clearPillRect = makeRect(20, 610, 120, 28);
      const img = createPixelImage(480, 680, [255, 255, 255, 255]);
      drawOffcenterPill(img, clearPillRect);
      const pngPath = join(dir, 'shared-control.png');
      await writeFile(pngPath, encodePng(img));

      for (const count of [255, 256]) {
        const treePath = join(dir, `tree-${count}.json`);
        await writeFile(
          treePath,
          JSON.stringify(
            buildFramelessPopoverTree(count, [
              iosButton(
                clearPillRect.left,
                clearPillRect.top,
                clearPillRect.width,
                clearPillRect.height,
                'OffcenterPill',
              ),
            ]),
          ),
          'utf8',
        );

        const { results } = await scanMobileTarget({
          platform: 'ios',
          treePath,
          screenshotPath: pngPath,
          scaleFactor: 1,
          splitDetectedLayers: true,
        });

        const base = results[0];
        expect(base.analysis.coverage?.optical.executed).toBe(true);
        expect(base.analysis.coverage?.optical.disabledReason).toBeUndefined();
        expect(base.analysis.coverage?.optical.skippedOccluded).toBe(1);
        expect(base.analysis.coverage?.optical.occludedAtoms).toEqual([
          expect.objectContaining({ label: 'Button "behind"', reason: 'occluded-full' }),
        ]);
        // Clear pill in unoccluded area is genuinely sampled and detects the off-center ink
        expect(
          base.analysis.findings.some((f) => f.rule === 'pill-text-vertical-asymmetry'),
        ).toBe(true);
      }
    });
  });

  it('keeps independent extraLayers frames fully optical-evaluated when base layer degrades', async () => {
    await withTempDir(async (dir) => {
      const baseShot = join(dir, 'base-shared.png');
      await writeFile(baseShot, encodePng(createPixelImage(480, 680, [255, 255, 255, 255])));

      const baseTree = join(dir, 'base-257.json');
      await writeFile(baseTree, JSON.stringify(buildFramelessPopoverTree(257)), 'utf8');

      // Independent extra frame with its own screenshot containing an off-center pill
      const extraPillRect = makeRect(60, 120, 140, 28);
      const extraImg = createPixelImage(480, 680, [255, 255, 255, 255]);
      drawOffcenterPill(extraImg, extraPillRect);
      const extraShot = join(dir, 'extra-frame.png');
      await writeFile(extraShot, encodePng(extraImg));

      const extraTree = join(dir, 'extra-frame.json');
      await writeFile(
        extraTree,
        JSON.stringify({
          type: 'XCUIElementTypeApplication',
          frame: { x: 0, y: 0, width: 480, height: 680 },
          children: [
            {
              type: 'XCUIElementTypeSheet',
              frame: { x: 40, y: 80, width: 400, height: 240 },
              children: [
                iosButton(
                  extraPillRect.left,
                  extraPillRect.top,
                  extraPillRect.width,
                  extraPillRect.height,
                  'ExtraOffcenter',
                ),
              ],
            },
          ],
        }),
        'utf8',
      );

      const { results } = await scanMobileTarget({
        platform: 'ios',
        treePath: baseTree,
        screenshotPath: baseShot,
        scaleFactor: 1,
        splitDetectedLayers: true,
        extraLayers: [
          {
            treePath: extraTree,
            screenshotPath: extraShot,
            label: 'Independent Sheet',
            kind: 'sheet',
          },
        ],
      });

      expect(results).toHaveLength(3);
      const [base, popover, extraSheet] = results;

      expect(base.analysis.coverage?.optical.executed).toBe(false);
      expect(base.analysis.coverage?.optical.disabledReason).toBe('occlusion-limit-exceeded');
      expect(base.analysis.coverage?.optical.occlusionCount).toBe(257);
      expect(base.analysis.coverage?.optical.occlusionLimit).toBe(MAX_OPTICAL_OCCLUSIONS);

      expect(popover.analysis.coverage?.optical.executed).toBe(true);
      expect(extraSheet.analysis.coverage?.optical.executed).toBe(true);
      expect(extraSheet.analysis.coverage?.optical.disabledReason).toBeUndefined();
      expect(
        extraSheet.analysis.findings.some((f) => f.rule === 'pill-text-vertical-asymmetry'),
      ).toBe(true);
    });
  });

  it('keeps strict >256 validation on direct core and runtime public entrypoints', async () => {
    const overCapMasks = Array.from({ length: MAX_OPTICAL_OCCLUSIONS + 1 }, (_, i) =>
      makeRect((i % 16) * 20, Math.floor(i / 16) * 16, 18, 14),
    );
    const viewport = { width: 480, height: 680 };
    const atom = makeButtonAtom('A-1', makeRect(20, 620, 120, 36), 'Save');
    const png = encodePng(createPixelImage(480, 680, [255, 255, 255, 255]));

    expect(() => validateOpticalOcclusions(overCapMasks)).toThrow(RangeError);
    expect(() => createOpticalOcclusionIndex(overCapMasks)).toThrow(RangeError);

    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [atom],
        viewport,
        platform: 'ios',
        opticalOcclusions: overCapMasks,
        checkPillOptical: false,
      }),
    ).toThrow(RangeError);

    const directSnapshot: CaptureSnapshot = {
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 1,
      target: 'ios://direct',
      title: 'Direct Snapshot',
      viewport: { id: 'ios-480x680', label: 'iOS', width: 480, height: 680 },
      atoms: [atom],
      opticalOcclusions: overCapMasks,
      rawScreenshotPng: png,
    };
    await expect(
      analyzeCaptureSnapshot(directSnapshot, { checkPillOptical: false }),
    ).rejects.toThrow(RangeError);

    // Malformed opticalOcclusionOverflow is also strictly rejected
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [atom],
        viewport,
        platform: 'ios',
        opticalOcclusionOverflow: { count: 256, limit: 256 },
      }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [atom],
        viewport,
        platform: 'ios',
        opticalOcclusionOverflow: { count: 300, limit: 257 },
      }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [atom],
        viewport,
        platform: 'ios',
        opticalOcclusions: [makeRect(0, 0, 20, 20)],
        opticalOcclusionOverflow: { count: 257, limit: 256 },
      }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [atom],
        viewport,
        platform: 'ios',
        opticalOcclusionOverflow: 'bad' as never,
      }),
    ).toThrow(TypeError);
  });
});
