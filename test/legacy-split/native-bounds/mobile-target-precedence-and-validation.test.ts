import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import {
  loadAndroidDumpSnapshot,
  loadAndroidDumpSnapshots,
} from '../../../src/adapters/android/offline.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { loadIosDumpSnapshots } from '../../../src/adapters/ios/offline.js';
import { scanMobileTarget } from '../../../src/adapters/mobile.js';
import {
  MAX_NATIVE_ELEMENT_BOUNDS,
  normalizeNativeCaptureMeasurements,
} from '../../../src/adapters/native-bounds-evidence.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';

function box(left: number, top: number, right: number, bottom: number): BoxRect {
  const width = Math.round((right - left) * 100) / 100;
  const height = Math.round((bottom - top) * 100) / 100;
  return {
    left,
    top,
    right,
    bottom,
    width,
    height,
    midX: Math.round((left + width / 2) * 100) / 100,
    midY: Math.round((top + height / 2) * 100) / 100,
  };
}

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'ui-caliper-native-bounds-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe('Public scanMobileTarget precedence, per-frame isolation, and boundary validation', () => {
  it('enforces explicit safeAreaInsets > window-insets > accessibility-tree and isolates extraLayers across different frames', async () => {
    const dir = await makeTempDir();
    const baseTreePath = join(dir, 'base.json');
    const extraTreePath = join(dir, 'extra-landscape.json');

    const baseTree = {
      type: 'XCUIElementTypeApplication',
      rect: { x: 0, y: 0, width: 393, height: 852 },
      children: [
        { type: 'XCUIElementTypeStatusBar', rect: { x: 0, y: 0, width: 393, height: 47 }, visible: true },
        {
          type: 'XCUIElementTypeButton',
          name: 'base_btn',
          label: 'Open',
          rect: { x: 20, y: 50, width: 100, height: 44 },
          visible: true,
          enabled: true,
        },
      ],
    };

    const extraTree = {
      type: 'XCUIElementTypeApplication',
      rect: { x: 0, y: 0, width: 852, height: 393 },
      children: [
        {
          type: 'XCUIElementTypeButton',
          name: 'base_btn',
          label: 'Open',
          rect: { x: 80, y: 100, width: 100, height: 44 },
          visible: true,
          enabled: true,
        },
      ],
    };

    await writeFile(baseTreePath, JSON.stringify(baseTree), 'utf8');
    await writeFile(extraTreePath, JSON.stringify(extraTree), 'utf8');

    const scan1 = await scanMobileTarget({
      platform: 'ios',
      treePath: baseTreePath,
      captureScreenshots: 'never',
      nativeMeasurements: {
        windowSafeAreaInsets: { top: 59, bottom: 34 },
        elementBounds: [
          {
            match: { testId: 'base_btn' },
            hitRect: box(16, 46, 124, 98),
          },
        ],
      },
      extraLayers: [
        {
          treePath: extraTreePath,
          screenWidthPt: 852,
          screenHeightPt: 393,
          label: 'Landscape Sheet',
          kind: 'sheet',
        },
      ],
    });

    expect(scan1.results).toHaveLength(2);
    const baseCov = scan1.results[0].analysis.coverage!;
    const extraCov = scan1.results[1].analysis.coverage!;

    expect(baseCov.safeArea.status).toBe('measured');
    expect(baseCov.safeArea.top).toEqual({ inset: 59, source: 'window-insets', confirmed: true });
    expect(baseCov.safeArea.bottom).toEqual({ inset: 34, source: 'window-insets', confirmed: true });
    expect(baseCov.bounds.withHitRect).toBe(1);
    const topViolation = scan1.results[0].analysis.findings.find((f) => f.rule === 'safe-area-violation');
    expect(topViolation).toBeDefined();
    expect(topViolation!.spacingMetrics).toBeDefined();
    expect(topViolation!.spacingMetrics!.evidenceSource).toBe('window-insets');
    expect(topViolation!.spacingMetrics!.isInferred).toBe(false);

    expect(extraCov.safeArea.status).toBe('inferred-default');
    expect(extraCov.safeArea.top).toBeDefined();
    expect(extraCov.safeArea.top!.confirmed).toBe(false);
    expect(extraCov.bounds.withHitRect).toBe(0);

    const scan2 = await scanMobileTarget({
      platform: 'ios',
      treePath: baseTreePath,
      captureScreenshots: 'never',
      nativeMeasurements: {
        windowSafeAreaInsets: { top: 59, bottom: 34 },
      },
      analyzerOptions: {
        safeAreaInsets: { top: 44, bottom: 0 },
      },
    });
    const cov2 = scan2.results[0].analysis.coverage!;
    expect(cov2.safeArea.status).toBe('configured');
    expect(cov2.safeArea.top).toEqual({ inset: 44, source: 'explicit-config', confirmed: true });
    expect(cov2.safeArea.bottom).toEqual({ inset: 0, source: 'explicit-config', confirmed: true });
    expect(scan2.results[0].analysis.findings.some((f) => f.rule === 'safe-area-violation')).toBe(false);
  });

  it('rejects invalid nativeMeasurements inputs at adapter boundaries', async () => {
    const xml = `<hierarchy><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]" /></hierarchy>`;

    expect(() =>
      parseAndroidUiAutomatorXml(xml, {
        nativeMeasurements: { units: 'bad' as 'logical' },
      }),
    ).toThrow(RangeError);

    expect(() =>
      parseAndroidUiAutomatorXml(xml, {
        nativeMeasurements: { windowSafeAreaInsets: { top: 250 } },
      }),
    ).toThrow(RangeError);

    expect(() =>
      parseAndroidUiAutomatorXml(xml, {
        density: 2,
        nativeMeasurements: { units: 'physical', windowSafeAreaInsets: { top: 500 } },
      }),
    ).toThrow(RangeError);

    expect(() =>
      parseIosAccessibilityTree([], {
        nativeMeasurements: {
          elementBounds: [{ match: {}, hitRect: box(0, 0, 44, 44) }],
        },
      }),
    ).toThrow(RangeError);

    expect(() =>
      parseIosAccessibilityTree([], {
        nativeMeasurements: {
          elementBounds: [{ match: { testId: 'a' } }],
        },
      }),
    ).toThrow(RangeError);

    expect(() =>
      parseIosAccessibilityTree([], {
        nativeMeasurements: {
          elementBounds: [
            {
              match: { testId: 'a' },
              hitRect: box(0, 0, 44, 44),
              source: 'heuristic-default' as 'native-view',
            },
          ],
        },
      }),
    ).toThrow(RangeError);

    const dir = await makeTempDir();
    const androidPath = join(dir, 'a.xml');
    await writeFile(androidPath, xml, 'utf8');
    await expect(
      loadAndroidDumpSnapshot({
        treePath: androidPath,
        nativeMeasurements: {
          elementBounds: [
            {
              match: { testId: 'a' },
              visualRect: { left: 10, top: 10, right: 5, bottom: 20, width: -5, height: 10, midX: 7.5, midY: 15 },
            },
          ],
        },
      }),
    ).rejects.toThrow(RangeError);

    const snaps = await loadAndroidDumpSnapshots({ treePath: androidPath });
    expect(snaps[0].safeArea).toBeUndefined();
    const iosPath = join(dir, 'i.json');
    await writeFile(iosPath, JSON.stringify({ type: 'Application', rect: { x: 0, y: 0, width: 393, height: 852 }, children: [] }), 'utf8');
    const iosSnaps = await loadIosDumpSnapshots({ treePath: iosPath });
    expect(iosSnaps[0].safeArea).toBeUndefined();

    expect(() =>
      parseAndroidUiAutomatorXml(xml, {
        density: 1,
        nativeMeasurements: { units: null as unknown as 'logical' },
      }),
    ).toThrow(RangeError);

    expect(() =>
      parseAndroidUiAutomatorXml(xml, {
        density: 1,
        nativeMeasurements: {
          elementBounds: [
            {
              match: { testId: 'a' },
              hitRect: box(0, 0, 44, 44),
              source: null as unknown as 'native-view',
            },
          ],
        },
      }),
    ).toThrow(RangeError);

    expect(() =>
      parseAndroidUiAutomatorXml(xml, {
        density: 1,
        nativeMeasurements: {
          units: 'physical',
          windowSafeAreaInsets: { top: 200.004 },
        },
      }),
    ).toThrow(RangeError);

    const oversized = Array.from({ length: MAX_NATIVE_ELEMENT_BOUNDS + 1 }, (_, idx) => ({
      match: { testId: `item-${idx}` },
      hitRect: box(0, 0, 44, 44),
    }));
    expect(() =>
      normalizeNativeCaptureMeasurements({ elementBounds: oversized }, 1),
    ).toThrow(RangeError);
  });

  it('enforces frame-wide uniqueness across split layers and excludes fully clipped scroll atoms on Android and iOS', async () => {
    const dir = await makeTempDir();
    const hitRect = box(10, 110, 70, 170);
    const nativeMeasurements = {
      elementBounds: [{ match: { testId: 'dup' }, hitRect }],
      windowSafeAreaInsets: { bottom: 12 },
    };

    const androidXml = `
      <hierarchy>
        <node class="android.widget.FrameLayout" package="demo" bounds="[0,0][400,800]">
          <node class="android.view.View" package="demo" resource-id="android:id/statusBarBackground" bounds="[0,0][400,55]" />
          <node class="android.widget.Button" package="demo" resource-id="dup" text="Go" clickable="true" bounds="[20,120][50,150]" />
          <node class="android.widget.ScrollView" package="demo" bounds="[0,200][350,300]">
            <node class="android.widget.Button" package="demo" resource-id="gone" text="Go" clickable="true" bounds="[20,380][50,410]" />
            <node class="android.widget.Button" package="demo" resource-id="part" text="Go" clickable="true" bounds="[20,285][50,315]" />
          </node>
          <node class="android.widget.AlertDialog" package="demo" bounds="[10,450][310,650]">
            <node class="android.widget.Button" package="demo" resource-id="dup" text="Go" clickable="true" bounds="[20,500][50,530]" />
          </node>
        </node>
      </hierarchy>
    `;
    const iosXml = `
      <XCUIElementTypeApplication x="0" y="0" width="400" height="800">
        <XCUIElementTypeStatusBar x="0" y="0" width="400" height="55" />
        <XCUIElementTypeButton x="20" y="120" width="30" height="30" name="dup" label="Go" />
        <XCUIElementTypeScrollView x="0" y="200" width="350" height="100">
          <XCUIElementTypeButton x="20" y="380" width="30" height="30" name="gone" label="Go" />
          <XCUIElementTypeButton x="20" y="285" width="30" height="30" name="part" label="Go" />
        </XCUIElementTypeScrollView>
        <XCUIElementTypePopover x="10" y="450" width="300" height="200">
          <XCUIElementTypeButton x="20" y="500" width="30" height="30" name="dup" label="Go" />
        </XCUIElementTypePopover>
      </XCUIElementTypeApplication>
    `;

    const androidPath = join(dir, 'dup-android.xml');
    const iosPath = join(dir, 'dup-ios.xml');
    await writeFile(androidPath, androidXml, 'utf8');
    await writeFile(iosPath, iosXml, 'utf8');

    for (const [platform, treePath] of [
      ['android', androidPath],
      ['ios', iosPath],
    ] as const) {
      const load = platform === 'android' ? loadAndroidDumpSnapshots : loadIosDumpSnapshots;
      for (const splitDetectedLayers of [true, false]) {
        const layers = await load({
          treePath,
          density: 1,
          scaleFactor: 1,
          nativeMeasurements,
          splitDetectedLayers,
        });
        const allAtoms = layers.flatMap((l) => l.atoms);
        expect(allAtoms.filter((a) => a.testId === 'dup')).toHaveLength(2);
        expect(allAtoms.filter((a) => a.testId === 'dup').every((a) => a.hitRect === undefined)).toBe(true);
        expect(allAtoms.find((a) => a.testId === 'gone')).toBeUndefined();
        const part = allAtoms.find((a) => a.testId === 'part');
        expect(part).toBeDefined();
        expect(part!.visibleRect).toBeDefined();
        expect(part!.visibleRect!.height).toBe(15);
        expect(part!.boundsEvidence).toBeDefined();
        expect(part!.boundsEvidence!.visible).toBe('accessibility-tree');
      }

      const disambiguated = await load({
        treePath,
        density: 1,
        scaleFactor: 1,
        splitDetectedLayers: true,
        nativeMeasurements: {
          elementBounds: [{ match: { testId: 'dup', layoutRect: box(20, 500, 50, 530) }, hitRect }],
        },
      });
      expect(disambiguated).toHaveLength(2);
      const layer0Dup = disambiguated[0].atoms.find((a) => a.testId === 'dup');
      const layer1Dup = disambiguated[1].atoms.find((a) => a.testId === 'dup');
      expect(layer0Dup).toBeDefined();
      expect(layer0Dup!.hitRect).toBeUndefined();
      expect(layer1Dup).toBeDefined();
      expect(layer1Dup!.hitRect).toEqual(hitRect);

      const scan = await scanMobileTarget({
        platform,
        treePath,
        density: 1,
        scaleFactor: 1,
        nativeMeasurements,
        captureScreenshots: 'never',
        extraLayers: [{ treePath, label: 'extra', kind: 'dialog' }],
      });
      expect(scan.results.every((r) => !JSON.stringify(r.analysis.findings).includes('gone'))).toBe(true);
      expect(scan.results[0].analysis.coverage).toBeDefined();
      expect(scan.results[0].analysis.coverage!.safeArea.bottom).toEqual({
        inset: 12,
        source: 'window-insets',
        confirmed: true,
      });
      const lastCoverage = scan.results[scan.results.length - 1].analysis.coverage;
      expect(lastCoverage).toBeDefined();
      expect(lastCoverage!.safeArea.top).toEqual({
        inset: 55,
        source: 'accessibility-tree',
        confirmed: true,
      });
    }
  });
});
