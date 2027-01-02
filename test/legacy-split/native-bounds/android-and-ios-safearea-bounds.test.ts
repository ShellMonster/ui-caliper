import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseAndroidLayersFromXml } from '../../../src/adapters/android/layers.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { parseIosLayersFromTree } from '../../../src/adapters/ios/layers.js';
import { loadIosDumpSnapshot } from '../../../src/adapters/ios/offline.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { createPixelImage, encodePng } from '../../../src/core/png-codec.js';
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

describe('Android UIAutomator safeArea, boundsEvidence, visibleRect & nativeMeasurements', () => {
  it('extracts portrait system bars from android:id statusBarBackground & navigationBarBackground at fractional density', () => {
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
    expect(analysis.coverage).toBeDefined();
    expect(analysis.coverage!.safeArea.status).toBe('measured');
    expect(analysis.coverage!.safeArea.top).toEqual({
      inset: 32,
      source: 'accessibility-tree',
      confirmed: true,
    });
    expect(analysis.coverage!.safeArea.bottom).toEqual({
      inset: 48,
      source: 'accessibility-tree',
      confirmed: true,
    });
    expect(analysis.coverage!.bounds).toEqual({
      withVisualRect: 0,
      withHitRect: 0,
      withVisibleRect: 0,
    });
  });

  it('extracts landscape left/right navigation bar and com.android.systemui status bar across split layers', () => {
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
  <node class="android.widget.FrameLayout" package="com.android.inputmethod.latin" bounds="[0,1500][1080,2400]" />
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
    expect(analysis.coverage).toBeDefined();
    expect(analysis.coverage!.safeArea.status).toBe('inferred-default');
    expect(analysis.coverage!.safeArea.top).toBeDefined();
    expect(analysis.coverage!.safeArea.top!.confirmed).toBe(false);
    expect(analysis.coverage!.safeArea.bottom).toBeDefined();
    expect(analysis.coverage!.safeArea.bottom!.confirmed).toBe(false);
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

    const parsed = parseAndroidUiAutomatorXml(xml, {
      density: 2.625,
      nativeMeasurements: {
        units: 'physical',
        windowSafeAreaInsets: { top: 105, bottom: 63 },
        elementBounds: [
          {
            match: { testId: 'com.example.app:id/compact_cta' },
            hitRect: box(31.5, 304.5, 157.5, 430.5),
            visualRect: box(47.25, 325.5, 141.75, 409.5),
          },
          {
            match: { testId: 'com.example.app:id/dup_btn' },
            hitRect: box(42, 525, 315, 651),
          },
        ],
      },
    });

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

    const analysis = analyzeAtomsAndOptical({
      atoms: parsed.atoms,
      viewport: { width: Math.round(parsed.viewport.width), height: Math.round(parsed.viewport.height) },
      platform: 'android',
      unit: 'dp',
      scaleFactor: 2.625,
      snapshotSafeArea: parsed.safeArea,
    });
    expect(analysis.findings.some((f) => f.rule === 'touch-target-too-small' && f.subject.id === compact.id)).toBe(false);
    expect(analysis.coverage).toBeDefined();
    expect(analysis.coverage!.bounds).toEqual({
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
    expect(analysis.coverage).toBeDefined();
    expect(analysis.coverage!.safeArea.status).toBe('mixed');
    expect(analysis.coverage!.safeArea.top).toEqual({
      inset: 54,
      source: 'accessibility-tree',
      confirmed: true,
    });
    expect(analysis.coverage!.safeArea.bottom).toEqual({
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
          { type: 'StatusBar', frame: { x: 300, y: 20, width: 120, height: 30 }, visible: true },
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
        windowSafeAreaInsets: { top: 125.28, bottom: 88.74 },
        elementBounds: [
          {
            match: { testId: 'icon_btn' },
            hitRect: box(36.54, 297.54, 151.38, 412.38),
            visualRect: box(57.42, 318.42, 130.5, 391.5),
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
