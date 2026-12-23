import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../src/adapters/android/extract.js';
import { parseAndroidLayersFromXml } from '../src/adapters/android/layers.js';
import {
  loadAndroidDumpSnapshot,
  loadAndroidDumpSnapshots,
} from '../src/adapters/android/offline.js';
import { captureIosDeviceSnapshots } from '../src/adapters/ios/drivers.js';
import { parseIosAccessibilityTree } from '../src/adapters/ios/extract.js';
import { parseIosLayersFromTree } from '../src/adapters/ios/layers.js';
import {
  loadIosDumpSnapshot,
  loadIosDumpSnapshots,
} from '../src/adapters/ios/offline.js';
import { scanMobileTarget } from '../src/adapters/mobile.js';
import {
  MAX_NATIVE_ELEMENT_BOUNDS,
  applyNativeElementBoundsAcrossLayers,
  normalizeNativeCaptureMeasurements,
} from '../src/adapters/native-bounds-evidence.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { createPixelImage, encodePng } from '../src/core/png-codec.js';
import type { BoxRect } from '../src/core/types/bounds.js';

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

describe('Android UIAutomator safeArea, boundsEvidence, visibleRect & nativeMeasurements', () => {
  it('extracts portrait system bars from android:id statusBarBackground & navigationBarBackground at fractional density', () => {
    // 1080x2400 @ 420dpi -> density = 2.625 (411.43 x 914.29 dp)
    // statusBar: 84px = 32dp; navBar: 126px = 48dp
    const xml = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="com.example.app" bounds="[0,0][1080,2400]">
    <node index="0" class="android.widget.Button" package="com.example.app" resource-id="com.example.app:id/cta" text="Continue" clickable="true" bounds="[42,315][1080,441]" />
    <node index="1" class="android.view.View" package="com.example.app" resource-id="android:id/statusBarBackground" bounds="[0,0][1080,84]" />
    <node index="2" class="android.view.View" package="com.example.app" resource-id="android:id/navigationBarBackground" bounds="[0,2274][1080,2400]" />
  </node>
</hierarchy>`;

    const parsed = parseAndroidUiAutomatorXml(xml, { density: 2.625 });
    expect(parsed.safeArea).toEqual({
      insets: { top: 32, bottom: 48 },
      source: 'accessibility-tree',
    });

    expect(parsed.atoms).toHaveLength(1);
    const cta = parsed.atoms[0];
    // Button touches right=1080px (= 411.43dp = vw) — must NOT be falsely marked clipped at fractional density
    expect(cta.visibleRect).toBeUndefined();
    expect(cta.visualRect).toBeUndefined();
    expect(cta.hitRect).toBeUndefined();
    expect(cta.boundsEvidence).toEqual({ layout: 'accessibility-tree' });

    const analysis = analyzeAtomsAndOptical({
      atoms: parsed.atoms,
      viewport: { width: Math.round(parsed.viewport.width), height: Math.round(parsed.viewport.height) },
      platform: 'android',
      unit: 'dp',
      scaleFactor: 2.625,
      snapshotSafeArea: parsed.safeArea,
    });
    expect(analysis.coverage?.safeArea.status).toBe('measured');
    expect(analysis.coverage?.safeArea.top).toEqual({
      inset: 32,
      source: 'accessibility-tree',
      confirmed: true,
    });
    expect(analysis.coverage?.safeArea.bottom).toEqual({
      inset: 48,
      source: 'accessibility-tree',
      confirmed: true,
    });
    expect(analysis.coverage?.bounds).toEqual({
      withVisualRect: 0,
      withHitRect: 0,
      withVisibleRect: 0,
    });
  });

  it('extracts landscape left/right navigation bar and com.android.systemui status bar across split layers', () => {
    // 2400x1080 @ 3x (800x360 dp), top status bar 72px (24dp), right 3-button nav bar 144px (48dp)
    const xml = `<?xml version='1.0' encoding='UTF-8' ?>
<hierarchy rotation="1">
  <node class="android.widget.FrameLayout" package="com.android.systemui" resource-id="com.android.systemui:id/status_bar_container" bounds="[0,0][2400,72]" />
  <node class="android.widget.FrameLayout" package="com.example.app" bounds="[0,0][2400,1080]">
    <node class="android.widget.Button" package="com.example.app" resource-id="com.example.app:id/open" text="Open" clickable="true" bounds="[60,120][360,264]" />
    <node class="android.view.View" package="com.example.app" resource-id="android:id/navigationBarBackground" bounds="[2256,0][2400,1080]" />
  </node>
  <node class="android.widget.PopupWindow$PopupDecorView" package="com.example.app" bounds="[60,276][480,540]">
    <node class="android.widget.CheckedTextView" package="com.example.app" text="Option A" clickable="true" bounds="[72,288][468,408]" />
  </node>
</hierarchy>`;

    const layers = parseAndroidLayersFromXml(xml, { density: 3 });
    expect(layers).toHaveLength(2);
    expect(layers[0].safeArea).toEqual({
      insets: { top: 24, right: 48 },
      source: 'accessibility-tree',
    });
    expect(layers[1].safeArea).toEqual({
      insets: { top: 24, right: 48 },
      source: 'accessibility-tree',
    });
  });

  it('never guesses safeArea from keyboards, app toolbars, bottom navs, floating bars, or invisible system bars', () => {
    const xml = `<?xml version='1.0' encoding='UTF-8' ?>
<hierarchy rotation="0">
  <node class="android.widget.FrameLayout" package="com.example.app" bounds="[0,0][1080,2400]">
    <node class="androidx.appcompat.widget.Toolbar" package="com.example.app" resource-id="com.example.app:id/toolbar" bounds="[0,0][1080,168]">
      <node class="android.widget.TextView" package="com.example.app" resource-id="com.example.app:id/title" text="Home" bounds="[48,48][300,120]" />
    </node>
    <node class="android.widget.Button" package="com.example.app" resource-id="com.example.app:id/action" text="Submit" clickable="true" bounds="[48,300][400,444]" />
    <node class="com.google.android.material.bottomnavigation.BottomNavigationView" package="com.example.app" resource-id="com.example.app:id/bottom_nav" bounds="[0,2160][1080,2400]" />
    <node class="android.view.View" package="com.example.app" resource-id="android:id/statusBarBackground" visible-to-user="false" bounds="[0,0][1080,84]" />
    <node class="android.widget.FrameLayout" package="com.android.systemui" resource-id="com.android.systemui:id/status_bar_container" bounds="[180,60][900,132]" />
  </node>
  <node class="android.widget.FrameLayout" package="com.google.android.inputmethod.latin" bounds="[0,1500][1080,2400]" />
</hierarchy>`;

    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.safeArea).toBeUndefined();

    const analysis = analyzeAtomsAndOptical({
      atoms: parsed.atoms,
      viewport: { width: Math.round(parsed.viewport.width), height: Math.round(parsed.viewport.height) },
      platform: 'android',
      unit: 'dp',
      scaleFactor: 3,
      snapshotSafeArea: parsed.safeArea,
    });
    expect(analysis.coverage?.safeArea.status).toBe('inferred-default');
    expect(analysis.coverage?.safeArea.top?.confirmed).toBe(false);
    expect(analysis.coverage?.safeArea.bottom?.confirmed).toBe(false);
  });

  it('emits visibleRect only for atoms partially clipped by viewport or ScrollView/RecyclerView ancestors', () => {
    const xml = `<?xml version='1.0' encoding='UTF-8' ?>
<hierarchy rotation="0">
  <node class="android.widget.FrameLayout" package="com.example.app" bounds="[0,0][1080,2400]">
    <node class="android.widget.Button" package="com.example.app" resource-id="com.example.app:id/unclipped" text="Normal" clickable="true" bounds="[48,300][408,444]" />
    <node class="android.widget.Button" package="com.example.app" resource-id="com.example.app:id/vp_clipped" text="Edge" clickable="true" bounds="[960,300][1200,444]" />
    <node class="androidx.recyclerview.widget.RecyclerView" package="com.example.app" bounds="[48,600][1032,1200]">
      <node class="android.widget.Button" package="com.example.app" resource-id="com.example.app:id/scroll_clipped" text="Bottom Row" clickable="true" bounds="[72,1110][432,1254]" />
    </node>
  </node>
</hierarchy>`;

    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    const unclipped = parsed.atoms.find((a) => a.testId === 'com.example.app:id/unclipped')!;
    const vpClipped = parsed.atoms.find((a) => a.testId === 'com.example.app:id/vp_clipped')!;
    const scrollClipped = parsed.atoms.find((a) => a.testId === 'com.example.app:id/scroll_clipped')!;

    expect(unclipped.visibleRect).toBeUndefined();
    expect(unclipped.boundsEvidence).toEqual({ layout: 'accessibility-tree' });

    expect(vpClipped.rect).toEqual(box(320, 100, 400, 148));
    expect(vpClipped.visibleRect).toEqual(box(320, 100, 360, 148));
    expect(vpClipped.boundsEvidence).toEqual({
      layout: 'accessibility-tree',
      visible: 'accessibility-tree',
    });

    expect(scrollClipped.rect).toEqual(box(24, 370, 144, 418));
    expect(scrollClipped.visibleRect).toEqual(box(24, 370, 144, 400));
    expect(scrollClipped.boundsEvidence).toEqual({
      layout: 'accessibility-tree',
      visible: 'accessibility-tree',
    });
  });

  it('attaches independent visualRect/hitRect/visibleRect and physical windowSafeAreaInsets without copying rect or guessing ambiguous matches', () => {
    const xml = `<?xml version='1.0' encoding='UTF-8' ?>
<hierarchy rotation="0">
  <node class="android.widget.FrameLayout" package="com.example.app" bounds="[0,0][1080,2400]">
    <node class="android.widget.Button" package="com.example.app" resource-id="com.example.app:id/compact_cta" text="Go" clickable="true" bounds="[42,315][147,420]" />
    <node class="android.widget.Button" package="com.example.app" resource-id="com.example.app:id/dup_btn" text="Item" clickable="true" bounds="[42,525][315,651]" />
    <node class="android.widget.Button" package="com.example.app" resource-id="com.example.app:id/dup_btn" text="Item" clickable="true" bounds="[42,735][315,861]" />
    <node class="android.view.View" package="com.example.app" resource-id="android:id/statusBarBackground" bounds="[0,0][1080,84]" />
  </node>
</hierarchy>`;

    // 420dpi -> density = 2.625. compact_cta layout rect = 16..56 x 120..160 (40x40dp, below 48dp touch target)
    // Supply physical TouchDelegate hitRect (126x126px = 48x48dp) + visualRect (94.5x84px = 36x32dp) + physical window insets
    const parsed = parseAndroidUiAutomatorXml(xml, {
      density: 2.625,
      nativeMeasurements: {
        units: 'physical',
        windowSafeAreaInsets: { top: 105, bottom: 63 }, // 40dp, 24dp
        elementBounds: [
          {
            match: { testId: 'com.example.app:id/compact_cta' },
            hitRect: box(31.5, 304.5, 157.5, 430.5), // 12..60 x 116..164 = 48x48dp
            visualRect: box(47.25, 325.5, 141.75, 409.5), // 18..54 x 124..156 = 36x32dp
          },
          {
            // Ambiguous match (matches both dup_btn nodes) — must be skipped, not guessed
            match: { testId: 'com.example.app:id/dup_btn' },
            hitRect: box(42, 525, 315, 651),
          },
        ],
      },
    });

    // window-insets takes precedence over tree statusBarBackground (32dp)
    expect(parsed.safeArea).toEqual({
      insets: { top: 40, bottom: 24 },
      source: 'window-insets',
    });

    const compact = parsed.atoms.find((a) => a.testId === 'com.example.app:id/compact_cta')!;
    expect(compact.rect).toEqual(box(16, 120, 56, 160));
    expect(compact.hitRect).toEqual(box(12, 116, 60, 164));
    expect(compact.visualRect).toEqual(box(18, 124, 54, 156));
    expect(compact.visibleRect).toBeUndefined();
    expect(compact.boundsEvidence).toEqual({
      layout: 'accessibility-tree',
      hit: 'native-view',
      visual: 'native-view',
    });

    const dups = parsed.atoms.filter((a) => a.testId === 'com.example.app:id/dup_btn');
    expect(dups).toHaveLength(2);
    expect(dups.every((a) => a.hitRect === undefined)).toBe(true);

    // Core touch-target-too-small must honor the 48x48dp hitRect and NOT fire on compact_cta
    const analysis = analyzeAtomsAndOptical({
      atoms: parsed.atoms,
      viewport: { width: Math.round(parsed.viewport.width), height: Math.round(parsed.viewport.height) },
      platform: 'android',
      unit: 'dp',
      scaleFactor: 2.625,
      snapshotSafeArea: parsed.safeArea,
    });
    expect(analysis.findings.some((f) => f.rule === 'touch-target-too-small' && f.subject.id === compact.id)).toBe(false);
    expect(analysis.coverage?.bounds).toEqual({
      withVisualRect: 1,
      withHitRect: 1,
      withVisibleRect: 0,
    });
  });
});

describe('iOS WDA & idb safeArea, boundsEvidence, visibleRect & nativeMeasurements', () => {
  it('extracts top safeArea from WDA XML StatusBar while keeping bottom unmeasured and non-status bars excluded', () => {
    const wdaXml = `<?xml version="1.0" encoding="UTF-8"?>
<AppiumAUT>
  <XCUIElementTypeApplication name="Demo" x="0" y="0" width="393" height="852" visible="true">
    <XCUIElementTypeStatusBar x="0" y="0" width="393" height="54" visible="true" />
    <XCUIElementTypeNavigationBar x="0" y="54" width="393" height="44" visible="true">
      <XCUIElementTypeStaticText label="Settings" x="140" y="64" width="113" height="24" visible="true" />
    </XCUIElementTypeNavigationBar>
    <XCUIElementTypeButton name="primary_cta" label="Save" x="20" y="160" width="353" height="48" visible="true" enabled="true" />
    <XCUIElementTypeTabBar x="0" y="769" width="393" height="83" visible="true" />
  </XCUIElementTypeApplication>
</AppiumAUT>`;

    const parsed = parseIosAccessibilityTree(wdaXml);
    expect(parsed.safeArea).toEqual({
      insets: { top: 54 },
      source: 'accessibility-tree',
    });

    const btn = parsed.atoms.find((a) => a.testId === 'primary_cta')!;
    expect(btn.visibleRect).toBeUndefined();
    expect(btn.visualRect).toBeUndefined();
    expect(btn.hitRect).toBeUndefined();
    expect(btn.boundsEvidence).toEqual({ layout: 'accessibility-tree' });

    const analysis = analyzeAtomsAndOptical({
      atoms: parsed.atoms,
      viewport: parsed.viewport,
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 3,
      snapshotSafeArea: parsed.safeArea,
    });
    expect(analysis.coverage?.safeArea.status).toBe('mixed');
    expect(analysis.coverage?.safeArea.top).toEqual({
      inset: 54,
      source: 'accessibility-tree',
      confirmed: true,
    });
    expect(analysis.coverage?.safeArea.bottom).toEqual({
      inset: 34,
      source: 'heuristic-default',
      confirmed: false,
    });
  });

  it('handles idb JSON landscape without StatusBar, excludes Keyboard/NavBar/floating bars, and computes ScrollView visibleRect', () => {
    const idbTree = [
      {
        type: 'Application',
        frame: { x: 0, y: 0, width: 852, height: 393 },
        children: [
          // Floating narrow StatusBar must be rejected
          { type: 'StatusBar', frame: { x: 300, y: 20, width: 120, height: 30 }, visible: true },
          // NavigationBar, TabBar, Keyboard must never be treated as safe area
          { type: 'NavigationBar', frame: { x: 0, y: 0, width: 852, height: 44 }, visible: true },
          { type: 'Keyboard', frame: { x: 0, y: 220, width: 852, height: 173 }, visible: true },
          {
            type: 'ScrollView',
            frame: { x: 59, y: 44, width: 734, height: 300 },
            children: [
              {
                type: 'Button',
                AXUniqueId: 'clipped_btn',
                AXLabel: 'More',
                frame: { x: 740, y: 80, width: 90, height: 44 },
                visible: true,
                enabled: true,
              },
              {
                type: 'Button',
                AXUniqueId: 'plain_btn',
                AXLabel: 'Done',
                frame: { x: 100, y: 80, width: 100, height: 44 },
                visible: true,
                enabled: true,
              },
            ],
          },
        ],
      },
    ];

    const parsed = parseIosAccessibilityTree(idbTree);
    expect(parsed.viewport).toEqual({ width: 852, height: 393 });
    expect(parsed.safeArea).toBeUndefined();

    const clipped = parsed.atoms.find((a) => a.testId === 'clipped_btn')!;
    const plain = parsed.atoms.find((a) => a.testId === 'plain_btn')!;

    expect(clipped.rect).toEqual(box(740, 80, 830, 124));
    expect(clipped.visibleRect).toEqual(box(740, 80, 793, 124));
    expect(clipped.boundsEvidence).toEqual({
      layout: 'accessibility-tree',
      visible: 'accessibility-tree',
    });

    expect(plain.visibleRect).toBeUndefined();
    expect(plain.boundsEvidence).toEqual({ layout: 'accessibility-tree' });
  });

  it('infers fractional iOS scaleFactor from screenshot PNG before scaling physical nativeMeasurements', async () => {
    const dir = await makeTempDir();
    const treePath = join(dir, 'ios-tree.json');
    const shotPath = join(dir, 'ios-shot.png');

    // Viewport 414x896 with PNG width 1080x2338 -> scaleFactor = round2(1080 / 414) = 2.61
    const tree = {
      type: 'XCUIElementTypeApplication',
      rect: { x: 0, y: 0, width: 414, height: 896 },
      children: [
        {
          type: 'XCUIElementTypeButton',
          name: 'icon_btn',
          label: 'Edit',
          rect: { x: 20, y: 120, width: 32, height: 32 },
          isVisible: true,
          isEnabled: true,
        },
      ],
    };
    await writeFile(treePath, JSON.stringify(tree), 'utf8');
    await writeFile(shotPath, encodePng(createPixelImage(1080, 2338, [255, 255, 255, 255])));

    const snap = await loadIosDumpSnapshot({
      treePath,
      screenshotPath: shotPath,
      nativeMeasurements: {
        units: 'physical',
        windowSafeAreaInsets: { top: 125.28, bottom: 88.74 }, // 48pt, 34pt @ 2.61
        elementBounds: [
          {
            match: { testId: 'icon_btn' },
            hitRect: box(36.54, 297.54, 151.38, 412.38), // 14..58 x 114..158 = 44x44pt
            visualRect: box(57.42, 318.42, 130.5, 391.5), // 22..50 x 122..150 = 28x28pt
          },
        ],
      },
    });

    expect(snap.scaleFactor).toBe(2.61);
    expect(snap.safeArea).toEqual({
      insets: { top: 48, bottom: 34 },
      source: 'window-insets',
    });
    expect(snap.atoms[0].hitRect).toEqual(box(14, 114, 58, 158));
    expect(snap.atoms[0].visualRect).toEqual(box(22, 122, 50, 150));
    expect(snap.atoms[0].boundsEvidence).toEqual({
      layout: 'accessibility-tree',
      hit: 'native-view',
      visual: 'native-view',
    });
  });

  it('shares safeArea across same-frame split iOS layers without leaking unrelated bounds', () => {
    const tree = {
      type: 'XCUIElementTypeApplication',
      rect: { x: 0, y: 0, width: 393, height: 852 },
      children: [
        { type: 'XCUIElementTypeStatusBar', rect: { x: 0, y: 0, width: 393, height: 59 }, visible: true },
        {
          type: 'XCUIElementTypeButton',
          name: 'trigger_btn',
          label: 'Filter',
          rect: { x: 20, y: 120, width: 100, height: 44 },
          visible: true,
          enabled: true,
        },
        {
          type: 'XCUIElementTypePopover',
          label: 'Filter Menu',
          rect: { x: 20, y: 170, width: 200, height: 140 },
          visible: true,
          children: [
            {
              type: 'XCUIElementTypeButton',
              name: 'opt_1',
              label: 'Newest',
              rect: { x: 28, y: 180, width: 184, height: 44 },
              visible: true,
              enabled: true,
            },
          ],
        },
      ],
    };

    const layers = parseIosLayersFromTree(tree);
    expect(layers).toHaveLength(2);
    expect(layers[0].safeArea).toEqual({ insets: { top: 59 }, source: 'accessibility-tree' });
    expect(layers[1].safeArea).toEqual({ insets: { top: 59 }, source: 'accessibility-tree' });
  });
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

    // Separate frame: no StatusBar, no nativeMeasurements — must NOT inherit base frame's windowSafeAreaInsets or elementBounds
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

    // 1. Base frame uses window-insets (top=59, bottom=34); extra frame has NO measurements -> inferred-default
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
    // base_btn top=50 < 59 -> confirmed safe-area-violation
    const topViolation = scan1.results[0].analysis.findings.find((f) => f.rule === 'safe-area-violation');
    expect(topViolation?.spacingMetrics?.evidenceSource).toBe('window-insets');
    expect(topViolation?.spacingMetrics?.isInferred).toBe(false);

    // Extra frame must be completely isolated from base frame's measurements
    expect(extraCov.safeArea.status).toBe('inferred-default');
    expect(extraCov.safeArea.top?.confirmed).toBe(false);
    expect(extraCov.bounds.withHitRect).toBe(0);

    // 2. Explicit analyzerOptions.safeAreaInsets overrides window-insets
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
        nativeMeasurements: { units: 'physical', windowSafeAreaInsets: { top: 500 } }, // 250dp > 200dp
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

    // Ensure loadAndroidDumpSnapshots and loadIosDumpSnapshots preserve empty safeArea cleanly
    const snaps = await loadAndroidDumpSnapshots({ treePath: androidPath });
    expect(snaps[0].safeArea).toBeUndefined();
    const iosPath = join(dir, 'i.json');
    await writeFile(iosPath, JSON.stringify({ type: 'Application', rect: { x: 0, y: 0, width: 393, height: 852 }, children: [] }), 'utf8');
    const iosSnaps = await loadIosDumpSnapshots({ treePath: iosPath });
    expect(iosSnaps[0].safeArea).toBeUndefined();

    // Reject null units, null source, and pre-rounding out-of-range physical insets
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

    // Reject elementBounds arrays exceeding MAX_NATIVE_ELEMENT_BOUNDS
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
        // Frame-wide duplicate testId must NOT receive hitRect on either layer
        expect(allAtoms.filter((a) => a.testId === 'dup').every((a) => a.hitRect === undefined)).toBe(true);
        // Fully clipped atom inside ScrollView must be excluded
        expect(allAtoms.find((a) => a.testId === 'gone')).toBeUndefined();
        // Partially clipped atom retains its 15-unit visibleRect
        const part = allAtoms.find((a) => a.testId === 'part');
        expect(part?.visibleRect?.height).toBe(15);
        expect(part?.boundsEvidence?.visible).toBe('accessibility-tree');
      }

      // Disambiguating with layoutRect attaches hitRect only to the targeted layer's atom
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
      expect(disambiguated[0].atoms.find((a) => a.testId === 'dup')?.hitRect).toBeUndefined();
      expect(disambiguated[1].atoms.find((a) => a.testId === 'dup')?.hitRect).toEqual(hitRect);

      // End-to-end scan emits no findings for the fully clipped atom and isolates extraLayers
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
      // Primary frame layers use window-insets; independent extra frame uses tree status bar (55)
      expect(scan.results[0].analysis.coverage?.safeArea.bottom).toEqual({
        inset: 12,
        source: 'window-insets',
        confirmed: true,
      });
      expect(scan.results[scan.results.length - 1].analysis.coverage?.safeArea.top).toEqual({
        inset: 55,
        source: 'accessibility-tree',
        confirmed: true,
      });
    }
  });

  it('rejects offscreen, partially offscreen, and hidden-ancestor/hidden-attribute status bars on Android and iOS', async () => {
    const dir = await makeTempDir();

    const androidCases = [
      // Offscreen status bar (x=500, width=400 in 400px viewport)
      `<hierarchy><node class="android.widget.FrameLayout" bounds="[0,0][400,800]">
        <node class="android.view.View" resource-id="android:id/statusBarBackground" bounds="[500,0][900,55]" />
        <node class="android.widget.Button" text="Go" clickable="true" bounds="[20,120][80,168]" />
      </node></hierarchy>`,
      // Partially offscreen status bar (visible span 100px < 60% of 400px)
      `<hierarchy><node class="android.widget.FrameLayout" bounds="[0,0][400,800]">
        <node class="android.view.View" resource-id="android:id/statusBarBackground" bounds="[300,0][700,55]" />
        <node class="android.widget.Button" text="Go" clickable="true" bounds="[20,120][80,168]" />
      </node></hierarchy>`,
      // Status bar inside a hidden ancestor container
      `<hierarchy><node class="android.widget.FrameLayout" bounds="[0,0][400,800]">
        <node class="android.widget.FrameLayout" visible-to-user="false" bounds="[0,0][400,800]">
          <node class="android.view.View" resource-id="android:id/statusBarBackground" bounds="[0,0][400,55]" />
        </node>
        <node class="android.widget.Button" text="Go" clickable="true" bounds="[20,120][80,168]" />
      </node></hierarchy>`,
    ];
    for (const xml of androidCases) {
      expect(parseAndroidUiAutomatorXml(xml, { density: 1 }).safeArea).toBeUndefined();
    }

    const iosCases = [
      // Offscreen status bar (x=500, width=400 in 400pt viewport)
      `<XCUIElementTypeApplication x="0" y="0" width="400" height="800">
        <XCUIElementTypeStatusBar x="500" y="0" width="400" height="55" />
        <XCUIElementTypeButton x="20" y="120" width="60" height="48" name="one" label="Go" />
      </XCUIElementTypeApplication>`,
      // Partially offscreen status bar (visible span 100pt < 60% of 400pt)
      `<XCUIElementTypeApplication x="0" y="0" width="400" height="800">
        <XCUIElementTypeStatusBar x="300" y="0" width="400" height="55" />
        <XCUIElementTypeButton x="20" y="120" width="60" height="48" name="one" label="Go" />
      </XCUIElementTypeApplication>`,
      // Direct isVisible="false" on XML StatusBar
      `<XCUIElementTypeApplication x="0" y="0" width="400" height="800">
        <XCUIElementTypeStatusBar x="0" y="0" width="400" height="55" isVisible="false" />
        <XCUIElementTypeButton x="20" y="120" width="60" height="48" name="one" label="Go" />
      </XCUIElementTypeApplication>`,
      // Direct visible="0" on XML StatusBar
      `<XCUIElementTypeApplication x="0" y="0" width="400" height="800">
        <XCUIElementTypeStatusBar x="0" y="0" width="400" height="55" visible="0" />
        <XCUIElementTypeButton x="20" y="120" width="60" height="48" name="one" label="Go" />
      </XCUIElementTypeApplication>`,
      // StatusBar inside a hidden ancestor container
      `<XCUIElementTypeApplication x="0" y="0" width="400" height="800">
        <XCUIElementTypeOther x="0" y="0" width="400" height="800" isVisible="false">
          <XCUIElementTypeStatusBar x="0" y="0" width="400" height="55" />
        </XCUIElementTypeOther>
        <XCUIElementTypeButton x="20" y="120" width="60" height="48" name="one" label="Go" />
      </XCUIElementTypeApplication>`,
    ];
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
    expect(parsedSingle.safeArea?.insets.top).toBe(40);

    const parsedLayers = parseIosLayersFromTree(iosXml, {
      scaleFactor: 2.5,
      nativeMeasurements: physicalMeasurements,
    });
    expect(parsedLayers[0].safeArea?.insets.top).toBe(40);

    const dumpedSingle = await loadIosDumpSnapshot({
      treePath,
      parseOptions: { scaleFactor: 2.5 },
      nativeMeasurements: physicalMeasurements,
    });
    expect(dumpedSingle.scaleFactor).toBe(2.5);
    expect(dumpedSingle.safeArea?.insets.top).toBe(40);

    const dumpedMulti = await loadIosDumpSnapshots({
      treePath,
      parseOptions: { scaleFactor: 2.5 },
      nativeMeasurements: physicalMeasurements,
    });
    expect(dumpedMulti[0].scaleFactor).toBe(2.5);
    expect(dumpedMulti[0].safeArea?.insets.top).toBe(40);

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
    expect(captured[0].safeArea?.insets.top).toBe(40);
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
    const start = performance.now();
    const [matched] = applyNativeElementBoundsAcrossLayers([atoms], normalized?.elementBounds);
    const elapsedMs = performance.now() - start;

    expect(matched).toHaveLength(count);
    expect(matched[0].hitRect).toEqual(box(8, -4, 128, 44));
    expect(matched[count - 1].hitRect).toEqual(
      box(8, (count - 1) * 48 - 4, 128, (count - 1) * 48 + 44),
    );
    expect(elapsedMs).toBeLessThan(80);
  });
});
