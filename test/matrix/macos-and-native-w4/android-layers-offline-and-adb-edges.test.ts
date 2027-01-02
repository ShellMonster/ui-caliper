import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { captureAndroidDeviceSnapshots } from '../../../src/adapters/android/adb.js';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseAndroidLayersFromXml, parseAndroidLayersWithRelations } from '../../../src/adapters/android/layers.js';
import { loadAndroidDumpSnapshot, loadAndroidDumpSnapshots } from '../../../src/adapters/android/offline.js';
import type { PinnedFileIdentity } from '../../../src/runtime/safe-fs.js';
import { renderSynthScene } from '../../kit/pixel-synth/index.js';

function makeAndroidPng(wPx: number, hPx: number): Buffer {
  return renderSynthScene({
    width: wPx,
    height: hPx,
    background: [248, 250, 252, 1],
    ssaaFactor: 1,
    boxes: [],
    glyphs: [],
  }).png;
}

describe('Android layers, modal backdrops, structural popup dedup, offline loading, and ADB bounds', () => {
  it('deduplicates structural PopupDecorView > DropDownListView and DialogTitle inside AlertDialog while preserving nested overlays', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][1080,2400]">
    <node class="android.widget.Button" resource-id="com.demo.app:id/open_menu" text="Menu" clickable="true" bounds="[60,200][300,320]" />
    <node class="android.widget.PopupWindow$PopupDecorView" bounds="[60,330][540,750]">
      <node class="android.widget.DropDownListView" bounds="[66,336][534,744]">
        <node class="android.widget.Button" text="Share" clickable="true" bounds="[80,360][500,480]" />
      </node>
    </node>
    <node class="androidx.appcompat.app.AlertDialog" bounds="[90,700][990,1400]">
      <node class="androidx.appcompat.widget.DialogTitle" resource-id="com.demo.app:id/alertTitle" text="Delete?" bounds="[130,740][950,840]" />
      <node class="android.widget.Button" text="Confirm" clickable="true" bounds="[640,1240][920,1360]" />
    </node>
  </node>
</hierarchy>`;

    const bundle = parseAndroidLayersWithRelations(xml, { density: 3, screenWidthPx: 1080, screenHeightPx: 2400 });
    // Base + 1 PopupDecorView (DropDownListView collapsed!) + 1 AlertDialog (DialogTitle collapsed!) = 3 layers
    expect(bundle.layers).toHaveLength(3);
    expect(bundle.layers[0].layer.kind).toBe('base');
    expect(bundle.layers[1].layer.kind).toBe('dropdown');
    expect(bundle.layers[2].layer.kind).toBe('dialog');
    // Strict layer atom isolation: base only sees open_menu, not Share or Confirm
    expect(bundle.layers[0].atoms.map((a) => a.text)).toEqual(['Menu']);
    expect(bundle.layers[1].atoms.map((a) => a.text)).toEqual(['Share']);
    expect(bundle.layers[2].atoms.map((a) => a.text)).toContain('Confirm');

    const layersOnly = parseAndroidLayersFromXml(xml, { density: 3, screenWidthPx: 1080, screenHeightPx: 2400 });
    expect(layersOnly).toHaveLength(3);
  });

  it('collects modal sibling scrim backdrops, dedicated host ancestor backdrops, and ignores transparent scrims', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][1080,2400]">
    <node class="android.widget.Button" text="Underlying" clickable="true" bounds="[60,200][300,320]" />
    <node class="android.widget.FrameLayout" background-color="#80000000" bounds="[0,0][1080,2400]">
      <node class="android.view.View" background-color="#00000000" bounds="[0,0][1080,2400]" />
      <node class="android.view.View" background-color="#66000000" bounds="[0,0][1080,2400]" />
      <node class="com.google.android.material.bottomsheet.BottomSheetDialog" resource-id="com.demo.app:id/design_bottom_sheet" bounds="[0,1400][1080,2400]">
        <node class="android.widget.Button" text="Apply Filter" clickable="true" bounds="[60,1500][1020,1644]" />
      </node>
    </node>
  </node>
</hierarchy>`;

    const bundle = parseAndroidLayersWithRelations(xml, { density: 3, screenWidthPx: 1080, screenHeightPx: 2400 });
    expect(bundle.layers).toHaveLength(2);
    const sheetOcc = bundle.occlusionNodes[1];
    expect(sheetOcc.role).toBe('embedded');
    expect(sheetOcc.backdropRects).toHaveLength(1);
    expect(sheetOcc.ancestorBackdropRects).toHaveLength(1);
    expect(sheetOcc.backdropRects?.[0].width).toBe(360);
    expect(sheetOcc.backdropRects?.[0].height).toBe(800);
  });

  it('emits transientChromeOcclusions when a same-frame Snackbar overlaps base bottom-bar navigation controls', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][1080,2400]">
    <node class="com.google.android.material.bottomnavigation.BottomNavigationView" resource-id="com.demo.app:id/bottom_nav" bounds="[0,2200][1080,2400]">
      <node class="android.widget.Button" resource-id="com.demo.app:id/tab_home" text="Home" clickable="true" bounds="[30,2230][330,2370]" />
      <node class="android.widget.Button" resource-id="com.demo.app:id/tab_profile" text="Profile" clickable="true" bounds="[720,2230][1020,2370]" />
    </node>
    <node class="com.google.android.material.snackbar.SnackbarLayout" resource-id="com.demo.app:id/snackbar" text="Saved" bounds="[24,2210][1056,2360]" />
  </node>
