import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadAndroidDumpSnapshots } from '../src/adapters/android/offline.js';
import { captureIosDeviceSnapshots } from '../src/adapters/ios/drivers.js';
import { loadIosDumpSnapshots } from '../src/adapters/ios/offline.js';
import { scanMobileTarget } from '../src/adapters/mobile.js';
import { validateBoxRect } from '../src/core/layer-rules.js';
import { analyzePillOpticalAlignment } from '../src/core/optical/analyze.js';
import { measurePillOpticalInImage } from '../src/core/optical/measure-pill.js';
import { createPixelImage, decodePng, encodePng, type PixelImage } from '../src/core/png-codec.js';
import { computeSharedFrameOpticalOcclusions } from '../src/adapters/native-layer-occlusions.js';
import type { BoxRect } from '../src/core/types/bounds.js';

function box(left: number, top: number, width: number, height: number): BoxRect {
  const right = Math.round((left + width) * 100) / 100;
  const bottom = Math.round((top + height) * 100) / 100;
  const w = Math.round((right - left) * 100) / 100;
  const h = Math.round((bottom - top) * 100) / 100;
  return {
    left,
    top,
    right,
    bottom,
    width: w,
    height: h,
    midX: Math.round((left + w / 2) * 100) / 100,
    midY: Math.round((top + h / 2) * 100) / 100,
  };
}

