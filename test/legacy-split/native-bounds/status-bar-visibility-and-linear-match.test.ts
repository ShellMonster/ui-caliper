import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { captureIosDeviceSnapshots } from '../../../src/adapters/ios/drivers.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { parseIosLayersFromTree } from '../../../src/adapters/ios/layers.js';
import {
  loadIosDumpSnapshot,
  loadIosDumpSnapshots,
} from '../../../src/adapters/ios/offline.js';
import {
  applyNativeElementBoundsAcrossLayers,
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

describe('Native status bar visibility, iOS scaleFactor parity, and linear bounds matching', () => {
  it('rejects offscreen, partially offscreen, and hidden-ancestor/hidden-attribute status bars on Android and iOS', async () => {
    const dir = await makeTempDir();

    const androidCases = [
      `<hierarchy><node class="android.widget.FrameLayout" bounds="[0,0][400,800]">
        <node class="android.view.View" resource-id="android:id/statusBarBackground" bounds="[500,0][900,55]" />
        <node class="android.widget.Button" text="Go" clickable="true" bounds="[20,120][80,168]" />
      </node></hierarchy>`,
      `<hierarchy><node class="android.widget.FrameLayout" bounds="[0,0][400,800]">
        <node class="android.view.View" resource-id="android:id/statusBarBackground" bounds="[300,0][700,55]" />
        <node class="android.widget.Button" text="Go" clickable="true" bounds="[20,120][80,168]" />
      </node></hierarchy>`,
      `<hierarchy><node class="android.widget.FrameLayout" bounds="[0,0][400,800]">
        <node class="android.widget.FrameLayout" visible-to-user="false" bounds="[0,0][400,800]">
          <node class="android.view.View" resource-id="android:id/statusBarBackground" bounds="[0,0][400,55]" />
        </node>
        <node class="android.widget.Button" text="Go" clickable="true" bounds="[20,120][80,168]" />
      </node></hierarchy>`,
    ];
    expect(androidCases).toHaveLength(3);
    for (const xml of androidCases) {
      expect(parseAndroidUiAutomatorXml(xml, { density: 1 }).safeArea).toBeUndefined();
    }

    const iosCases = [
      `<XCUIElementTypeApplication x="0" y="0" width="400" height="800">
        <XCUIElementTypeStatusBar x="500" y="0" width="400" height="55" />
        <XCUIElementTypeButton x="20" y="120" width="60" height="48" name="one" label="Go" />
      </XCUIElementTypeApplication>`,
      `<XCUIElementTypeApplication x="0" y="0" width="400" height="800">
        <XCUIElementTypeStatusBar x="300" y="0" width="400" height="55" />
        <XCUIElementTypeButton x="20" y="120" width="60" height="48" name="one" label="Go" />
      </XCUIElementTypeApplication>`,
      `<XCUIElementTypeApplication x="0" y="0" width="400" height="800">
        <XCUIElementTypeStatusBar x="0" y="0" width="400" height="55" isVisible="false" />
        <XCUIElementTypeButton x="20" y="120" width="60" height="48" name="one" label="Go" />
      </XCUIElementTypeApplication>`,
      `<XCUIElementTypeApplication x="0" y="0" width="400" height="800">
        <XCUIElementTypeStatusBar x="0" y="0" width="400" height="55" visible="0" />
        <XCUIElementTypeButton x="20" y="120" width="60" height="48" name="one" label="Go" />
      </XCUIElementTypeApplication>`,
      `<XCUIElementTypeApplication x="0" y="0" width="400" height="800">
        <XCUIElementTypeOther x="0" y="0" width="400" height="800" isVisible="false">
          <XCUIElementTypeStatusBar x="0" y="0" width="400" height="55" />
        </XCUIElementTypeOther>
        <XCUIElementTypeButton x="20" y="120" width="60" height="48" name="one" label="Go" />
      </XCUIElementTypeApplication>`,
    ];
    expect(iosCases).toHaveLength(5);
    for (let i = 0; i < iosCases.length; i++) {
      const p = join(dir, `ios-bar-${i}.xml`);
      await writeFile(p, iosCases[i], 'utf8');
      const [snap] = await loadIosDumpSnapshots({ treePath: p, scaleFactor: 1 });
      expect(snap.safeArea).toBeUndefined();
    }
  });

  it('honors parseOptions.scaleFactor consistently across all iOS entrypoints', async () => {
    const dir = await makeTempDir();
    const iosXml = `
      <XCUIElementTypeApplication x="0" y="0" width="400" height="800">
        <XCUIElementTypeButton x="20" y="100" width="60" height="44" name="go" label="Go" />
      </XCUIElementTypeApplication>
    `;
    const treePath = join(dir, 'scale.xml');
    await writeFile(treePath, iosXml, 'utf8');
    const physicalMeasurements = {
      units: 'physical' as const,
      windowSafeAreaInsets: { top: 100 },
    };

    const parsedSingle = parseIosAccessibilityTree(iosXml, {
      scaleFactor: 2.5,
      nativeMeasurements: physicalMeasurements,
    });
    expect(parsedSingle.safeArea).toBeDefined();
    expect(parsedSingle.safeArea!.insets.top).toBe(40);

    const parsedLayers = parseIosLayersFromTree(iosXml, {
      scaleFactor: 2.5,
      nativeMeasurements: physicalMeasurements,
    });
    expect(parsedLayers[0].safeArea).toBeDefined();
    expect(parsedLayers[0].safeArea!.insets.top).toBe(40);

    const dumpedSingle = await loadIosDumpSnapshot({
      treePath,
      parseOptions: { scaleFactor: 2.5 },
      nativeMeasurements: physicalMeasurements,
    });
    expect(dumpedSingle.scaleFactor).toBe(2.5);
    expect(dumpedSingle.safeArea).toBeDefined();
    expect(dumpedSingle.safeArea!.insets.top).toBe(40);

    const dumpedMulti = await loadIosDumpSnapshots({
      treePath,
      parseOptions: { scaleFactor: 2.5 },
      nativeMeasurements: physicalMeasurements,
    });
    expect(dumpedMulti[0].scaleFactor).toBe(2.5);
    expect(dumpedMulti[0].safeArea).toBeDefined();
    expect(dumpedMulti[0].safeArea!.insets.top).toBe(40);

    const captured = await captureIosDeviceSnapshots({
      driver: 'wda',
      parseOptions: { scaleFactor: 2.5 },
      nativeMeasurements: physicalMeasurements,
      _hooks: {
        fetchWdaTree: async () => iosXml,
        fetchWdaScreenshot: async () => {
          throw new Error('screenshot unavailable');
        },
        isSimulatorUdid: async () => false,
      },
    });
    expect(captured[0].scaleFactor).toBe(2.5);
    expect(captured[0].safeArea).toBeDefined();
    expect(captured[0].safeArea!.insets.top).toBe(40);
  });

  it('matches indexed native element bounds in near-linear time without M x N blowup', () => {
    const count = 2_000;
    const atoms = Array.from({ length: count }, (_, i) => ({
      id: `A-${i + 1}`,
      kind: 'control' as const,
      subKind: 'button' as const,
      tag: 'Button',
      label: `Btn ${i}`,
      text: 'Row',
      selector: `Button#row`,
      testId: 'row',
      regionId: 'reg-root',
      ancestorAtomIds: [] as string[],
      rect: box(16, i * 48, 120, i * 48 + 40),
      boundsEvidence: { layout: 'accessibility-tree' as const },
    }));
    const rawMeasurements = Array.from({ length: count }, (_, i) => ({
      match: { testId: 'row', layoutRect: box(16, i * 48, 120, i * 48 + 40) },
      hitRect: box(8, i * 48 - 4, 128, i * 48 + 44),
    }));
    const normalized = normalizeNativeCaptureMeasurements({ elementBounds: rawMeasurements }, 1);
    expect(normalized).toBeDefined();
    const start = performance.now();
    const [matched] = applyNativeElementBoundsAcrossLayers([atoms], normalized!.elementBounds);
    const elapsedMs = performance.now() - start;

    expect(matched).toHaveLength(count);
    expect(matched[0].hitRect).toEqual(box(8, -4, 128, 44));
    expect(matched[count - 1].hitRect).toEqual(
      box(8, (count - 1) * 48 - 4, 128, (count - 1) * 48 + 44),
    );
    expect(elapsedMs).toBeLessThan(80);
  });
});
