import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseAndroidLayersFromXml } from '../../../src/adapters/android/layers.js';
import { loadAndroidDumpSnapshot } from '../../../src/adapters/android/offline.js';
import { encodePng } from '../../../src/core/png-codec.js';
import { analyzeCaptureSnapshot } from '../../../src/runtime/node-pipeline.js';

function boundsPx(leftDp: number, topDp: number, rightDp: number, bottomDp: number, density: number): string {
  return `[${Math.round(leftDp * density)},${Math.round(topDp * density)}][${Math.round(rightDp * density)},${Math.round(bottomDp * density)}]`;
}

describe('Android protocol recovery: fractional density, popup shell dedupe, Compose merged row, inferred top bar, RecyclerView cap & corrupted screenshot degradation', () => {
  it('converts 2.625x (420dpi) and 2.75x (440dpi) fractional densities accurately from physical px to logical dp', () => {
    for (const density of [2.625, 2.75] as const) {
      const screenW = Math.round(412 * density);
      const screenH = Math.round(915 * density);
      const xml = `
        <hierarchy>
          <node class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][${screenW},${screenH}]">
            <node class="android.widget.Button" resource-id="com.demo.app:id/btn_primary" text="Continue" clickable="true" enabled="true" bounds="${boundsPx(16, 120, 196, 168, density)}" />
            <node class="android.widget.Button" resource-id="com.demo.app:id/btn_secondary" text="Cancel" clickable="true" enabled="true" bounds="${boundsPx(212, 120, 392, 168, density)}" />
          </node>
        </hierarchy>
      `;

      const parsed = parseAndroidUiAutomatorXml(xml, {
        density,
        screenWidthPx: screenW,
        screenHeightPx: screenH,
      });
      expect(parsed.density).toBe(density);
      expect(Math.abs(parsed.viewport.width - 412)).toBeLessThanOrEqual(0.5);

      const primary = parsed.atoms.find((a) => a.testId === 'com.demo.app:id/btn_primary');
      expect(primary).toBeDefined();
      expect(Math.abs(primary!.rect.left - 16)).toBeLessThanOrEqual(0.5 / density + 0.05);
      expect(Math.abs(primary!.rect.top - 120)).toBeLessThanOrEqual(0.5 / density + 0.05);
      expect(Math.abs(primary!.rect.width - 180)).toBeLessThanOrEqual(1 / density + 0.05);
      expect(Math.abs(primary!.rect.height - 48)).toBeLessThanOrEqual(1 / density + 0.05);
    }
  });

  it('filters co-extensive PopupDecorView > DropDownListView structural shell into a single isolated overlay layer', () => {
    const d = 3;
    const xml = `
      <hierarchy>
        <node class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][1170,2532]">
          <node class="android.widget.Button" resource-id="com.demo.app:id/base_btn" text="Trigger" clickable="true" bounds="${boundsPx(16, 100, 156, 148, d)}" />
        </node>
        <node class="android.widget.PopupWindow$PopupDecorView" package="com.demo.app" bounds="${boundsPx(16, 156, 216, 316, d)}">
          <node class="android.widget.DropDownListView" package="com.demo.app" bounds="${boundsPx(18, 158, 214, 314, d)}">
            <node class="android.widget.TextView" resource-id="com.demo.app:id/opt_1" text="Edit" clickable="true" bounds="${boundsPx(20, 164, 210, 212, d)}" />
            <node class="android.widget.TextView" resource-id="com.demo.app:id/opt_2" text="Share" clickable="true" bounds="${boundsPx(20, 220, 210, 268, d)}" />
          </node>
        </node>
      </hierarchy>
    `;

    const layers = parseAndroidLayersFromXml(xml, { density: d, screenWidthPx: 1170, screenHeightPx: 2532 });
    // Must produce exactly 2 layers (base + 1 dropdown), NOT 3 from the inner DropDownListView shell!
    expect(layers.length).toBe(2);
    expect(layers[0].layer.kind).toBe('base');
    expect(layers[0].atoms.some((a) => a.testId === 'com.demo.app:id/base_btn')).toBe(true);
    expect(layers[0].atoms.some((a) => a.testId === 'com.demo.app:id/opt_1')).toBe(false);

    expect(layers[1].atoms.some((a) => a.testId === 'com.demo.app:id/opt_1')).toBe(true);
    expect(layers[1].atoms.some((a) => a.testId === 'com.demo.app:id/opt_2')).toBe(true);
    expect(layers[1].atoms.some((a) => a.testId === 'com.demo.app:id/base_btn')).toBe(false);
  });

  it('retains both Compose merged clickable row and nested clickable 20x20dp ImageView child', () => {
    const d = 3;
    const xml = `
      <hierarchy>
        <node class="android.widget.FrameLayout" package="com.demo.compose" bounds="[0,0][1170,2532]">
          <node class="android.view.ViewGroup" resource-id="com.demo.compose:id/row_item" clickable="true" enabled="true" bounds="${boundsPx(16, 140, 374, 200, d)}">
            <node class="android.widget.TextView" text="Notifications" clickable="false" bounds="${boundsPx(32, 158, 220, 182, d)}" />
            <node class="android.widget.ImageView" resource-id="com.demo.compose:id/row_info_icon" content-desc="Info" clickable="true" enabled="true" bounds="${boundsPx(336, 160, 356, 180, d)}" />
          </node>
        </node>
      </hierarchy>
    `;

    const parsed = parseAndroidUiAutomatorXml(xml, {
      density: d,
      screenWidthPx: 1170,
      screenHeightPx: 2532,
    });
    const rowAtom = parsed.atoms.find((a) => a.testId === 'com.demo.compose:id/row_item');
    const iconAtom = parsed.atoms.find((a) => a.testId === 'com.demo.compose:id/row_info_icon');
    expect(rowAtom).toBeDefined();
    expect(iconAtom).toBeDefined();
    expect(iconAtom!.rect.width).toBe(20);
    expect(iconAtom!.rect.height).toBe(20);
    expect(iconAtom!.ancestorAtomIds).toContain(rowAtom!.id);
  });

  it('recovers inNavContainer for ViewGroup-disguised top app bar without leaking exemption to promo banners', () => {
    const d = 3;
    const xml = `
      <hierarchy>
        <node class="android.widget.FrameLayout" package="com.demo.nav" bounds="[0,0][1170,2532]">
          <!-- Disguised ViewGroup top app bar: top edge, back button + title + action -->
          <node class="android.view.ViewGroup" resource-id="com.demo.nav:id/custom_top_bar" bounds="${boundsPx(0, 0, 390, 56, d)}">
            <node class="android.widget.ImageButton" resource-id="com.demo.nav:id/btn_back" content-desc="Navigate up" clickable="true" bounds="${boundsPx(4, 4, 52, 52, d)}" />
            <node class="android.widget.TextView" resource-id="com.demo.nav:id/header_title" text="Settings" bounds="${boundsPx(64, 14, 200, 42, d)}" />
            <node class="android.widget.ImageButton" resource-id="com.demo.nav:id/btn_more" content-desc="More options" clickable="true" bounds="${boundsPx(338, 4, 386, 52, d)}" />
          </node>

          <!-- Ordinary promo banner below: must NOT be marked inNavContainer -->
          <node class="android.view.ViewGroup" resource-id="com.demo.nav:id/promo_banner" bounds="${boundsPx(0, 80, 390, 150, d)}">
            <node class="android.widget.Button" resource-id="com.demo.nav:id/promo_cta" text="Claim Offer" clickable="true" bounds="${boundsPx(240, 92, 374, 138, d)}" />
          </node>
        </node>
      </hierarchy>
    `;

    const parsed = parseAndroidUiAutomatorXml(xml, {
      density: d,
      screenWidthPx: 1170,
      screenHeightPx: 2532,
    });
    const backBtn = parsed.atoms.find((a) => a.testId === 'com.demo.nav:id/btn_back');
    const promoCta = parsed.atoms.find((a) => a.testId === 'com.demo.nav:id/promo_cta');
    expect(backBtn).toBeDefined();
    expect(promoCta).toBeDefined();
    expect(backBtn!.inNavContainer).toBe(true);
    expect(promoCta!.inNavContainer).toBeUndefined();
  });

  it('prunes offscreen RecyclerView rows, enforces maxRowsPerList cap, and degrades honestly on corrupted/mismatched screenshot', async () => {
    const d = 2;
    const rowsXml = Array.from({ length: 12 }, (_, i) => {
      const top = 100 + i * 60;
      return `<node class="android.widget.Button" resource-id="com.demo.list:id/row_${i}" text="Row ${i}" clickable="true" bounds="${boundsPx(16, top, 344, top + 48, d)}" />`;
    }).join('\n');
    // Add an offscreen row beyond screenH=1600px (800dp)
    const offscreenRow = `<node class="android.widget.Button" resource-id="com.demo.list:id/row_off" text="Offscreen" clickable="true" bounds="${boundsPx(16, 900, 344, 948, d)}" />`;

    const xml = `
      <hierarchy>
        <node class="android.widget.FrameLayout" package="com.demo.list" bounds="[0,0][720,1600]">
          <node class="androidx.recyclerview.widget.RecyclerView" scrollable="true" bounds="[0,180][720,1560]">
            ${rowsXml}
            ${offscreenRow}
          </node>
        </node>
      </hierarchy>
    `;

    const parsed = parseAndroidUiAutomatorXml(xml, {
      density: d,
      screenWidthPx: 720,
      screenHeightPx: 1600,
      maxRowsPerList: 5,
    });
    expect(parsed.stats.virtualItemsSampled).toBe(5);
    expect(parsed.stats.samplingTruncated).toBe(true);
    expect(parsed.atoms.some((a) => a.testId === 'com.demo.list:id/row_off')).toBe(false);
    expect(parsed.atoms.some((a) => a.testId === 'com.demo.list:id/row_4')).toBe(true);
    expect(parsed.atoms.some((a) => a.testId === 'com.demo.list:id/row_5')).toBe(false);

    // Corrupted PNG file rejected cleanly by loadAndroidDumpSnapshot; mismatched PNG dimensions degrade optical while preserving L0 geometry
    const dir = mkdtempSync(join(tmpdir(), 'caliper-and-proto-'));
    try {
      const treePath = join(dir, 'tree.xml');
      const badPngPath = join(dir, 'corrupt.png');
      const mismatchPngPath = join(dir, 'mismatch.png');
      const driftXml = `
        <hierarchy>
          <node class="android.widget.FrameLayout" package="com.demo.err" bounds="[0,0][720,1600]">
            <node class="android.widget.Button" resource-id="com.demo.err:id/a" text="One" clickable="true" bounds="${boundsPx(16, 100, 156, 148, d)}" />
            <node class="android.widget.Button" resource-id="com.demo.err:id/b" text="Two" clickable="true" bounds="${boundsPx(24, 160, 164, 208, d)}" />
            <node class="android.widget.Button" resource-id="com.demo.err:id/c" text="Three" clickable="true" bounds="${boundsPx(16, 220, 156, 268, d)}" />
          </node>
        </hierarchy>
      `;
      writeFileSync(treePath, driftXml, 'utf8');
      writeFileSync(badPngPath, Buffer.from('not-a-valid-png-header'), 'binary');

      await expect(
        loadAndroidDumpSnapshot({ treePath, screenshotPath: badPngPath, density: d }),
      ).rejects.toThrow();

      // Without screenshot (geometry-only fallback after corrupted PNG rejection), optical degrades cleanly to 'no-screenshot' while preserving 100% of L0 geometry findings
      const snapNoShot = await loadAndroidDumpSnapshot({
        treePath,
        density: d,
        screenWidthPx: 720,
        screenHeightPx: 1600,
      });
      const analyzedGeomOnly = await analyzeCaptureSnapshot(snapNoShot);
      expect(analyzedGeomOnly.analysis.coverage).toBeDefined();
      expect(analyzedGeomOnly.analysis.coverage!.optical.executed).toBe(false);
      expect(analyzedGeomOnly.analysis.coverage!.optical.disabledReason).toBe('no-screenshot');
      expect(
        analyzedGeomOnly.analysis.findings.some(
          (f) => f.rule === 'x-rail-left-drift' && f.subject.testId === 'com.demo.err:id/b',
        ),
      ).toBe(true);

      // Mismatched PNG (100x100 vs 720x1600): atoms outside screenshot bounds skip optical while L0 geometry findings remain intact
      const smallPng = encodePng({ width: 100, height: 100, data: new Uint8ClampedArray(100 * 100 * 4).fill(255) });
      writeFileSync(mismatchPngPath, smallPng);
      const analyzedMismatch = await analyzeCaptureSnapshot({
        ...snapNoShot,
        rawScreenshotPng: smallPng,
      });
      expect(analyzedMismatch.analysis.coverage).toBeDefined();
      expect(analyzedMismatch.analysis.coverage!.optical.evaluated).toBe(0);
      expect(
        analyzedMismatch.analysis.findings.some(
          (f) => f.rule === 'x-rail-left-drift' && f.subject.testId === 'com.demo.err:id/b',
        ),
      ).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
