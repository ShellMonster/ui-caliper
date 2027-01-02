import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadAndroidDumpSnapshots } from '../../../src/adapters/android/offline.js';
import { loadIosDumpSnapshots } from '../../../src/adapters/ios/offline.js';
import { validateBoxRect } from '../../../src/core/layer-rules.js';
import { analyzePillOpticalAlignment } from '../../../src/core/optical/analyze.js';
import { measurePillOpticalInImage } from '../../../src/core/optical/measure-pill.js';
import { createPixelImage, decodePng, encodePng } from '../../../src/core/png-codec.js';
import {
  box,
  buildCompositedOverlayPng,
  rectContains,
  rectsIntersect,
  withTempDir,
} from './_helpers.js';

describe('Native shared-screenshot optical contamination reproduction & occlusion metadata', () => {
  it('reproduces identical pixel reads on Android base vs overlay at same coordinates and emits base opticalOcclusions', async () => {
    await withTempDir(async (dir) => {
      const density = 3;
      const overlayRect = box(20, 140, 180, 120);
      const sharedControlRect = box(30, 156, 150, 36);
      const unoccludedRect = box(30, 60, 150, 36);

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

      expect(baseSnap.rawScreenshotPng).toBeDefined();
      expect(baseSnap.rawScreenshotPng!.equals(png)).toBe(true);
      expect(popupSnap.rawScreenshotPng).toBeDefined();
      expect(popupSnap.rawScreenshotPng!.equals(png)).toBe(true);

      const decoded = decodePng(png);
      const baseBehindAtom = baseSnap.atoms.find((a) => a.text === 'BaseBehind');
      const popupItemAtom = popupSnap.atoms.find((a) => a.text === 'PopupItem');
      expect(baseBehindAtom).toBeDefined();
      expect(popupItemAtom).toBeDefined();
      expect(baseBehindAtom!.rect).toEqual(sharedControlRect);
      expect(popupItemAtom!.rect).toEqual(sharedControlRect);

      const opticalOpts = { bgDiffThreshold: 16, inkDiffThreshold: 28 };
      const baseMeasurement = measurePillOpticalInImage(baseBehindAtom!, decoded, density, 'dp', opticalOpts);
      const popupMeasurement = measurePillOpticalInImage(popupItemAtom!, decoded, density, 'dp', opticalOpts);
      expect(baseMeasurement).not.toBeNull();
      expect(popupMeasurement).not.toBeNull();
      expect(baseMeasurement!.pillRect).toEqual(popupMeasurement!.pillRect);
      expect(baseMeasurement!.inkRect).toEqual(popupMeasurement!.inkRect);
      expect(baseMeasurement!.asymmetry).toBe(popupMeasurement!.asymmetry);
      expect(baseMeasurement!.contrastRatio).toBe(popupMeasurement!.contrastRatio);

      const baseOptical = analyzePillOpticalAlignment(baseSnap.atoms, decoded, density, 'dp');
      expect(baseOptical.findings.some((f) => f.subject.text === 'BaseBehind')).toBe(true);

      expect(baseSnap.opticalOcclusions).toEqual([overlayRect]);
      expect(popupSnap.opticalOcclusions).toBeUndefined();
      for (const rect of baseSnap.opticalOcclusions!) {
        validateBoxRect('android.base.opticalOcclusions', rect);
      }
      expect(rectContains(baseSnap.opticalOcclusions![0], baseBehindAtom!.rect)).toBe(true);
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

      expect(baseSnap.rawScreenshotPng).toBeDefined();
      expect(baseSnap.rawScreenshotPng!.equals(png)).toBe(true);
      expect(popoverSnap.rawScreenshotPng).toBeDefined();
      expect(popoverSnap.rawScreenshotPng!.equals(png)).toBe(true);

      const decoded = decodePng(png);
      const baseBehindAtom = baseSnap.atoms.find((a) => a.text === 'BaseBehind');
      const popItemAtom = popoverSnap.atoms.find((a) => a.text === 'PopupItem');
      expect(baseBehindAtom).toBeDefined();
      expect(popItemAtom).toBeDefined();

      const opticalOpts = { bgDiffThreshold: 16, inkDiffThreshold: 28 };
      const baseMeasurement = measurePillOpticalInImage(baseBehindAtom!, decoded, scale, 'pt', opticalOpts);
      const popMeasurement = measurePillOpticalInImage(popItemAtom!, decoded, scale, 'pt', opticalOpts);
      expect(baseMeasurement).not.toBeNull();
      expect(popMeasurement).not.toBeNull();
      expect(baseMeasurement!.pillRect).toEqual(popMeasurement!.pillRect);
      expect(baseMeasurement!.inkRect).toEqual(popMeasurement!.inkRect);
      expect(baseMeasurement!.asymmetry).toBe(popMeasurement!.asymmetry);

      const baseOptical = analyzePillOpticalAlignment(baseSnap.atoms, decoded, scale, 'pt');
      expect(baseOptical.findings.some((f) => f.subject.text === 'BaseBehind')).toBe(true);

      expect(baseSnap.opticalOcclusions).toEqual([overlayRect]);
      expect(popoverSnap.opticalOcclusions).toBeUndefined();
      expect(rectContains(baseSnap.opticalOcclusions![0], baseBehindAtom!.rect)).toBe(true);
      expect(rectsIntersect(baseSnap.opticalOcclusions![0], unoccludedRect)).toBe(false);
    });
  });
});

describe('Android occlusion geometry: full/partial/disjoint, nesting, window elevation, siblings, fractional density', () => {
  it('classifies full, partial, and disjoint base controls against Android overlay opticalOcclusions', async () => {
    await withTempDir(async (dir) => {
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

      expect(baseSnap.opticalOcclusions).toEqual([sheetRect, nestedDropRect, dialogRect, winARect, winBRect]);
      expect(sheetSnap.opticalOcclusions).toEqual([nestedDropRect, winARect, winBRect]);
      expect(nestedDropSnap.opticalOcclusions).toEqual([winARect, winBRect]);
      expect(dialogSnap.opticalOcclusions).toEqual([winARect, winBRect]);
      expect(winASnap.opticalOcclusions).toBeUndefined();
      expect(winBSnap.opticalOcclusions).toBeUndefined();
    });
  });

  it('preserves exact fractional-density dp coordinates and clamps overflowing overlays to viewport bounds', async () => {
    await withTempDir(async (dir) => {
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
      expect(baseSnap.opticalOcclusions).toEqual([box(0, 120, 411.43, 120)]);
      expect(popupSnap.opticalOcclusions).toBeUndefined();
      expect(popupSnap.layer).toBeDefined();
      expect(popupSnap.layer!.anchor).toBeDefined();
      expect(popupSnap.layer!.anchor!.surfaceRect.left).toBe(-16);
      expect(popupSnap.layer!.anchor!.surfaceRect.right).toBe(426.67);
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

      const noShotSnaps = await loadAndroidDumpSnapshots({ treePath, density: 3 });
      expect(noShotSnaps).toHaveLength(2);
      expect(noShotSnaps[0].opticalOcclusions).toBeUndefined();
      expect(noShotSnaps[1].opticalOcclusions).toBeUndefined();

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
