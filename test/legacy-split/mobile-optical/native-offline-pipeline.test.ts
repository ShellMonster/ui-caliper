import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { loadAndroidDumpSnapshot } from '../../../src/adapters/android/offline.js';
import { captureIosDevice } from '../../../src/adapters/ios/drivers.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { loadIosDumpSnapshot } from '../../../src/adapters/ios/offline.js';
import { scanMobileTarget } from '../../../src/adapters/mobile.js';
import { handleMcpJsonRpc } from '../../../src/interfaces/mcp/handlers.js';
import { analyzeCaptureSnapshot } from '../../../src/runtime/node-pipeline.js';
import { drawRedlineOnPixelImage } from '../../../src/core/offscreen-redline.js';
import { analyzePillOpticalAlignment } from '../../../src/core/optical/analyze.js';
import { measurePillOpticalInImage } from '../../../src/core/optical/measure-pill.js';
import { writeScanReportFiles } from '../../../src/runtime/report-writer.js';
import { createPixelImage, decodePng, encodePng } from '../../../src/core/png-codec.js';
import { analyzeRailGrid } from '../../../src/core/rails/analyze.js';
import { buildOverlayDto } from '../../../src/core/rails/overlay-dto.js';
import { drawSyntheticPill, fillRect, makePillAtom } from './_helpers.js';