function rectsIntersect(a: BoxRect, b: BoxRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function rectContains(outer: BoxRect, inner: BoxRect): boolean {
  return (
    outer.left <= inner.left &&
    outer.top <= inner.top &&
    outer.right >= inner.right &&
    outer.bottom >= inner.bottom
  );
}

function fillRectPx(
  img: PixelImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgba: readonly [number, number, number, number],
): void {
  const lx = Math.max(0, Math.floor(x0));
  const ly = Math.max(0, Math.floor(y0));
  const rx = Math.min(img.width, Math.ceil(x1));
  const ry = Math.min(img.height, Math.ceil(y1));
  for (let y = ly; y < ry; y++) {
    for (let x = lx; x < rx; x++) {
      const idx = (y * img.width + x) * 4;
      img.data[idx] = rgba[0];
      img.data[idx + 1] = rgba[1];
      img.data[idx + 2] = rgba[2];
      img.data[idx + 3] = rgba[3];
    }
  }
}

/**
 * Paints a synthetic composited screenshot with an overlay surface and an off-center
 * dark pill + light glyph bar at `pillRect` (logical coordinates * scale).
 */
function buildCompositedOverlayPng(params: {
  readonly widthPx: number;
  readonly heightPx: number;
  readonly scale: number;
  readonly overlayRect: BoxRect;
  readonly pillRect: BoxRect;
  readonly unoccludedPillRect?: BoxRect;
}): Buffer {
  const { widthPx, heightPx, scale, overlayRect, pillRect, unoccludedPillRect } = params;
  const img = createPixelImage(widthPx, heightPx, [245, 247, 250, 255]);

  if (unoccludedPillRect) {
    // Cleanly centered unoccluded base button: white fill, crisp border, centered dark text band
    fillRectPx(
      img,
      unoccludedPillRect.left * scale,
      unoccludedPillRect.top * scale,
      unoccludedPillRect.right * scale,
      unoccludedPillRect.bottom * scale,
      [224, 232, 245, 255],
    );
    const inkTop = (unoccludedPillRect.top + 14) * scale;
    const inkBot = (unoccludedPillRect.bottom - 14) * scale;
    fillRectPx(
      img,
      (unoccludedPillRect.left + 16) * scale,
      inkTop,
      (unoccludedPillRect.right - 16) * scale,
      inkBot,
      [20, 28, 40, 255],
    );
  }

  // Painted overlay panel covering underlying base pixels
  fillRectPx(
    img,
    overlayRect.left * scale,
    overlayRect.top * scale,
    overlayRect.right * scale,
    overlayRect.bottom * scale,
    [255, 255, 255, 255],
  );

  // Overlay control at `pillRect` with deliberately bottom-shifted ink (optical defect)
  fillRectPx(
    img,
    pillRect.left * scale,
    pillRect.top * scale,
    pillRect.right * scale,
    pillRect.bottom * scale,
    [30, 64, 175, 255],
  );
  fillRectPx(
    img,
    (pillRect.left + 14) * scale,
    (pillRect.bottom - 12) * scale,
    (pillRect.right - 14) * scale,
    (pillRect.bottom - 4) * scale,
    [255, 255, 255, 255],
  );

  return encodePng(img);
}

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(resolve(tmpdir(), 'lrp-native-evidence-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe('Native shared-screenshot optical contamination reproduction & occlusion metadata', () => {
  it('reproduces identical pixel reads on Android base vs overlay at same coordinates and emits base opticalOcclusions', async () => {
    await withTempDir(async (dir) => {
      const density = 3;
      const overlayRect = box(20, 140, 180, 120); // px: [60, 420][600, 780]
      const sharedControlRect = box(30, 156, 150, 36); // px: [90, 468][540, 576]
      const unoccludedRect = box(30, 60, 150, 36); // px: [90, 180][540, 288]

      const xml = `<?xml version='1.0' encoding='UTF-8' ?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][1170,2532]" visible-to-user="true">
    <node index="0" class="android.widget.Button" text="TopAction" resource-id="com.demo.app:id/top_btn" clickable="true" bounds="[90,180][540,288]" visible-to-user="true" />
    <node index="1" class="android.widget.Button" text="BaseBehind" resource-id="com.demo.app:id/behind_btn" clickable="true" bounds="[90,468][540,576]" visible-to-user="true" />
  </node>
  <node index="1" class="android.widget.PopupWindow$PopupDecorView" package="com.demo.app" content-desc="ActionMenu" bounds="[60,420][600,780]" visible-to-user="true">
    <node index="0" class="android.widget.DropDownListView" bounds="[60,420][600,780]" visible-to-user="true">
      <node index="0" class="android.widget.CheckedTextView" text="PopupItem" bounds="[90,468][540,576]" visible-to-user="true" />
    </node>
  </node>
</hierarchy>`;

      const png = buildCompositedOverlayPng({
        widthPx: 1170,
        heightPx: 2532,
        scale: density,
        overlayRect,
        pillRect: sharedControlRect,
        unoccludedPillRect: unoccludedRect,
      });

      const treePath = resolve(dir, 'android.xml');
      const pngPath = resolve(dir, 'android.png');
      await writeFile(treePath, xml, 'utf8');
      await writeFile(pngPath, png);

      const snapshots = await loadAndroidDumpSnapshots({
        treePath,
        screenshotPath: pngPath,
        density,
        splitDetectedLayers: true,
      });

      expect(snapshots).toHaveLength(2);
      const [baseSnap, popupSnap] = snapshots;

      // Original PNG bytes are untouched and shared across layers
      expect(baseSnap.rawScreenshotPng?.equals(png)).toBe(true);
      expect(popupSnap.rawScreenshotPng?.equals(png)).toBe(true);

      // Reproduction: without core occlusion consumption, base and overlay controls at the same rect
      // sample the exact same composited pixels and yield identical optical metrics.
      const decoded = decodePng(png);
      const baseBehindAtom = baseSnap.atoms.find((a) => a.text === 'BaseBehind')!;
      const popupItemAtom = popupSnap.atoms.find((a) => a.text === 'PopupItem')!;
      expect(baseBehindAtom.rect).toEqual(sharedControlRect);
      expect(popupItemAtom.rect).toEqual(sharedControlRect);

      const opticalOpts = { bgDiffThreshold: 16, inkDiffThreshold: 28 };
      const baseMeasurement = measurePillOpticalInImage(
        baseBehindAtom,
        decoded,
        density,
        'dp',
        opticalOpts,
      );
      const popupMeasurement = measurePillOpticalInImage(
        popupItemAtom,
        decoded,
        density,
        'dp',
        opticalOpts,
      );
      expect(baseMeasurement).not.toBeNull();
      expect(popupMeasurement).not.toBeNull();
      expect(baseMeasurement!.pillRect).toEqual(popupMeasurement!.pillRect);
      expect(baseMeasurement!.inkRect).toEqual(popupMeasurement!.inkRect);
      expect(baseMeasurement!.asymmetry).toBe(popupMeasurement!.asymmetry);
      expect(baseMeasurement!.contrastRatio).toBe(popupMeasurement!.contrastRatio);

      // Baseline optical analyzer flags the occluded base control using the popup's pixels
      const baseOptical = analyzePillOpticalAlignment(baseSnap.atoms, decoded, density, 'dp');
      expect(baseOptical.findings.some((f) => f.subject.text === 'BaseBehind')).toBe(true);

      // Adapter evidence: base snapshot now carries exact logical-dp opticalOcclusions; topmost popup has none
      expect(baseSnap.opticalOcclusions).toEqual([overlayRect]);
      expect(popupSnap.opticalOcclusions).toBeUndefined();
      for (const rect of baseSnap.opticalOcclusions!) {
        validateBoxRect('android.base.opticalOcclusions', rect);
      }
      expect(rectContains(baseSnap.opticalOcclusions![0], baseBehindAtom.rect)).toBe(true);
      expect(rectsIntersect(baseSnap.opticalOcclusions![0], unoccludedRect)).toBe(false);
    });
  });

  it('reproduces identical pixel reads on iOS base vs popover at same coordinates and emits base opticalOcclusions', async () => {
    await withTempDir(async (dir) => {
      const scale = 3;
      const overlayRect = box(24, 160, 180, 120);
      const sharedControlRect = box(32, 176, 150, 36);
      const unoccludedRect = box(32, 80, 150, 36);

      const tree = {
        type: 'XCUIElementTypeApplication',
        name: 'DemoApp',
        rect: { x: 0, y: 0, width: 393, height: 852 },
        children: [
          {
            type: 'XCUIElementTypeButton',
            name: 'topBtn',
            label: 'TopAction',
            enabled: true,
            rect: { x: 32, y: 80, width: 150, height: 36 },
          },
          {
            type: 'XCUIElementTypeButton',
            name: 'behindBtn',
            label: 'BaseBehind',
            enabled: true,
            rect: { x: 32, y: 176, width: 150, height: 36 },
          },
          {
            type: 'XCUIElementTypePopover',
            name: 'ActionPopover',
            label: 'Actions',
            rect: { x: 24, y: 160, width: 180, height: 120 },
            children: [
              {
                type: 'XCUIElementTypeMenuItem',
                name: 'popItem',
                label: 'PopupItem',
                rect: { x: 32, y: 176, width: 150, height: 36 },
              },
            ],
          },
        ],
      };

      const png = buildCompositedOverlayPng({
        widthPx: 393 * scale,
        heightPx: 852 * scale,
        scale,
        overlayRect,
        pillRect: sharedControlRect,
        unoccludedPillRect: unoccludedRect,
      });

      const treePath = resolve(dir, 'ios.json');
      const pngPath = resolve(dir, 'ios.png');
      await writeFile(treePath, JSON.stringify(tree), 'utf8');
      await writeFile(pngPath, png);

      const snapshots = await loadIosDumpSnapshots({
        treePath,
        screenshotPath: pngPath,
        scaleFactor: scale,
        splitDetectedLayers: true,
      });

      expect(snapshots).toHaveLength(2);
      const [baseSnap, popoverSnap] = snapshots;

      expect(baseSnap.rawScreenshotPng?.equals(png)).toBe(true);
      expect(popoverSnap.rawScreenshotPng?.equals(png)).toBe(true);

      const decoded = decodePng(png);
      const baseBehindAtom = baseSnap.atoms.find((a) => a.text === 'BaseBehind')!;
      const popItemAtom = popoverSnap.atoms.find((a) => a.text === 'PopupItem')!;

      const opticalOpts = { bgDiffThreshold: 16, inkDiffThreshold: 28 };
      const baseMeasurement = measurePillOpticalInImage(
        baseBehindAtom,
        decoded,
        scale,
        'pt',
        opticalOpts,
      );
      const popMeasurement = measurePillOpticalInImage(
        popItemAtom,
        decoded,
        scale,
        'pt',
        opticalOpts,
      );
      expect(baseMeasurement).not.toBeNull();
      expect(popMeasurement).not.toBeNull();
      expect(baseMeasurement!.pillRect).toEqual(popMeasurement!.pillRect);
      expect(baseMeasurement!.inkRect).toEqual(popMeasurement!.inkRect);
      expect(baseMeasurement!.asymmetry).toBe(popMeasurement!.asymmetry);

      const baseOptical = analyzePillOpticalAlignment(baseSnap.atoms, decoded, scale, 'pt');
      expect(baseOptical.findings.some((f) => f.subject.text === 'BaseBehind')).toBe(true);

      expect(baseSnap.opticalOcclusions).toEqual([overlayRect]);
      expect(popoverSnap.opticalOcclusions).toBeUndefined();
      expect(rectContains(baseSnap.opticalOcclusions![0], baseBehindAtom.rect)).toBe(true);
      expect(rectsIntersect(baseSnap.opticalOcclusions![0], unoccludedRect)).toBe(false);
    });
  });
});

describe('Android occlusion geometry: full/partial/disjoint, nesting, window elevation, siblings, fractional density', () => {
  it('classifies full, partial, and disjoint base controls against Android overlay opticalOcclusions', async () => {
    await withTempDir(async (dir) => {
      // Viewport: 360x800dp @3x -> 1080x2400px
      // Overlay covers [60..240, 200..360]dp -> px [180,600][720,1080]
      const xml = `<?xml version='1.0' encoding='UTF-8' ?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][1080,2400]" visible-to-user="true">
    <node index="0" class="android.widget.Button" text="FullInside" clickable="true" bounds="[240,660][660,780]" visible-to-user="true" />
    <node index="1" class="android.widget.Button" text="PartialEdge" clickable="true" bounds="[60,720][300,840]" visible-to-user="true" />
    <node index="2" class="android.widget.Button" text="DisjointFar" clickable="true" bounds="[60,1200][420,1320]" visible-to-user="true" />
  </node>
  <node index="1" class="android.widget.PopupWindow$PopupDecorView" package="com.demo.app" bounds="[180,600][720,1080]" visible-to-user="true">
    <node index="0" class="android.widget.CheckedTextView" text="MenuRow" bounds="[210,630][690,750]" visible-to-user="true" />
  </node>
</hierarchy>`;

      const png = encodePng(createPixelImage(1080, 2400, [255, 255, 255, 255]));
      const treePath = resolve(dir, 'cover.xml');
      const pngPath = resolve(dir, 'cover.png');
      await writeFile(treePath, xml, 'utf8');
      await writeFile(pngPath, png);

      const [baseSnap, popupSnap] = await loadAndroidDumpSnapshots({
        treePath,
        screenshotPath: pngPath,
        density: 3,
      });

      expect(baseSnap.opticalOcclusions).toEqual([box(60, 200, 180, 160)]);
      expect(popupSnap.opticalOcclusions).toBeUndefined();

      const occ = baseSnap.opticalOcclusions![0];
      const fullAtom = baseSnap.atoms.find((a) => a.text === 'FullInside')!;
      const partialAtom = baseSnap.atoms.find((a) => a.text === 'PartialEdge')!;
      const disjointAtom = baseSnap.atoms.find((a) => a.text === 'DisjointFar')!;

      expect(rectContains(occ, fullAtom.rect)).toBe(true);
      expect(rectsIntersect(occ, partialAtom.rect)).toBe(true);
      expect(rectContains(occ, partialAtom.rect)).toBe(false);
      expect(rectsIntersect(occ, disjointAtom.rect)).toBe(false);
    });
  });

  it('tracks nested overlays and window elevation while refusing to infer z-order between unordered siblings', async () => {
    await withTempDir(async (dir) => {
      // Base contains:
      //  1) Embedded BottomSheet [0..360, 400..800]dp -> px [0,1200][1080,2400]
      //     with nested DropDownListView [40..220, 350..500]dp (protrudes above sheet!) -> px [120,1050][660,1500]
      //  2) Embedded sibling AlertDialog [40..320, 120..300]dp -> px [120,360][960,900]
      // Secondary top-level windows:
      //  3) PopupWindow A [80..280, 200..340]dp -> px [240,600][840,1020]
      //  4) PopupWindow B [100..300, 220..360]dp -> px [300,660][900,1080]
      const xml = `<?xml version='1.0' encoding='UTF-8' ?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][1080,2400]" visible-to-user="true">
    <node index="0" class="android.widget.Button" text="BaseBtn" clickable="true" bounds="[60,120][360,240]" visible-to-user="true" />
    <node index="1" class="com.google.android.material.bottomsheet.BottomSheet" content-desc="Sheet" bounds="[0,1200][1080,2400]" visible-to-user="true">
      <node index="0" class="android.widget.Button" text="SheetBtn" clickable="true" bounds="[60,1560][360,1680]" visible-to-user="true" />
      <node index="1" class="android.widget.DropDownListView" content-desc="NestedDrop" bounds="[120,1050][660,1500]" visible-to-user="true">
        <node index="0" class="android.widget.CheckedTextView" text="DropOpt" bounds="[150,1080][630,1200]" visible-to-user="true" />
      </node>
    </node>
    <node index="2" class="androidx.appcompat.app.AlertDialog" content-desc="SiblingDialog" bounds="[120,360][960,900]" visible-to-user="true">
      <node index="0" class="android.widget.Button" text="DialogBtn" clickable="true" bounds="[180,420][480,540]" visible-to-user="true" />
    </node>
  </node>
  <node index="1" class="android.widget.PopupWindow$PopupDecorView" package="com.demo.app" content-desc="WinA" bounds="[240,600][840,1020]" visible-to-user="true">
    <node index="0" class="android.widget.CheckedTextView" text="WinAItem" bounds="[270,630][810,750]" visible-to-user="true" />
  </node>
  <node index="2" class="android.widget.PopupWindow$PopupDecorView" package="com.demo.app" content-desc="WinB" bounds="[300,660][900,1080]" visible-to-user="true">
    <node index="0" class="android.widget.CheckedTextView" text="WinBItem" bounds="[330,690][870,810]" visible-to-user="true" />
  </node>
</hierarchy>`;

      const png = encodePng(createPixelImage(1080, 2400, [255, 255, 255, 255]));
      const treePath = resolve(dir, 'nested.xml');
      const pngPath = resolve(dir, 'nested.png');
      await writeFile(treePath, xml, 'utf8');
      await writeFile(pngPath, png);

      const snaps = await loadAndroidDumpSnapshots({
        treePath,
        screenshotPath: pngPath,
        density: 3,
      });

      expect(snaps).toHaveLength(6);
      const [baseSnap, sheetSnap, nestedDropSnap, dialogSnap, winASnap, winBSnap] = snaps;

      const sheetRect = box(0, 400, 360, 400);
      const nestedDropRect = box(40, 350, 180, 150);
      const dialogRect = box(40, 120, 280, 180);
      const winARect = box(80, 200, 200, 140);
      const winBRect = box(100, 220, 200, 140);

      // Base is occluded by all 5 overlays (nestedDrop protrudes above sheet, so not subsumed)
      expect(baseSnap.opticalOcclusions).toEqual([
        sheetRect,
        nestedDropRect,
        dialogRect,
        winARect,
        winBRect,
      ]);

      // Sheet (embedded in mainRoot) is occluded by its nested child AND by separate top-level windows,
      // but NOT by its sibling embedded AlertDialog.
      expect(sheetSnap.opticalOcclusions).toEqual([nestedDropRect, winARect, winBRect]);

      // NestedDrop (embedded in mainRoot > Sheet) is occluded by separate top-level windows, not by sibling dialog
      expect(nestedDropSnap.opticalOcclusions).toEqual([winARect, winBRect]);

      // Sibling embedded AlertDialog is occluded by separate top-level windows, NOT by sibling Sheet/NestedDrop
      expect(dialogSnap.opticalOcclusions).toEqual([winARect, winBRect]);

      // Sibling top-level windows WinA & WinB have NO z-order proof relative to each other -> neither occludes the other
      expect(winASnap.opticalOcclusions).toBeUndefined();
      expect(winBSnap.opticalOcclusions).toBeUndefined();
    });
  });

  it('preserves exact fractional-density dp coordinates and clamps overflowing overlays to viewport bounds', async () => {
    await withTempDir(async (dir) => {
      // 1080x2400 @ 420dpi (density = 2.625) -> viewport = 411.43 x 914.29 dp
      // Overlay extends past left (-42px) and right (1120px) -> clamped to [0, 411.43]
      const xml = `<?xml version='1.0' encoding='UTF-8' ?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][1080,2400]" visible-to-user="true">
    <node index="0" class="android.widget.Button" text="EdgeBtn" clickable="true" bounds="[840,420][1080,546]" visible-to-user="true" />
  </node>
  <node index="1" class="android.widget.PopupWindow$PopupDecorView" package="com.demo.app" bounds="[-42,315][1120,630]" visible-to-user="true">
    <node index="0" class="android.widget.CheckedTextView" text="WideItem" bounds="[21,357][1050,483]" visible-to-user="true" />
  </node>
</hierarchy>`;

      const png = encodePng(createPixelImage(1080, 2400, [255, 255, 255, 255]));
      const treePath = resolve(dir, 'frac.xml');
      const pngPath = resolve(dir, 'frac.png');
      await writeFile(treePath, xml, 'utf8');
      await writeFile(pngPath, png);

      const [baseSnap, popupSnap] = await loadAndroidDumpSnapshots({
        treePath,
        screenshotPath: pngPath,
        density: 2.625,
      });

      expect(baseSnap.scaleFactor).toBe(2.625);
      // 315 / 2.625 = 120, 630 / 2.625 = 240, right clamped to 1080 / 2.625 = 411.43
      expect(baseSnap.opticalOcclusions).toEqual([box(0, 120, 411.43, 120)]);
      expect(popupSnap.opticalOcclusions).toBeUndefined();

      // Unclamped surfaceRect on layer.anchor is still preserved for popover-viewport-overflow checks
      expect(popupSnap.layer?.anchor?.surfaceRect.left).toBe(-16);
      expect(popupSnap.layer?.anchor?.surfaceRect.right).toBe(426.67);
    });
  });

  it('omits opticalOcclusions when no screenshot is attached or splitDetectedLayers is false', async () => {
    await withTempDir(async (dir) => {
      const xml = `<?xml version='1.0' encoding='UTF-8' ?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][1080,2400]" visible-to-user="true">
    <node index="0" class="android.widget.Button" text="BaseBtn" clickable="true" bounds="[60,300][420,420]" visible-to-user="true" />
  </node>
  <node index="1" class="android.widget.PopupWindow$PopupDecorView" package="com.demo.app" bounds="[60,280][480,600]" visible-to-user="true">
    <node index="0" class="android.widget.CheckedTextView" text="Opt1" bounds="[90,310][450,430]" visible-to-user="true" />
  </node>
</hierarchy>`;

      const png = encodePng(createPixelImage(1080, 2400, [255, 255, 255, 255]));
      const treePath = resolve(dir, 'noshot.xml');
      const pngPath = resolve(dir, 'noshot.png');
      await writeFile(treePath, xml, 'utf8');
      await writeFile(pngPath, png);

      // No screenshot -> no opticalOcclusions
      const noShotSnaps = await loadAndroidDumpSnapshots({
        treePath,
        density: 3,
      });
      expect(noShotSnaps).toHaveLength(2);
      expect(noShotSnaps[0].opticalOcclusions).toBeUndefined();
      expect(noShotSnaps[1].opticalOcclusions).toBeUndefined();

      // splitDetectedLayers: false -> single snapshot, no opticalOcclusions
      const singleSnaps = await loadAndroidDumpSnapshots({
        treePath,
        screenshotPath: pngPath,
        density: 3,
        splitDetectedLayers: false,
      });
      expect(singleSnaps).toHaveLength(1);
      expect(singleSnaps[0].opticalOcclusions).toBeUndefined();
    });
  });
});

describe('iOS occlusion geometry: full/partial/disjoint, nesting, siblings, fractional scale, missing frame fallback', () => {
  it('handles full/partial/disjoint controls, 3-level nesting with subsumption, and conservative sibling isolation', async () => {
    await withTempDir(async (dir) => {
      const tree = {
        type: 'XCUIElementTypeApplication',
        name: 'DemoApp',
        rect: { x: 0, y: 0, width: 393, height: 852 },
        children: [
          {
            type: 'XCUIElementTypeButton',
            name: 'fullBtn',
            label: 'FullInside',
            enabled: true,
            rect: { x: 40, y: 420, width: 140, height: 44 },
          },
          {
            type: 'XCUIElementTypeButton',
            name: 'partialBtn',
            label: 'PartialEdge',
            enabled: true,
            rect: { x: 40, y: 380, width: 140, height: 44 },
          },
          {
            type: 'XCUIElementTypeButton',
            name: 'disjointBtn',
            label: 'DisjointTop',
            enabled: true,
            rect: { x: 40, y: 100, width: 140, height: 44 },
          },
          {
            type: 'XCUIElementTypeSheet',
            name: 'OuterSheet',
            label: 'Sheet',
            rect: { x: 0, y: 400, width: 393, height: 452 },
            children: [
              {
                type: 'XCUIElementTypeButton',
                name: 'sheetBtn',
                label: 'SheetAction',
                enabled: true,
                rect: { x: 24, y: 440, width: 120, height: 44 },
              },
              {
                type: 'XCUIElementTypePopover',
                name: 'InnerPopover',
                label: 'Popover',
                rect: { x: 40, y: 460, width: 220, height: 180 },
                children: [
                  {
                    type: 'XCUIElementTypeMenu',
                    name: 'DeepMenu',
                    label: 'Submenu',
                    rect: { x: 60, y: 500, width: 160, height: 100 },
                    children: [
                      {
                        type: 'XCUIElementTypeMenuItem',
                        name: 'deepOpt',
                        label: 'DeepOpt',
                        rect: { x: 68, y: 512, width: 144, height: 40 },
                      },
                    ],
                  },
                ],
              },
            ],
          },
          {
            type: 'XCUIElementTypeAlert',
            name: 'SiblingAlert',
            label: 'SiblingAlert',
            rect: { x: 60, y: 200, width: 270, height: 160 },
            children: [
              {
                type: 'XCUIElementTypeButton',
                name: 'okBtn',
                label: 'OK',
                enabled: true,
                rect: { x: 120, y: 300, width: 120, height: 44 },
              },
            ],
          },
        ],
      };

      const png = encodePng(createPixelImage(393 * 2, 852 * 2, [255, 255, 255, 255]));
      const treePath = resolve(dir, 'ios-nested.json');
      const pngPath = resolve(dir, 'ios-nested.png');
      await writeFile(treePath, JSON.stringify(tree), 'utf8');
      await writeFile(pngPath, png);

      const snaps = await loadIosDumpSnapshots({
        treePath,
        screenshotPath: pngPath,
        scaleFactor: 2,
      });

      expect(snaps).toHaveLength(5);
      const [baseSnap, sheetSnap, popoverSnap, menuSnap, alertSnap] = snaps;

      const sheetRect = box(0, 400, 393, 452);
      const popoverRect = box(40, 460, 220, 180);
      const menuRect = box(60, 500, 160, 100);
      const alertRect = box(60, 200, 270, 160);

      // Base gets Sheet + Alert (InnerPopover & DeepMenu are strictly inside Sheet -> subsumed)
      expect(baseSnap.opticalOcclusions).toEqual([sheetRect, alertRect]);

      // Sheet gets InnerPopover (DeepMenu is strictly inside InnerPopover -> subsumed); NOT sibling Alert
      expect(sheetSnap.opticalOcclusions).toEqual([popoverRect]);

      // InnerPopover gets DeepMenu; NOT sibling Alert
      expect(popoverSnap.opticalOcclusions).toEqual([menuRect]);

      // DeepMenu and SiblingAlert have no children above them
      expect(menuSnap.opticalOcclusions).toBeUndefined();
      expect(alertSnap.opticalOcclusions).toBeUndefined();

      const fullAtom = baseSnap.atoms.find((a) => a.text === 'FullInside')!;
      const partialAtom = baseSnap.atoms.find((a) => a.text === 'PartialEdge')!;
      const disjointAtom = baseSnap.atoms.find((a) => a.text === 'DisjointTop')!;
      expect(rectContains(sheetRect, fullAtom.rect)).toBe(true);
      expect(rectsIntersect(sheetRect, partialAtom.rect)).toBe(true);
      expect(rectContains(sheetRect, partialAtom.rect)).toBe(false);
      expect(baseSnap.opticalOcclusions!.some((r) => rectsIntersect(r, disjointAtom.rect))).toBe(false);
    });
  });

  it('supports fractional scaleFactor, missing overlay frame fallback, viewport clamping, and offline live-hook parity', async () => {
    const tree = {
      type: 'XCUIElementTypeApplication',
      name: 'DemoApp',
      rect: { x: 0, y: 0, width: 393, height: 852 },
      children: [
        {
          type: 'XCUIElementTypeButton',
          name: 'baseBtn',
          label: 'BaseBtn',
          enabled: true,
          rect: { x: 20, y: 140, width: 150, height: 44 },
        },
        {
          // Missing root frame -> falls back to individual observed child atom rects (never a union bridging gaps)
          type: 'XCUIElementTypePopover',
          name: 'FramelessPopover',
          label: 'Frameless',
          children: [
            {
              type: 'XCUIElementTypeMenuItem',
              name: 'm1',
              label: 'Item 1',
              rect: { x: 16.5, y: 120.5, width: 180.5, height: 40 },
            },
            {
              type: 'XCUIElementTypeMenuItem',
              name: 'm2',
              label: 'Item 2',
              rect: { x: 16.5, y: 168.5, width: 180.5, height: 40 },
            },
          ],
        },
        {
          // Overflowing right edge -> clamped to 393
          type: 'XCUIElementTypeSheet',
          name: 'OverflowSheet',
          label: 'OverflowSheet',
          rect: { x: 300, y: 600, width: 150, height: 200 },
          children: [],
        },
      ],
    };

    const fractionalPng = encodePng(createPixelImage(983, 2130, [255, 255, 255, 255])); // ~2.5x

    // 1. With screenshot via live-capture hooks (offline, no device)
    const withShot = await captureIosDeviceSnapshots({
      driver: 'wda',
      splitDetectedLayers: true,
      _hooks: {
        fetchWdaTree: async () => JSON.stringify(tree),
        fetchWdaScreenshot: async () => fractionalPng,
      },
    });

    expect(withShot).toHaveLength(3);
    expect(withShot[0].scaleFactor).toBe(2.5);
    expect(withShot[0].opticalOcclusions).toEqual([
      box(16.5, 120.5, 180.5, 40),
      box(16.5, 168.5, 180.5, 40),
      box(300, 600, 93, 200),
    ]);
    expect(withShot[1].opticalOcclusions).toBeUndefined();
    expect(withShot[2].opticalOcclusions).toBeUndefined();
    // Unclamped surfaceRect on OverflowSheet stays intact for popover-viewport-overflow
    expect(withShot[2].layer?.anchor?.surfaceRect).toEqual(box(300, 600, 150, 200));

    // 2. When screenshot capture fails -> no opticalOcclusions
    const noShot = await captureIosDeviceSnapshots({
      driver: 'wda',
      splitDetectedLayers: true,
      _hooks: {
        fetchWdaTree: async () => JSON.stringify(tree),
        fetchWdaScreenshot: async () => {
          throw new Error('screenshot unavailable');
        },
        isSimulatorUdid: async () => false,
      },
    });
    expect(noShot).toHaveLength(3);
    expect(noShot[0].rawScreenshotPng).toBeUndefined();
    expect(noShot[0].opticalOcclusions).toBeUndefined();
    expect(noShot[1].opticalOcclusions).toBeUndefined();
    expect(noShot[2].opticalOcclusions).toBeUndefined();
  });
});

describe('Multi-frame isolation: extraLayers independent screenshots or missing screenshots never pollute other frames', () => {
  it('keeps Android extraLayers isolated and preserves geometric popover findings without relaxation', async () => {
    await withTempDir(async (dir) => {
      const baseXml = `<?xml version='1.0' encoding='UTF-8' ?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][1080,2400]" visible-to-user="true">
    <node index="0" class="android.widget.Button" text="Trigger" clickable="true" bounds="[60,300][540,444]" visible-to-user="true" />
    <node index="1" class="android.widget.Button" text="UnderBtn" clickable="true" bounds="[60,480][540,624]" visible-to-user="true" />
  </node>
</hierarchy>`;

      const extraXml = `<?xml version='1.0' encoding='UTF-8' ?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.PopupWindow$PopupDecorView" package="com.demo.app" bounds="[78,456][558,900]" visible-to-user="true">
    <node index="0" class="android.widget.CheckedTextView" text="OptionA" bounds="[90,468][546,600]" visible-to-user="true" />
  </node>
</hierarchy>`;

      const basePng = encodePng(createPixelImage(1080, 2400, [245, 247, 250, 255]));
      const extraPng = encodePng(createPixelImage(1080, 2400, [255, 255, 255, 255]));

      const baseTreePath = resolve(dir, 'base.xml');
      const basePngPath = resolve(dir, 'base.png');
      const extraTreePath = resolve(dir, 'extra.xml');
      const extraPngPath = resolve(dir, 'extra.png');
      await writeFile(baseTreePath, baseXml, 'utf8');
      await writeFile(basePngPath, basePng);
      await writeFile(extraTreePath, extraXml, 'utf8');
      await writeFile(extraPngPath, extraPng);

      // Base frame alone has no overlays -> no opticalOcclusions
      const baseLoaded = await loadAndroidDumpSnapshots({
        treePath: baseTreePath,
        screenshotPath: basePngPath,
        density: 3,
      });
      expect(baseLoaded).toHaveLength(1);
      expect(baseLoaded[0].opticalOcclusions).toBeUndefined();

      // Extra frame with its own screenshot -> overlay layer has no opticalOcclusions
      const extraLoaded = await loadAndroidDumpSnapshots({
        treePath: extraTreePath,
        screenshotPath: extraPngPath,
        density: 3,
      });
      expect(extraLoaded[extraLoaded.length - 1].opticalOcclusions).toBeUndefined();

      // Full scanMobileTarget with independent screenshot AND without screenshot
      const scanRes = await scanMobileTarget({
        platform: 'android',
        treePath: baseTreePath,
        screenshotPath: basePngPath,
        density: 3,
        captureScreenshots: 'never',
        extraLayers: [
          {
            treePath: extraTreePath,
            screenshotPath: extraPngPath,
            label: 'IndependentDropdown',
            kind: 'dropdown',
            triggerRect: box(20, 100, 160, 48), // popup left = 26dp -> +6dp drift
          },
          {
            treePath: extraTreePath,
            label: 'NoShotDropdown',
            kind: 'dropdown',
            triggerRect: box(20, 100, 160, 48),
          },
        ],
      });

      expect(scanRes.results).toHaveLength(3);
      expect(scanRes.results[0].layer?.kind).toBe('base');
      expect(scanRes.results[1].analysis.findings.map((f) => f.rule)).toContain(
        'popover-anchor-misalign',
      );
      expect(scanRes.results[2].analysis.findings.map((f) => f.rule)).toContain(
        'popover-anchor-misalign',
      );
    });
  });

  it('keeps iOS extraLayers isolated and preserves geometric popover findings without relaxation', async () => {
    await withTempDir(async (dir) => {
      const baseTree = {
        type: 'XCUIElementTypeApplication',
        name: 'DemoApp',
        rect: { x: 0, y: 0, width: 393, height: 852 },
        children: [
          {
            type: 'XCUIElementTypeButton',
            name: 'triggerBtn',
            label: 'Filter',
            enabled: true,
            rect: { x: 24, y: 120, width: 160, height: 44 },
          },
        ],
      };
      const extraTree = {
        type: 'XCUIElementTypeApplication',
        name: 'DemoApp',
        rect: { x: 0, y: 0, width: 393, height: 852 },
        children: [
          {
            type: 'XCUIElementTypePopover',
            name: 'ExtraPop',
            label: 'FilterMenu',
            rect: { x: 30, y: 170, width: 180, height: 140 }, // +6pt drift vs trigger x=24
            children: [
              {
                type: 'XCUIElementTypeMenuItem',
                name: 'opt1',
                label: 'All',
                rect: { x: 38, y: 178, width: 164, height: 44 },
              },
            ],
          },
        ],
      };

      const basePng = encodePng(createPixelImage(393 * 2, 852 * 2, [245, 247, 250, 255]));
      const extraPng = encodePng(createPixelImage(393 * 2, 852 * 2, [255, 255, 255, 255]));

      const baseTreePath = resolve(dir, 'ios-base.json');
      const basePngPath = resolve(dir, 'ios-base.png');
      const extraTreePath = resolve(dir, 'ios-extra.json');
      const extraPngPath = resolve(dir, 'ios-extra.png');
      await writeFile(baseTreePath, JSON.stringify(baseTree), 'utf8');
      await writeFile(basePngPath, basePng);
      await writeFile(extraTreePath, JSON.stringify(extraTree), 'utf8');
      await writeFile(extraPngPath, extraPng);

      const scanRes = await scanMobileTarget({
        platform: 'ios',
        treePath: baseTreePath,
        screenshotPath: basePngPath,
        scaleFactor: 2,
        captureScreenshots: 'never',
        extraLayers: [
          {
            treePath: extraTreePath,
            screenshotPath: extraPngPath,
            label: 'IndependentPopover',
            kind: 'popover',
            triggerRect: box(24, 120, 160, 44),
          },
          {
            treePath: extraTreePath,
            label: 'NoShotPopover',
            kind: 'popover',
            triggerRect: box(24, 120, 160, 44),
          },
        ],
      });

      expect(scanRes.results).toHaveLength(3);
      expect(scanRes.results[0].layer?.kind).toBe('base');
      expect(scanRes.results[1].analysis.findings.map((f) => f.rule)).toContain(
        'popover-anchor-misalign',
      );
      expect(scanRes.results[2].analysis.findings.map((f) => f.rule)).toContain(
        'popover-anchor-misalign',
      );
    });
  });
});

describe('Regression guards: plain peer Android windows and frameless overlay gap preservation', () => {
  it('does not infer occlusion between two same-size plain Android FrameLayouts in either XML order, while protecting explicit overlay windows', async () => {
    await withTempDir(async (dir) => {
      const density = 2.625;
      const frameA = `<node class="android.widget.FrameLayout" bounds="[0,0][1050,1680]" text="" clickable="false"><node class="android.widget.Button" bounds="[105,105][483,210]" text="clear" clickable="true"/></node>`;
      const frameB = `<node class="android.widget.FrameLayout" bounds="[0,0][1050,1680]" text="" clickable="false"><node class="android.widget.Button" bounds="[105,756][483,861]" text="Other" clickable="true"/></node>`;

      const png = encodePng(createPixelImage(1050, 1680, [255, 255, 255, 255]));
      const pngPath = resolve(dir, 'peer.png');
      await writeFile(pngPath, png);

      for (const [name, xml] of [
        ['a-first', `<hierarchy>${frameA}${frameB}</hierarchy>`],
        ['b-first', `<hierarchy>${frameB}${frameA}</hierarchy>`],
      ] as const) {
        const treePath = resolve(dir, `${name}.xml`);
        await writeFile(treePath, xml, 'utf8');
        const snaps = await loadAndroidDumpSnapshots({
          treePath,
          screenshotPath: pngPath,
          density,
        });
        expect(snaps).toHaveLength(2);
        expect(snaps[0].opticalOcclusions).toBeUndefined();
        expect(snaps[1].opticalOcclusions).toBeUndefined();
      }

      // Positive: explicit top-level AlertDialog window DOES occlude base
      const explicitDialogXml = `<hierarchy>${frameA}<node class="androidx.appcompat.app.AlertDialog" bounds="[42,389][620,809]" text="" clickable="false"><node class="android.widget.Button" bounds="[105,420][483,525]" text="Confirm" clickable="true"/></node></hierarchy>`;
      const dialogPath = resolve(dir, 'explicit-dialog.xml');
      await writeFile(dialogPath, explicitDialogXml, 'utf8');
      const dialogSnaps = await loadAndroidDumpSnapshots({
        treePath: dialogPath,
        screenshotPath: pngPath,
        density,
      });
      expect(dialogSnaps).toHaveLength(2);
      expect(dialogSnaps[0].opticalOcclusions).toEqual([box(16, 148.19, 220.19, 160)]);
      expect(dialogSnaps[1].opticalOcclusions).toBeUndefined();

      // Positive + guard: full-screen plain FrameLayout wrapping an explicit AlertDialog only occludes the dialog's bounds, not the full screen
      const wrappedDialogXml = `<hierarchy>${frameA}<node class="android.widget.FrameLayout" bounds="[0,0][1050,1680]" text="" clickable="false"><node class="androidx.appcompat.app.AlertDialog" bounds="[42,389][620,809]" text="" clickable="false"><node class="android.widget.Button" bounds="[105,420][483,525]" text="Confirm" clickable="true"/></node></node></hierarchy>`;
      const wrappedPath = resolve(dir, 'wrapped-dialog.xml');
      await writeFile(wrappedPath, wrappedDialogXml, 'utf8');
      const wrappedSnaps = await loadAndroidDumpSnapshots({
        treePath: wrappedPath,
        screenshotPath: pngPath,
        density,
      });
      expect(wrappedSnaps).toHaveLength(3);
      expect(wrappedSnaps[0].opticalOcclusions).toEqual([box(16, 148.19, 220.19, 160)]);
      expect(wrappedSnaps[1].opticalOcclusions).toEqual([box(16, 148.19, 220.19, 160)]);
      expect(wrappedSnaps[2].opticalOcclusions).toBeUndefined();
      // Base "clear" button at y=40..80dp is outside the dialog rect and remains unoccluded
      const clearAtom = wrappedSnaps[0].atoms.find((a) => a.text === 'clear')!;
      expect(wrappedSnaps[0].opticalOcclusions!.some((r) => rectsIntersect(r, clearAtom.rect))).toBe(false);
    });
  });

  it('preserves base controls in the unobserved gap of a frameless iOS Popover while occluding atoms directly under popover controls', async () => {
    await withTempDir(async (dir) => {
      const scaleFactor = 2.5;
      const baseChildren = [
        {
          type: 'XCUIElementTypeButton',
          frame: { x: 40, y: 40, width: 144, height: 40 },
          label: 'underTop',
          children: [],
        },
        {
          type: 'XCUIElementTypeButton',
          frame: { x: 40, y: 160, width: 144, height: 40 },
          label: 'behind',
          children: [],
        },
        {
          type: 'XCUIElementTypeButton',
          frame: { x: 40, y: 288, width: 144, height: 40 },
          label: 'underBottom',
          children: [],
        },
      ];
      const popoverChildren = [
        {
          type: 'XCUIElementTypeButton',
          frame: { x: 40, y: 40, width: 144, height: 40 },
          label: 'clear',
          children: [],
        },
        {
          type: 'XCUIElementTypeButton',
          frame: { x: 40, y: 288, width: 144, height: 40 },
          label: 'partial',
          children: [],
        },
      ];

      const png = encodePng(createPixelImage(1000, 1600, [255, 255, 255, 255]));
      const pngPath = resolve(dir, 'gap.png');
      await writeFile(pngPath, png);

      // Negative (regression): frameless Popover must NOT merge y40-80 and y288-328 into a union box covering y160-200
      const framelessTree = {
        type: 'XCUIElementTypeApplication',
        frame: { x: 0, y: 0, width: 400, height: 640 },
        label: '',
        children: [
          ...baseChildren,
          {
            type: 'XCUIElementTypePopover',
            label: '',
            children: popoverChildren,
          },
        ],
      };
      const framelessPath = resolve(dir, 'frameless.json');
      await writeFile(framelessPath, JSON.stringify(framelessTree), 'utf8');
      const [framelessBase, framelessPop] = await loadIosDumpSnapshots({
        treePath: framelessPath,
        screenshotPath: pngPath,
        scaleFactor,
      });

      expect(framelessBase.opticalOcclusions).toEqual([
        box(40, 40, 144, 40),
        box(40, 288, 144, 40),
      ]);
      expect(framelessPop.opticalOcclusions).toBeUndefined();

      const behindAtom = framelessBase.atoms.find((a) => a.text === 'behind')!;
      const underTopAtom = framelessBase.atoms.find((a) => a.text === 'underTop')!;
      const underBottomAtom = framelessBase.atoms.find((a) => a.text === 'underBottom')!;
      expect(framelessBase.opticalOcclusions!.some((r) => rectsIntersect(r, behindAtom.rect))).toBe(false);
      expect(framelessBase.opticalOcclusions!.some((r) => rectContains(r, underTopAtom.rect))).toBe(true);
      expect(framelessBase.opticalOcclusions!.some((r) => rectContains(r, underBottomAtom.rect))).toBe(true);

      // Positive: when Popover DOES report an explicit container frame, the container surfaceRect is respected
      const framedTree = {
        type: 'XCUIElementTypeApplication',
        frame: { x: 0, y: 0, width: 400, height: 640 },
        label: '',
        children: [
          ...baseChildren,
          {
            type: 'XCUIElementTypePopover',
            frame: { x: 24, y: 32, width: 176, height: 304 },
            label: '',
            children: popoverChildren,
          },
        ],
      };
      const framedPath = resolve(dir, 'framed.json');
      await writeFile(framedPath, JSON.stringify(framedTree), 'utf8');
      const [framedBase] = await loadIosDumpSnapshots({
        treePath: framedPath,
        screenshotPath: pngPath,
        scaleFactor,
      });
      expect(framedBase.opticalOcclusions).toEqual([box(24, 32, 176, 304)]);
      expect(rectContains(framedBase.opticalOcclusions![0], behindAtom.rect)).toBe(true);
    });
  });

  it('keeps individual atom rects without bridging gaps in computeSharedFrameOpticalOcclusions for frameless overlays on any platform', () => {
    const atomA = {
      id: 'A-1',
      kind: 'control' as const,
      tag: 'Button',
      label: 'Top',
      selector: 'Button[text="Top"]',
      regionId: 'reg-root',
      ancestorAtomIds: [],
      inCardHeader: false,
      rect: box(40, 40, 144, 40),
    };
    const atomB = {
      id: 'A-2',
      kind: 'control' as const,
      tag: 'Button',
      label: 'Bottom',
      selector: 'Button[text="Bottom"]',
      regionId: 'reg-root',
      ancestorAtomIds: [],
      inCardHeader: false,
      rect: box(40, 288, 144, 40),
    };

    const occlusions = computeSharedFrameOpticalOcclusions(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        { parentLayerIndex: null, role: 'window', surfaceRect: undefined, atoms: [atomA, atomB] },
      ],
      { width: 400, height: 640 },
      true,
    );

    expect(occlusions[0]).toEqual([box(40, 40, 144, 40), box(40, 288, 144, 40)]);
    expect(occlusions[1]).toBeUndefined();
  });
});

