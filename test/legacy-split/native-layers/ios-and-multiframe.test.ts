import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadAndroidDumpSnapshots } from '../../../src/adapters/android/offline.js';
import { captureIosDeviceSnapshots } from '../../../src/adapters/ios/drivers.js';
import { loadIosDumpSnapshots } from '../../../src/adapters/ios/offline.js';
import { scanMobileTarget } from '../../../src/adapters/mobile.js';
import { createPixelImage, encodePng } from '../../../src/core/png-codec.js';
import { box, rectContains, rectsIntersect, withTempDir } from './_helpers.js';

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

      expect(baseSnap.opticalOcclusions).toEqual([sheetRect, alertRect]);
      expect(sheetSnap.opticalOcclusions).toEqual([popoverRect]);
      expect(popoverSnap.opticalOcclusions).toEqual([menuRect]);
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
          type: 'XCUIElementTypeSheet',
          name: 'OverflowSheet',
          label: 'OverflowSheet',
          rect: { x: 300, y: 600, width: 150, height: 200 },
          children: [],
        },
      ],
    };

    const fractionalPng = encodePng(createPixelImage(983, 2130, [255, 255, 255, 255]));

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
    expect(withShot[2].layer).toBeDefined();
    expect(withShot[2].layer!.anchor).toBeDefined();
    expect(withShot[2].layer!.anchor!.surfaceRect).toEqual(box(300, 600, 150, 200));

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

      const baseLoaded = await loadAndroidDumpSnapshots({
        treePath: baseTreePath,
        screenshotPath: basePngPath,
        density: 3,
      });
      expect(baseLoaded).toHaveLength(1);
      expect(baseLoaded[0].opticalOcclusions).toBeUndefined();

      const extraLoaded = await loadAndroidDumpSnapshots({
        treePath: extraTreePath,
        screenshotPath: extraPngPath,
        density: 3,
      });
      expect(extraLoaded[extraLoaded.length - 1].opticalOcclusions).toBeUndefined();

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
            triggerRect: box(20, 100, 160, 48),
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
      expect(scanRes.results[0].layer).toBeDefined();
      expect(scanRes.results[0].layer!.kind).toBe('base');
      expect(scanRes.results[1].analysis.findings.map((f) => f.rule)).toContain('popover-anchor-misalign');
      expect(scanRes.results[2].analysis.findings.map((f) => f.rule)).toContain('popover-anchor-misalign');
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
            rect: { x: 30, y: 170, width: 180, height: 140 },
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
      expect(scanRes.results[0].layer).toBeDefined();
      expect(scanRes.results[0].layer!.kind).toBe('base');
      expect(scanRes.results[1].analysis.findings.map((f) => f.rule)).toContain('popover-anchor-misalign');
      expect(scanRes.results[2].analysis.findings.map((f) => f.rule)).toContain('popover-anchor-misalign');
    });
  });
});