</hierarchy>`;

    const bundle = parseAndroidLayersWithRelations(xml, { density: 3, screenWidthPx: 1080, screenHeightPx: 2400 });
    const baseMeta = bundle.layers[0].pageMeta;
    expect(baseMeta?.transientChromeOcclusions?.length).toBeGreaterThanOrEqual(2);
    expect(baseMeta?.transientChromeOcclusions?.[0].chromeKind).toBe('bottom-bar');
    expect(baseMeta?.transientChromeOcclusions?.[0].sameFrameVerified).toBe(true);
  });

  it('handles secondary top-level overlay windows and foldable wide displays in extract & offline snapshot loaders', async () => {
    // Foldable inner display: 2208x1840px @3x -> 736x613.33dp, with a secondary PopupWindow root
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node class="android.widget.FrameLayout" package="com.fold.app" bounds="[0,0][2208,1840]">
    <node class="android.widget.Button" resource-id="com.fold.app:id/btn_left" text="Left Pane" clickable="true" font-size="14" bounds="[60,120][420,264]" />
    <node class="android.widget.Button" resource-id="com.fold.app:id/btn_right" text="Right Pane" clickable="true" font-size="14" bounds="[1200,120][1560,264]" />
  </node>
  <node class="android.widget.PopupWindow" package="com.fold.app" bounds="[1200,280][1740,640]">
    <node class="android.widget.Button" resource-id="com.fold.app:id/pop_opt" text="Inspect" clickable="true" bounds="[1230,310][1710,430]" />
  </node>
</hierarchy>`;

    const single = parseAndroidUiAutomatorXml(xml, { density: 3, screenWidthPx: 2208, screenHeightPx: 1840 });
    expect(single.packageName).toBe('com.fold.app');
    expect(single.viewport).toEqual({ width: 736, height: 613.33 });

    const dir = await mkdtemp(join(tmpdir(), 'w4-and-off-'));
    try {
      const xmlPath = join(dir, 'fold.xml');
      const pngPath = join(dir, 'fold.png');
      await writeFile(xmlPath, xml, 'utf8');
      await writeFile(pngPath, makeAndroidPng(2208, 1840));

      const singleSnap = await loadAndroidDumpSnapshot({
        treePath: xmlPath,
        screenshotPath: pngPath,
        density: 3,
      });
      expect(singleSnap.platform).toBe('android');
      expect(singleSnap.unit).toBe('dp');
      expect(singleSnap.screenSizePx).toEqual({ width: 2208, height: 1840 });
      expect(singleSnap.layer).toBeUndefined();

      const pinnedInputs: PinnedFileIdentity[] = [];
      const multiSnaps = await loadAndroidDumpSnapshots({
        treePath: xmlPath,
        screenshotPath: pngPath,
        density: 3,
        splitDetectedLayers: true,
        pinnedInputs,
      });
      expect(multiSnaps).toHaveLength(2);
      expect(multiSnaps[0].layer?.kind).toBe('base');
      expect(multiSnaps[1].layer?.kind).toBe('dropdown');
      expect(multiSnaps[0].opticalOcclusions).toHaveLength(1);
      expect(pinnedInputs).toHaveLength(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects invalid ADB capture timeoutMs and density before invoking adb subprocess', async () => {
    await expect(captureAndroidDeviceSnapshots({ timeoutMs: 500 })).rejects.toThrow(RangeError);
    await expect(captureAndroidDeviceSnapshots({ timeoutMs: 120_001 })).rejects.toThrow(RangeError);
    await expect(captureAndroidDeviceSnapshots({ density: 0.1 })).rejects.toThrow(RangeError);
    await expect(captureAndroidDeviceSnapshots({ density: 25 })).rejects.toThrow(RangeError);
  });
});