describe('Bounded occlusion pruning & sibling-layer scalability', () => {
  function makeAtom(id: string, rect: BoxRect) {
    return {
      id,
      kind: 'control' as const,
      tag: 'Button',
      label: id,
      selector: `Button[id="${id}"]`,
      regionId: 'reg-root',
      ancestorAtomIds: [],
      inCardHeader: false,
      rect,
    };
  }

  it('prunes exact duplicates, subsumed rects, and concentric nested rects while preserving disjoint rects and gaps', () => {
    const outer = box(20, 20, 200, 200);
    const inner = box(40, 40, 80, 60);
    const disjoint = box(260, 20, 100, 80);

    // Small-N exact path (<= 32)
    const small = computeSharedFrameOpticalOcclusions(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        {
          parentLayerIndex: 0,
          role: 'embedded',
          atoms: [
            makeAtom('a1', outer),
            makeAtom('a1-dup', box(20, 20, 200, 200)),
            makeAtom('a2-sub', inner),
            makeAtom('a3-disjoint', disjoint),
            makeAtom('a3-dup', box(260, 20, 100, 80)),
          ],
        },
      ],
      { width: 400, height: 640 },
      true,
    );
    expect(small[0]).toEqual([outer, disjoint]);
    expect(small[1]).toBeUndefined();
    // Unobserved gap between x=220 and x=260 is never bridged
    expect(small[0]!.some((r) => rectsIntersect(r, box(230, 40, 20, 20)))).toBe(false);

    // Concentric nested rects above the small-N threshold (> 32) collapse to the outermost rect
    const concentricAtoms = Array.from({ length: 120 }, (_, i) =>
      makeAtom(`c-${i}`, box(10 + i, 10 + i, 360 - 2 * i, 360 - 2 * i)),
    );
    const concentric = computeSharedFrameOpticalOcclusions(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        { parentLayerIndex: 0, role: 'embedded', atoms: concentricAtoms },
      ],
      { width: 400, height: 640 },
      true,
    );
    expect(concentric[0]).toEqual([box(10, 10, 360, 360)]);
  });

  it('handles 512-atom frameless iOS popover via public adapter without dropping disjoint rects or bridging gaps', async () => {
    await withTempDir(async (dir) => {
      const children = Array.from({ length: 512 }, (_, i) => ({
        type: 'XCUIElementTypeButton',
        frame: { x: (i % 16) * 28, y: Math.floor(i / 16) * 20, width: 24, height: 18 },
        label: String(i),
        children: [],
      }));
      // Add an exact duplicate of item 0 and a strictly contained child inside item 0
      children.push(
        {
          type: 'XCUIElementTypeButton',
          frame: { x: 0, y: 0, width: 24, height: 18 },
          label: 'dup-0',
          children: [],
        },
        {
          type: 'XCUIElementTypeButton',
          frame: { x: 0, y: 1, width: 24, height: 16 },
          label: 'sub-0',
          children: [],
        },
      );

      const tree = {
        type: 'XCUIElementTypeApplication',
        frame: { x: 0, y: 0, width: 480, height: 680 },
        label: '',
        children: [
          {
            type: 'XCUIElementTypeButton',
            frame: { x: 25, y: 0, width: 2, height: 18 },
            label: 'GapControl',
            children: [],
          },
          {
            type: 'XCUIElementTypePopover',
            label: '',
            children,
          },
        ],
      };

      const png = encodePng(createPixelImage(1200, 1700, [255, 255, 255, 255]));
      const treePath = resolve(dir, 'list-512.json');
      const pngPath = resolve(dir, 'list-512.png');
      await writeFile(treePath, JSON.stringify(tree), 'utf8');
      await writeFile(pngPath, png);

      const [baseSnap, popSnap] = await loadIosDumpSnapshots({
        treePath,
        screenshotPath: pngPath,
        scaleFactor: 2.5,
        splitDetectedLayers: true,
      });

      expect(popSnap.atoms).toHaveLength(514);
      expect(baseSnap.opticalOcclusions).toHaveLength(512);
      expect(popSnap.opticalOcclusions).toBeUndefined();
      // Gap between column 0 [0..24] and column 1 [28..52] remains unoccluded
      expect(baseSnap.opticalOcclusions!.some((r) => rectsIntersect(r, box(25, 0, 2, 18)))).toBe(
        false,
      );
    });
  });

  it('bounds pruning work on large rect groups (2000 grid, 1200 single-column list, 1200 dense staircase) without dropping occlusion evidence', () => {
    const vp = { width: 4000, height: 4000 };

    // 2000 disjoint grid rects + 40 duplicates + 40 strictly contained rects
    const gridAtoms = Array.from({ length: 2000 }, (_, i) =>
      makeAtom(`g-${i}`, box((i % 40) * 25, Math.floor(i / 40) * 20, 22, 18)),
    );
    for (let i = 0; i < 40; i++) {
      gridAtoms.push(makeAtom(`g-dup-${i}`, gridAtoms[i].rect));
      gridAtoms.push(
        makeAtom(
          `g-sub-${i}`,
          box(gridAtoms[i].rect.left + 1, gridAtoms[i].rect.top + 1, 18, 14),
        ),
      );
    }
    const gridOut = computeSharedFrameOpticalOcclusions(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        { parentLayerIndex: 0, role: 'embedded', atoms: gridAtoms },
      ],
      vp,
      true,
    );
    expect(gridOut[0]).toHaveLength(2000);
    expect(gridOut[1]).toBeUndefined();

    // 1200 single-column vertical list items (adversarial for X-only sweep)
    const vlistAtoms = Array.from({ length: 1200 }, (_, i) =>
      makeAtom(`v-${i}`, box(16, i * 3, 360, 2.5)),
    );
    const vlistOut = computeSharedFrameOpticalOcclusions(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        { parentLayerIndex: 0, role: 'embedded', atoms: vlistAtoms },
      ],
      vp,
      true,
    );
    expect(vlistOut[0]).toHaveLength(1200);

    // 1200 mutually overlapping non-containing rects (probe budget keeps all observed rects)
    const staircaseAtoms = Array.from({ length: 1200 }, (_, i) =>
      makeAtom(`s-${i}`, box(i * 0.5, i * 0.5, 1000, 1000)),
    );
    const staircaseOut = computeSharedFrameOpticalOcclusions(
      [
        { parentLayerIndex: null, role: 'base', atoms: [] },
        { parentLayerIndex: 0, role: 'embedded', atoms: staircaseAtoms },
      ],
      vp,
      true,
    );
    expect(staircaseOut[0]).toHaveLength(1200);
  });

  it('avoids repeated sibling-layer traversal across 500 sibling embedded layers and 64 window layers', () => {
    const vp = { width: 4000, height: 4000 };
    const nodes: Array<{
      parentLayerIndex: number | null;
      role: 'base' | 'embedded' | 'window' | 'peer-window';
      surfaceRect?: BoxRect;
      atoms: readonly ReturnType<typeof makeAtom>[];
    }> = [{ parentLayerIndex: null, role: 'base', atoms: [] }];

    for (let i = 0; i < 500; i++) {
      nodes.push({
        parentLayerIndex: 0,
        role: 'embedded',
        surfaceRect: box((i % 25) * 30, Math.floor(i / 25) * 30, 24, 24),
        atoms: [],
      });
    }
    for (let i = 0; i < 64; i++) {
      nodes.push({
        parentLayerIndex: null,
        role: 'window',
        surfaceRect: box(1000 + (i % 8) * 40, Math.floor(i / 8) * 40, 32, 32),
        atoms: [],
      });
    }

    const out = computeSharedFrameOpticalOcclusions(nodes, vp, true);
    expect(out).toHaveLength(565);
    // Base is occluded by all 500 embedded + 64 window layers
    expect(out[0]).toHaveLength(564);
    // Every sibling embedded layer is occluded only by the 64 top-level windows (never by sibling embedded layers)
    expect(out[1]).toHaveLength(64);
    expect(out[250]).toHaveLength(64);
    expect(out[500]).toHaveLength(64);
    expect(out[1]).toEqual(out[500]);
    // Top-level sibling windows never occlude each other
    expect(out[501]).toBeUndefined();
    expect(out[564]).toBeUndefined();
  });
});