describe('native Android UIAutomator adapter', () => {
  it('parses XML in physical px to logical dp, ignores systemui/invisible nodes, caps RecyclerView rows, and catches misalignments', () => {
    const xml = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" package="com.android.systemui" class="android.widget.FrameLayout" bounds="[0,0][1080,90]" visible-to-user="true">
    <node index="0" package="com.android.systemui" class="android.widget.Button" text="Status" bounds="[30,15][180,75]" visible-to-user="true" />
  </node>
  <node index="1" package="com.example.shop" class="android.widget.FrameLayout" bounds="[0,0][1080,2400]" visible-to-user="true">
    <node index="0" package="com.example.shop" class="androidx.cardview.widget.CardView" resource-id="com.example.shop:id/filter_card" bounds="[48,180][1032,600]" visible-to-user="true">
      <node index="0" package="com.example.shop" class="android.widget.EditText" resource-id="com.example.shop:id/search_input" text="搜索" bounds="[96,240][696,360]" visible-to-user="true" />
      <node index="1" package="com.example.shop" class="android.widget.Button" resource-id="com.example.shop:id/search_btn" text="查询" bounds="[720,255][984,375]" clickable="true" visible-to-user="true" />
      <node index="2" package="com.example.shop" class="com.google.android.material.chip.Chip" resource-id="com.example.shop:id/chip_hot" text="热销" bounds="[96,420][336,504]" clickable="true" visible-to-user="true" />
      <node index="3" package="com.example.shop" class="android.widget.Button" text="隐藏按钮" bounds="[96,520][336,580]" visible-to-user="false" />
    </node>
    <node index="1" package="com.example.shop" class="androidx.recyclerview.widget.RecyclerView" bounds="[48,660][1032,2100]" visible-to-user="true">
      ${Array.from({ length: 30 }, (_, i) => `<node index="${i}" package="com.example.shop" class="android.widget.LinearLayout" bounds="[48,${660 + i * 120}][1032,${768 + i * 120}]" visible-to-user="true"><node index="0" package="com.example.shop" class="android.widget.Button" text="Item ${i}" bounds="[96,${678 + i * 120}][396,${750 + i * 120}]" clickable="true" visible-to-user="true" /></node>`).join('\n')}
    </node>
  </node>
</hierarchy>`;

    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3, screenWidthPx: 1080, screenHeightPx: 2400 });
    expect(parsed.viewport).toEqual({ width: 360, height: 800 });
    expect(parsed.atoms.some((a) => a.label.includes('Status'))).toBe(false);
    expect(parsed.atoms.some((a) => a.label.includes('隐藏按钮'))).toBe(false);
    expect(parsed.stats.virtualItemsSampled).toBeLessThanOrEqual(20);

    const searchBtn = parsed.atoms.find((a) => a.selector.includes('search_btn'))!;
    expect(searchBtn.rect.top).toBe(85);
    expect(searchBtn.rect.height).toBe(40);

    const chip = parsed.atoms.find((a) => a.selector.includes('chip_hot'))!;
    expect(chip.subKind).toBe('pill');
    expect(chip.isPillCandidate).toBe(true);

    const analysis = analyzeRailGrid(parsed.atoms, parsed.viewport);
    expect(analysis.findings.some((f) => f.rule === 'y-rail-row-misalign')).toBe(true);
  });
});

describe('native iOS accessibility tree adapter (WDA JSON / WDA XML / idb JSON)', () => {
  it('parses WDA JSON, filters StatusBar/Keyboard, isolates NavigationBar/TabBar, and detects layout drift', () => {
    const wdaJson = {
      value: {
        type: 'XCUIElementTypeApplication',
        name: 'ShopApp',
        rect: { x: 0, y: 0, width: 393, height: 852 },
        isVisible: true,
        children: [
          {
            type: 'XCUIElementTypeStatusBar',
            rect: { x: 0, y: 0, width: 393, height: 54 },
            isVisible: true,
            children: [{ type: 'XCUIElementTypeButton', label: '9:41', rect: { x: 16, y: 12, width: 54, height: 24 }, isVisible: true }],
          },
          {
            type: 'XCUIElementTypeOther',
            rect: { x: 0, y: 54, width: 393, height: 700 },
            isVisible: true,
            children: [
              { type: 'XCUIElementTypeTextField', name: 'cityField', label: '城市', rect: { x: 16, y: 120, width: 240, height: 40 }, isVisible: true, isEnabled: true },
              { type: 'XCUIElementTypeButton', name: 'applyBtn', label: '套用', rect: { x: 268, y: 129, width: 109, height: 34 }, isVisible: true, isEnabled: true },
            ],
          },
          {
            type: 'XCUIElementTypeKeyboard',
            rect: { x: 0, y: 550, width: 393, height: 302 },
            isVisible: true,
            children: [{ type: 'XCUIElementTypeButton', label: 'A', rect: { x: 10, y: 560, width: 36, height: 42 }, isVisible: true }],
          },
        ],
      },
    };

    const parsed = parseIosAccessibilityTree(wdaJson);
    expect(parsed.viewport).toEqual({ width: 393, height: 852 });
    expect(parsed.atoms.some((a) => a.label.includes('9:41'))).toBe(false);
    expect(parsed.atoms.some((a) => a.label === 'Button "A"')).toBe(false);

    const analysis = analyzeRailGrid(parsed.atoms, parsed.viewport);
    const rules = analysis.findings.map((f) => f.rule);
    expect(rules).toContain('y-rail-row-misalign');
    expect(rules).toContain('row-height-inconsistent');
  });

  it('parses idb JSON array and WDA XML formats seamlessly', () => {
    const idbArray = [
      { type: 'Application', frame: { x: 0, y: 0, width: 390, height: 844 }, children: [] },
      { type: 'Button', AXUniqueId: 'pill_all', AXLabel: '全部', frame: { x: 16, y: 100, width: 72, height: 30 } },
      { type: 'Button', AXUniqueId: 'pill_vip', AXLabel: '会员', frame: { x: 96, y: 104, width: 72, height: 30 } },
    ];
    const fromIdb = parseIosAccessibilityTree(idbArray);
    expect(fromIdb.atoms).toHaveLength(2);
    expect(fromIdb.atoms[0].subKind).toBe('pill');
    expect(analyzeRailGrid(fromIdb.atoms, fromIdb.viewport).findings.some((f) => f.rule === 'y-rail-row-misalign')).toBe(true);

    const wdaXml = `<XCUIElementTypeApplication x="0" y="0" width="390" height="844" visible="true">
      <XCUIElementTypeTextField name="q" label="Search" x="16" y="80" width="220" height="36" visible="true" enabled="true" />
      <XCUIElementTypeButton name="go" label="Go" x="248" y="84" width="80" height="36" visible="true" enabled="true" />
    </XCUIElementTypeApplication>`;
    const fromXml = parseIosAccessibilityTree(wdaXml);
    expect(fromXml.atoms).toHaveLength(2);
    expect(analyzeRailGrid(fromXml.atoms, fromXml.viewport).findings.some((f) => f.rule === 'y-rail-row-misalign')).toBe(true);
  });
});

describe('end-to-end offline mobile pipeline + offscreen redline PNG + MCP', () => {
  it('runs Android offline dump through shared pipeline, renders redline/crop PNGs, HTML report, and MCP tool', async () => {
    const dir = await mkdtemp(resolve(tmpdir(), 'lrp-mobile-'));
    try {
      const density = 2;
      const img = createPixelImage(360 * density, 640 * density, [248, 250, 252, 255]);
      fillRect(img, 16 * density, 40 * density, 328 * density, 220 * density, [255, 255, 255, 255]);
      drawSyntheticPill(img, density, { left: 28, top: 64, width: 100, height: 28 }, { topGap: 10, bottomGap: 4 });
      drawSyntheticPill(img, density, { left: 140, top: 69, width: 100, height: 28 }, { topGap: 7, bottomGap: 7 });

      const shotPath = resolve(dir, 'android_screen.png');
      const xmlPath = resolve(dir, 'window_dump.xml');
      const outDir = resolve(dir, 'report-out');
      await writeFile(shotPath, encodePng(img));
      await writeFile(
        xmlPath,
        `<hierarchy><node package="com.demo" class="android.widget.FrameLayout" bounds="[0,0][720,1280]" visible-to-user="true">
          <node package="com.demo" class="androidx.cardview.widget.CardView" bounds="[32,80][688,520]" visible-to-user="true">
            <node package="com.demo" class="com.google.android.material.chip.Chip" resource-id="com.demo:id/chip_a" text="促销" bounds="[56,128][256,184]" clickable="true" visible-to-user="true" />
            <node package="com.demo" class="com.google.android.material.chip.Chip" resource-id="com.demo:id/chip_b" text="新品" bounds="[280,138][480,194]" clickable="true" visible-to-user="true" />
          </node>
        </node></hierarchy>`,
        'utf8',
      );

      const normalizedSnapshot = await loadAndroidDumpSnapshot({
        treePath: xmlPath,
        screenshotPath: shotPath,
        density,
      });
      const runtimeResult = await analyzeCaptureSnapshot(normalizedSnapshot, {
        outDir: resolve(dir, 'runtime-out'),
      });
      expect(Boolean(runtimeResult.screenshotPath && existsSync(runtimeResult.screenshotPath))).toBe(true);
      expect(runtimeResult.crops).toBeDefined();
      expect(runtimeResult.crops!.length).toBeGreaterThanOrEqual(1);

      const { results, reportJsonPath, reportHtmlPath } = await scanMobileTarget({
        platform: 'android',
        treePath: xmlPath,
        screenshotPath: shotPath,
        density,
        outDir,
      });

      expect(results).toHaveLength(1);
      const res = results[0];
      expect(res.platform).toBe('android');
      expect(res.unit).toBe('dp');

      const rules = res.analysis.findings.map((f) => f.rule);
      expect(rules).toContain('y-rail-row-misalign');
      expect(rules).toContain('pill-text-vertical-asymmetry');

      expect(Boolean(res.screenshotPath && existsSync(res.screenshotPath))).toBe(true);
      expect(res.crops).toBeDefined();
      expect(res.crops!.length).toBeGreaterThanOrEqual(1);
      const cropBuf = readFileSync(res.crops![0].screenshotPath);
      const cropDecoded = decodePng(cropBuf);
      expect(cropDecoded.width).toBeGreaterThan(100);
      let hasRedPixel = false;
      for (let i = 0; i < cropDecoded.data.length; i += 4) {
        if (cropDecoded.data[i] === 220 && cropDecoded.data[i + 1] === 38 && cropDecoded.data[i + 2] === 38) {
          hasRedPixel = true;
          break;
        }
      }
      expect(hasRedPixel).toBe(true);

      expect(Boolean(reportJsonPath && existsSync(reportJsonPath))).toBe(true);
      expect(Boolean(reportHtmlPath && existsSync(reportHtmlPath))).toBe(true);
      const html = readFileSync(reportHtmlPath!, 'utf8');
      expect(html).toContain('>Android<');
      expect(html).toContain('optical: 上留白');

      const list = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 10, method: 'tools/list' });
      const toolNames = (list?.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
      expect(toolNames).toContain('layout_probe_mobile_scan');

      const call = await handleMcpJsonRpc({
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {
          name: 'layout_probe_mobile_scan',
          arguments: {
            platform: 'android',
            treePath: xmlPath,
            screenshotPath: shotPath,
            density,
          },
        },
      });
      const text = (call?.result as { content: Array<{ text: string }> }).content[0].text;
      const parsedPayload = JSON.parse(text) as { views: Array<{ platform: string; findings: Array<{ rule: string }> }> };
      expect(parsedPayload.views[0].platform).toBe('android');
      expect(parsedPayload.views[0].findings.map((f) => f.rule)).toContain('pill-text-vertical-asymmetry');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('native adapter security, validation & driver edge-case hardening', () => {
  it('rejects NaN, Infinity, and out-of-range viewport/scale/parse options across public entrypoints', async () => {
    expect(() => analyzeRailGrid([], { width: Number.NaN, height: 800 })).toThrow(RangeError);
    expect(() => analyzeRailGrid([], { width: 1280, height: -5 })).toThrow(RangeError);
    expect(() => parseAndroidUiAutomatorXml('<hierarchy/>', { density: Number.NaN })).toThrow(RangeError);
    expect(() => parseAndroidUiAutomatorXml('<hierarchy/>', { screenWidthPx: Number.NaN })).toThrow(RangeError);
    expect(() => parseIosAccessibilityTree([], { screenWidthPt: Number.NaN })).toThrow(RangeError);
    expect(() => parseIosAccessibilityTree([], { maxRowsPerList: Number.POSITIVE_INFINITY })).toThrow(RangeError);
    await expect(
      loadIosDumpSnapshot({ treePath: '/nonexistent.json', scaleFactor: Number.NaN }),
    ).rejects.toThrow(RangeError);

    const img = createPixelImage(40, 40, [255, 255, 255, 255]);
    const a = makePillAtom('p', 0, 0, 20, 20, 'OK');
    expect(() =>
      measurePillOpticalInImage(a, img, Number.NaN, 'px', { bgDiffThreshold: 16, inkDiffThreshold: 28 }),
    ).toThrow(RangeError);
  });

  it('handles deep Android Compose containers, single-quoted XML attrs, malformed closing tags, and deep nesting', () => {
    const composeXml = `<?xml version='1.0' encoding='UTF-8'?>
<hierarchy>
  <node package='com.compose.app' class='android.view.ViewGroup' bounds='[0,0][1080,2400]' visible-to-user='true'>
    <node package='com.compose.app' class='android.view.ViewGroup' clickable='true' bounds='[60,240][360,336]' visible-to-user='true'>
      <node package='com.compose.app' class='android.view.ViewGroup' bounds='[72,252][348,324]' visible-to-user='true'>
        <node package='com.compose.app' class='android.widget.TextView' text='深层胶囊' bounds='[90,264][330,312]' visible-to-user='true' />
      </node>
    </node>
  </node>
</hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(composeXml, { density: 3 });
    expect(parsed.atoms.some((a) => a.text === '深层胶囊' && a.isPillCandidate === true)).toBe(true);

    expect(() =>
      parseAndroidUiAutomatorXml(`<hierarchy><node bounds="[0,0][100,100]"></bad></hierarchy>`),
    ).toThrow(/Malformed Android XML/i);

    const deepXml = `<hierarchy>${'<node bounds="[0,0][300,300]" visible-to-user="true">'.repeat(180)}${'</node>'.repeat(180)}</hierarchy>`;
    expect(() => parseAndroidUiAutomatorXml(deepXml, { density: 1 })).not.toThrow();
  });

  it('uses idb screenshot on physical iOS devices without calling simctl, and preserves atoms if screenshot fails', async () => {
    const sampleIdbTree = JSON.stringify([
      { type: 'Application', frame: { x: 0, y: 0, width: 390, height: 844 }, children: [] },
      { type: 'Button', AXUniqueId: 'b1', AXLabel: '购买', frame: { x: 20, y: 120, width: 100, height: 36 } },
      { type: 'Button', AXUniqueId: 'b2', AXLabel: '加入', frame: { x: 132, y: 126, width: 100, height: 36 } },
    ]);

    let idbShotCalled = false;
    let simctlShotCalled = false;

    const imgBuf = encodePng(createPixelImage(780, 1688, [255, 255, 255, 255]));
    const snapOk = await captureIosDevice({
      udid: '00008120-PHYSICAL',
      driver: 'idb',
      _hooks: {
        fetchIdbTree: async () => sampleIdbTree,
        captureIdbScreenshot: async () => {
          idbShotCalled = true;
          return imgBuf;
        },
        captureSimctlScreenshot: async () => {
          simctlShotCalled = true;
          return imgBuf;
        },
        isSimulatorUdid: async () => false,
      },
    });
    expect(idbShotCalled).toBe(true);
    expect(simctlShotCalled).toBe(false);
    expect(snapOk.scaleFactor).toBe(2);
    expect(snapOk.atoms).toHaveLength(2);

    const snapPartial = await captureIosDevice({
      udid: '00008120-PHYSICAL',
      driver: 'idb',
      _hooks: {
        fetchIdbTree: async () => sampleIdbTree,
        captureIdbScreenshot: async () => {
          throw new Error('idb companion screenshot denied');
        },
        captureSimctlScreenshot: async () => {
          simctlShotCalled = true;
          return imgBuf;
        },
        isSimulatorUdid: async () => false,
      },
    });
    expect(simctlShotCalled).toBe(false);
    expect(snapPartial.rawScreenshotPng).toBeUndefined();
    expect(snapPartial.atoms).toHaveLength(2);
    expect(snapPartial.deviceInfo).toBeDefined();
    expect(snapPartial.deviceInfo!.screenshotError).toContain('idb companion screenshot denied');
  });

  it('detects dark-mode pills, ignores viewport-clipped pills, handles Unicode badges safely, and reports report-write failures', async () => {
    const scale = 2;
    const img = createPixelImage(320 * scale, 240 * scale, [15, 23, 42, 255]);

    drawSyntheticPill(
      img,
      scale,
      { left: 20, top: 20, width: 110, height: 28 },
      { topGap: 10, bottomGap: 4 },
      { pillBg: [30, 58, 138, 255], inkColor: [248, 250, 252, 255] },
    );
    const darkPill = makePillAtom('dark-pill', 20, 20, 110, 28, '深色胶囊');
    const clippedPill = makePillAtom('clipped-pill', 20, 230, 110, 28, '半截胶囊');

    const res = analyzePillOpticalAlignment([darkPill, clippedPill], img, scale, 'pt');
    expect(res.findings.some((f) => f.subject.id === 'dark-pill')).toBe(true);
    expect(res.findings.some((f) => f.subject.id === 'clipped-pill')).toBe(false);

    const fakeAnalysis = analyzeRailGrid([darkPill], { width: 320, height: 240 });
    const dto = buildOverlayDto({ ...fakeAnalysis, findings: res.findings }, res.findings, 'pt');
    const painted = drawRedlineOnPixelImage(img, dto, {
      scaleFactor: scale,
      showGlobalRails: false,
      showHud: false,
      focusClip: { x: 10, y: 10, width: 140, height: 60 },
    });
    expect(painted.width).toBe(img.width);

    const dir = await mkdtemp(resolve(tmpdir(), 'lrp-err-'));
    try {
      const blockingFile = resolve(dir, 'not-a-dir');
      await writeFile(blockingFile, 'x', 'utf8');
      const writeRes = await writeScanReportFiles([], blockingFile);
      expect(writeRes.errors.length).toBeGreaterThan(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
