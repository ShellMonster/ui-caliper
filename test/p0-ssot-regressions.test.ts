import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import {
  FINDING_RULES,
  RULE_CATALOG,
  analyzeAtomsAndOptical,
  analyzeCaptureSnapshot,
  analyzeRailGrid,
  buildHtmlReport,
  buildOverlayDto,
  createPixelImage,
  drawRedlineOnPixelImage,
  encodePng,
  extractMacOSAtoms,
  extractVisualAtomsInBrowser,
  formatFindingDelta,
  formatSpacingMeasuredUnit,
  handleMcpJsonRpc,
  parseAndroidLayersFromXml,
  parseAndroidUiAutomatorXml,
  parseIosAccessibilityTree,
  parseIosLayersFromTree,
  validateAtomBoundsEvidence,
  type BoxRect,
  type MacOSCaptureResponse,
  type PageScanResult,
  type PixelImage,
  type VisualAtom,
} from '../src/index.js';
import { buildCliSummaryJson } from '../src/interfaces/coverage-output.js';
import * as webBrowser from '../src/adapters/web/browser.js';
import * as mobileAdapter from '../src/adapters/mobile.js';

function makeBox(left: number, top: number, width: number, height: number): BoxRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    midX: left + width / 2,
    midY: top + height / 2,
  };
}

function makeAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: `button "${id}"`,
    text: id,
    selector: `#${id}`,
    regionId: 'r1',
    ancestorAtomIds: [],
    rect: makeBox(left, top, width, height),
    ...overrides,
  };
}

function paintRect(
  img: PixelImage,
  x: number,
  y: number,
  w: number,
  h: number,
  rgba: readonly [number, number, number, number],
): void {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(img.width, Math.ceil(x + w));
  const y1 = Math.min(img.height, Math.ceil(y + h));
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      const idx = (py * img.width + px) * 4;
      img.data[idx] = rgba[0];
      img.data[idx + 1] = rgba[1];
      img.data[idx + 2] = rgba[2];
      img.data[idx + 3] = rgba[3];
    }
  }
}

describe('P0 SSOT regressions (P0-1 through P0-5)', () => {
  it('P0-1: buildOverlayDto precomputes consistent badgeText and hudTitle with size units', () => {
    const atoms = [
      makeAtom('b1', 40, 40, 100, 32),
      makeAtom('b2', 160, 40, 100, 28),
    ];
    const analysis = analyzeRailGrid(atoms, { width: 1280, height: 800 });
    const dto = buildOverlayDto(analysis, undefined, 'px', {
      id: 'layer-1',
      kind: 'dropdown',
      label: 'Actions',
      index: 1,
    });

    expect(dto.hudTitle).toContain('Layer:dropdown (Actions)');
    expect(dto.hudTitle).toContain(`Score ${analysis.metrics.gridScore}/100`);
    const heightFinding = dto.findings.find((f) => f.rule === 'row-height-inconsistent');
    expect(heightFinding).toBeDefined();
    expect(heightFinding?.badgeText).toMatch(/H:32px vs 28px \(-4px\)|H:28px vs 32px \(\+4px\)/);

    const img = createPixelImage(400, 200, [255, 255, 255, 255]);
    const painted = drawRedlineOnPixelImage(img, dto, { scaleFactor: 1 });
    expect(painted.width).toBe(400);
  });

  it('P0-2: RULE_CATALOG covers all 42 FINDING_RULES, formats overlap area unit, and removes --lang en Chinese leaks', async () => {
    expect(FINDING_RULES).toHaveLength(42);
    for (const rule of FINDING_RULES) {
      expect(RULE_CATALOG[rule]).toBeDefined();
      expect(RULE_CATALOG[rule].rule).toBe(rule);
    }

    expect(formatSpacingMeasuredUnit('element-overlap', 'px')).toBe('px²');
    expect(formatSpacingMeasuredUnit('element-overlap', 'pt')).toBe('pt²');
    expect(formatFindingDelta({ rule: 'element-overlap', deltaPx: 8 }, 'en', 'px')).toBe('+8px');

    // Pixel wall-clipping in --lang en must have zero CJK characters
    const img = createPixelImage(400, 200, [255, 255, 255, 255]);
    // Pill box at (40, 40, 120, 32) light blue; text ink sits 1px from right wall (rightGap=1 <= 1.2, leftGap=24 >= 5)
    paintRect(img, 40, 40, 120, 32, [219, 234, 254, 255]);
    paintRect(img, 64, 50, 95, 12, [15, 23, 42, 255]);
    const opticalRes = analyzeAtomsAndOptical({
      atoms: [
        makeAtom('clip-pill', 40, 40, 120, 32, {
          subKind: 'pill',
          isPillCandidate: true,
          hasDistinctSurface: true,
          text: 'Overflowing',
        }),
      ],
      viewport: { width: 400, height: 200 },
      decodedScreenshot: img,
      scaleFactor: 1,
      lang: 'en',
    });
    const clipFinding = opticalRes.findings.find((f) => f.rule === 'content-clipped-or-overflow');
    expect(clipFinding).toBeDefined();
    expect(clipFinding?.message).not.toMatch(/[\u4e00-\u9fff]/);

    // Android & iOS multi-layer base label honors lang='en'
    const androidXml = `<hierarchy rotation="0">
      <node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
        <node class="android.widget.Button" text="Open" clickable="true" bounds="[48,200][300,344]"/>
        <node class="android.widget.PopupWindow$PopupDecorView" bounds="[48,360][600,720]">
          <node class="android.widget.TextView" text="Item 1" clickable="true" bounds="[60,380][580,500]"/>
        </node>
      </node>
    </hierarchy>`;
    const androidLayersEn = parseAndroidLayersFromXml(androidXml, { density: 3, lang: 'en' });
    expect(androidLayersEn[0]?.layer.label).toBe('Base Page');

    const iosTree = {
      value: {
        type: 'XCUIElementTypeWindow',
        rect: { x: 0, y: 0, width: 393, height: 852 },
        children: [
          { type: 'XCUIElementTypeButton', label: 'Open', rect: { x: 16, y: 120, width: 100, height: 44 } },
          {
            type: 'XCUIElementTypePopover',
            label: 'Options',
            rect: { x: 16, y: 180, width: 220, height: 140 },
            children: [
              { type: 'XCUIElementTypeButton', label: 'Choice', rect: { x: 24, y: 196, width: 200, height: 44 } },
            ],
          },
        ],
      },
    };
    const iosLayersEn = parseIosLayersFromTree(iosTree, { lang: 'en' });
    expect(iosLayersEn[0]?.layer.label).toBe('Base Page');

    // Crop summary in --lang en uses "; " rather than "；"
    const rawPng = encodePng(img);
    const snapRes = await analyzeCaptureSnapshot(
      {
        platform: 'web',
        unit: 'px',
        scaleFactor: 1,
        target: 'http://example.test/',
        title: 'Test',
        viewport: { id: 'demo', label: 'Demo', width: 400, height: 200 },
        atoms: [
          makeAtom('a', 40, 40, 100, 32),
          makeAtom('b', 156, 44, 100, 28),
        ],
        rawScreenshotPng: rawPng,
      },
      { lang: 'en', checkPillOptical: false, captureScreenshots: 'never' },
    );
    expect(snapRes.analysis.findings.length).toBeGreaterThan(0);
    for (const f of snapRes.analysis.findings) {
      expect(f.message).not.toMatch(/[\u4e00-\u9fff]/);
    }
  });

  it('P0-3: surfaces Web/Mobile reportWriteErrors in CLI summary JSON and MCP tool responses', async () => {
    const emptyAnalysis = analyzeRailGrid([], { width: 1280, height: 800 });
    const fakeView: PageScanResult = {
      url: 'http://example.test/',
      title: 'Example',
      platform: 'web',
      unit: 'px',
      viewport: { id: '13inch', label: '13inch', width: 1280, height: 800 },
      analysis: emptyAnalysis,
      scannedAt: '2026-12-19T00:00:00Z',
    };

    const cliJson = buildCliSummaryJson([fakeView], {
      reportWriteErrors: ['write report.html: EACCES'],
      lang: 'en',
    });
    expect(cliJson.totalErrors).toBe(1);
    expect(cliJson.reportWriteErrors).toEqual(['write report.html: EACCES']);

    const webSpy = vi.spyOn(webBrowser, 'scanUrls').mockResolvedValue({
      results: [fakeView],
      reportWriteErrors: ['write report.json: EACCES'],
    });
    const mobileSpy = vi.spyOn(mobileAdapter, 'scanMobileTarget').mockResolvedValue({
      results: [{ ...fakeView, platform: 'android', unit: 'dp' }],
      reportWriteErrors: ['write report.html: EROFS'],
    });
    try {
      const webResp = await handleMcpJsonRpc({
        jsonrpc: '2.0',
        id: 901,
        method: 'tools/call',
        params: {
          name: 'layout_probe_scan',
          arguments: { urls: ['http://example.test/'], outDir: '/readonly', lang: 'en' },
        },
      });
      const webRes = webResp?.result as { isError: boolean; content: Array<{ text: string }> };
      expect(webRes.isError).toBe(true);
      expect(JSON.parse(webRes.content[0].text)).toMatchObject({
        reportWriteErrors: ['write report.json: EACCES'],
        error: { code: 'report_write_failed' },
      });

      const mobileResp = await handleMcpJsonRpc({
        jsonrpc: '2.0',
        id: 902,
        method: 'tools/call',
        params: {
          name: 'layout_probe_mobile_scan',
          arguments: { platform: 'android', outDir: '/readonly', lang: 'en' },
        },
      });
      const mobileRes = mobileResp?.result as { isError: boolean; content: Array<{ text: string }> };
      expect(mobileRes.isError).toBe(true);
      expect(JSON.parse(mobileRes.content[0].text)).toMatchObject({
        reportWriteErrors: ['write report.html: EROFS'],
        error: { code: 'report_write_failed' },
      });
    } finally {
      webSpy.mockRestore();
      mobileSpy.mockRestore();
    }
  });

  it('P0-4: excludes unscorable and error views from HTML avgScore and shows N/A when none are scorable', () => {
    const normalAnalysis = analyzeAtomsAndOptical({
      atoms: Array.from({ length: 6 }, (_, i) => makeAtom(`ok-${i}`, 40, 40 + i * 48, 120, 32)),
      viewport: { width: 1280, height: 800 },
      stats: { domNodesVisited: 80 },
      checkPillOptical: false,
    });
    const unscorableAnalysis = analyzeAtomsAndOptical({
      atoms: [],
      viewport: { width: 1280, height: 800 },
      stats: { domNodesVisited: 200 },
      checkPillOptical: false,
    });
    expect(unscorableAnalysis.metrics.gridScore).toBe(0);
    expect(unscorableAnalysis.coverage?.extractionConfidence).toBe('unscorable');

    const vp = { id: '13inch', label: '13inch', width: 1280, height: 800 };
    const normalView: PageScanResult = {
      url: 'https://ok.test',
      title: 'OK',
      platform: 'web',
      unit: 'px',
      viewport: vp,
      analysis: { ...normalAnalysis, metrics: { ...normalAnalysis.metrics, gridScore: 84 } },
      scannedAt: '2026-12-19T00:00:00Z',
    };
    const unscorableView: PageScanResult = {
      url: 'https://empty.test',
      title: 'Empty',
      platform: 'web',
      unit: 'px',
      viewport: vp,
      analysis: unscorableAnalysis,
      scannedAt: '2026-12-19T00:00:00Z',
    };
    const errorView: PageScanResult = {
      url: 'https://err.test',
      title: 'Err',
      platform: 'web',
      unit: 'px',
      viewport: vp,
      analysis: unscorableAnalysis,
      error: 'net::ERR_CONNECTION_REFUSED',
      scannedAt: '2026-12-19T00:00:00Z',
    };

    const mixedHtml = buildHtmlReport([normalView, unscorableView, errorView], { lang: 'en' });
    expect(mixedHtml).toContain('Avg Grid Score: 84/100');

    const onlyUnscorableHtml = buildHtmlReport([unscorableView, errorView], { lang: 'en' });
    expect(onlyUnscorableHtml).toContain('Avg Grid Score: N/A');
  });

  it('P0-5 (Native + Validation): retains disabled buttons with isDisabled=true on Android/iOS/macOS, recalls alignment drift, exempts low-contrast & touch-target, and validates textLineRects', () => {
    // 1) validateAtomBoundsEvidence rejects malformed textLineRects
    expect(() =>
      validateAtomBoundsEvidence(
        makeAtom('bad-lines', 10, 10, 100, 30, {
          textLineRects: [{ left: 10, top: 10, right: 50, bottom: 20, width: 999, height: 10, midX: 30, midY: 15 }],
        }),
      ),
    ).toThrow(RangeError);

    // 2) Android disabled button: geometry recall (y-rail-row-misalign) + exempt from low-contrast-text & touch-target-too-small
    const androidXml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][360,800]">
      <node class="android.widget.Button" text="Save" clickable="true" bounds="[20,100][140,148]"/>
      <node class="android.widget.Button" text="Disabled" clickable="true" enabled="false" bounds="[160,104][280,140]"/>
    </node></hierarchy>`;
    const androidParsed = parseAndroidUiAutomatorXml(androidXml, { density: 1 });
    const androidDisabled = androidParsed.atoms.find((a) => a.text === 'Disabled');
    expect(androidDisabled?.isDisabled).toBe(true);
    const androidImg = createPixelImage(360, 800, [255, 255, 255, 255]);
    paintRect(androidImg, 160, 104, 120, 36, [241, 245, 249, 255]);
    paintRect(androidImg, 180, 116, 80, 12, [203, 213, 225, 255]);
    const androidRes = analyzeAtomsAndOptical({
      ...androidParsed,
      platform: 'android',
      decodedScreenshot: androidImg,
      scaleFactor: 1,
    });
    expect(androidRes.findings.some((f) => f.rule === 'y-rail-row-misalign')).toBe(true);
    expect(
      androidRes.findings.some(
        (f) => f.subject.text === 'Disabled' && (f.rule === 'low-contrast-text' || f.rule === 'touch-target-too-small'),
      ),
    ).toBe(false);

    // 3) iOS disabled button: geometry recall + exempt from low-contrast-text & touch-target-too-small
    const iosTree = {
      value: {
        type: 'XCUIElementTypeWindow',
        rect: { x: 0, y: 0, width: 393, height: 852 },
        children: [
          { type: 'XCUIElementTypeButton', label: 'Save', rect: { x: 20, y: 100, width: 120, height: 48 } },
          { type: 'XCUIElementTypeButton', label: 'Disabled', enabled: false, rect: { x: 160, y: 104, width: 120, height: 36 } },
        ],
      },
    };
    const iosParsed = parseIosAccessibilityTree(iosTree);
    expect(iosParsed.atoms.find((a) => a.text === 'Disabled')?.isDisabled).toBe(true);
    const iosImg = createPixelImage(393, 852, [255, 255, 255, 255]);
    paintRect(iosImg, 160, 104, 120, 36, [241, 245, 249, 255]);
    paintRect(iosImg, 180, 116, 80, 12, [203, 213, 225, 255]);
    const iosRes = analyzeAtomsAndOptical({
      ...iosParsed,
      platform: 'ios',
      decodedScreenshot: iosImg,
      scaleFactor: 1,
    });
    expect(iosRes.findings.some((f) => f.rule === 'y-rail-row-misalign')).toBe(true);
    expect(
      iosRes.findings.some(
        (f) => f.subject.text === 'Disabled' && (f.rule === 'low-contrast-text' || f.rule === 'touch-target-too-small'),
      ),
    ).toBe(false);

    // 4) macOS disabled button: mapped with isDisabled=true, geometry recall + low-contrast exemption
    const winBox = makeBox(0, 0, 600, 400);
    const displayBox = makeBox(0, 0, 1440, 900);
    const macCapture: MacOSCaptureResponse = {
      schemaVersion: '1.0.0',
      platform: 'macos',
      unit: 'pt',
      status: 'ok',
      capturedAt: '2026-12-19T00:00:00Z',
      permissions: { accessibility: true, screenRecording: false },
      request: {
        pid: 100,
        bundleId: 'com.example.Demo',
        windowId: 1,
        windowTitle: 'Demo',
        geometryOnly: true,
        screenshotOutPath: null,
        maxDepth: 16,
        maxNodes: 2000,
        timeoutMs: 5000,
        redactInputValues: true,
      },
      display: {
        displayId: 1,
        boundsGlobalPt: displayBox,
        visibleBoundsGlobalPt: displayBox,
        backingScaleFactor: 1,
        isMain: true,
        physicalSizePx: { width: 1440, height: 900 },
      },
      displays: [
        {
          displayId: 1,
          boundsGlobalPt: displayBox,
          visibleBoundsGlobalPt: displayBox,
          backingScaleFactor: 1,
          isMain: true,
          physicalSizePx: { width: 1440, height: 900 },
        },
      ],
      window: {
        windowId: 1,
        pid: 100,
        bundleId: 'com.example.Demo',
        appName: 'Demo',
        title: 'Demo',
        role: 'AXWindow',
        subrole: 'AXStandardWindow',
        isMain: true,
        isFocused: true,
        frameGlobalPt: winBox,
        frameLocalPt: winBox,
        visibleFrameGlobalPt: winBox,
        visibleFrameLocalPt: winBox,
        isClippedByDisplay: false,
        contentRectLocalPt: winBox,
        titlebarHeightPt: 28,
        toolbarHeightPt: 0,
        coordinateSpace: {
          globalOriginPt: { x: 0, y: 0 },
          localOriginPt: { x: 0, y: 0 },
          globalYAxis: 'down',
          scaleFactor: 1,
        },
      },
      screenshot: {
        status: 'skipped_geometry_only',
        format: null,
        filePath: null,
        scaleFactor: null,
        logicalSizePt: null,
        physicalSizePx: null,
        contentRectLocalPt: null,
        failureReason: null,
      },
      stats: {
        nodesVisited: 3,
        nodesEmitted: 3,
        prunedHiddenCount: 0,
        prunedOffscreenCount: 0,
        prunedDepthCount: 0,
        prunedNodeCapCount: 0,
        redactedValueCount: 0,
        maxDepthReached: 1,
        truncated: false,
        truncationReason: null,
        elapsedMs: 1,
      },
      warnings: [],
      error: null,
      root: {
        id: 'root',
        parentId: null,
        depth: 0,
        role: 'AXWindow',
        subrole: 'AXStandardWindow',
        roleCategory: 'window',
        title: 'Demo',
        label: null,
        identifier: null,
        value: null,
        valueRedacted: false,
        enabled: true,
        focused: false,
        selected: null,
        frameGlobalPt: winBox,
        frameLocalPt: winBox,
        clippedLocalPt: winBox,
        isClippedByWindow: false,
        inTitlebar: false,
        inToolbar: false,
        inNavigation: false,
        children: [
          {
            id: 'btn-1',
            parentId: 'root',
            depth: 1,
            role: 'AXButton',
            subrole: null,
            roleCategory: 'button',
            title: 'Save',
            label: 'Save',
            identifier: null,
            value: null,
            valueRedacted: false,
            enabled: true,
            focused: false,
            selected: null,
            frameGlobalPt: makeBox(20, 60, 100, 32),
            frameLocalPt: makeBox(20, 60, 100, 32),
            clippedLocalPt: makeBox(20, 60, 100, 32),
            isClippedByWindow: false,
            inTitlebar: false,
            inToolbar: false,
            inNavigation: false,
            children: [],
          },
          {
            id: 'btn-2',
            parentId: 'root',
            depth: 1,
            role: 'AXButton',
            subrole: null,
            roleCategory: 'button',
            title: 'Disabled',
            label: 'Disabled',
            identifier: null,
            value: null,
            valueRedacted: false,
            enabled: false,
            focused: false,
            selected: null,
            frameGlobalPt: makeBox(140, 65, 100, 32),
            frameLocalPt: makeBox(140, 65, 100, 32),
            clippedLocalPt: makeBox(140, 65, 100, 32),
            isClippedByWindow: false,
            inTitlebar: false,
            inToolbar: false,
            inNavigation: false,
            children: [],
          },
        ],
      },
    };
    const macExtracted = extractMacOSAtoms(macCapture);
    expect(macExtracted.atoms.find((a) => a.text === 'Disabled')?.isDisabled).toBe(true);
    const macImg = createPixelImage(600, 400, [255, 255, 255, 255]);
    paintRect(macImg, 140, 65, 100, 32, [241, 245, 249, 255]);
    paintRect(macImg, 160, 75, 60, 12, [203, 213, 225, 255]);
    const macRes = analyzeAtomsAndOptical({
      atoms: macExtracted.atoms,
      viewport: { width: 600, height: 400 },
      platform: 'macos',
      unit: 'pt',
      decodedScreenshot: macImg,
      scaleFactor: 1,
    });
    expect(macRes.findings.some((f) => f.rule === 'y-rail-row-misalign')).toBe(true);
    expect(
      macRes.findings.some((f) => f.subject.text === 'Disabled' && f.rule === 'low-contrast-text'),
    ).toBe(false);
  });
});

describe('P0-5 Chromium regressions (Probe C bottom clip + Web disabled geometry recall)', () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  });

  afterAll(async () => {
    await browser.close();
  });

  it('catches genuine bottom text clip even when a decorative ::after pseudo-element inflates scrollWidth', async () => {
    await page.setContent(`<!doctype html><style>
      * { box-sizing: border-box; margin: 0; }
      body { padding: 32px; font: 16px/24px Arial, sans-serif; background: #fff; color: #111; }
      #clip-box {
        position: relative;
        width: 240px;
        height: 36px;
        overflow: hidden;
        border: 1px solid #cbd5e1;
        padding: 4px 8px;
      }
      #clip-box::after {
        content: "";
        position: absolute;
        top: 0;
        right: -20px;
        width: 24px;
        height: 100%;
        pointer-events: none;
        background: rgba(0, 0, 0, 0.08);
      }
    </style>
    <div id="clip-box">Line one is fully visible and line two gets sliced off vertically at the bottom edge.</div>`);

    const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
    const res = analyzeAtomsAndOptical({ ...extracted, checkPillOptical: false });
    const bottomClip = res.findings.find(
      (f) => f.rule === 'content-clipped-or-overflow' && f.spacingMetrics?.direction === 'bottom',
    );
    expect(bottomClip).toBeDefined();
  });

  it('retains visible native disabled Web buttons for alignment recall while exempting low-contrast-text', async () => {
    await page.setContent(`<!doctype html><style>
      * { box-sizing: border-box; margin: 0; }
      body { padding: 32px; background: #fff; font: 14px Arial, sans-serif; }
      .row { display: flex; gap: 16px; align-items: flex-start; }
      button { height: 36px; padding: 0 16px; border-radius: 6px; border: 1px solid #cbd5e1; background: #f8fafc; }
      #ok-btn { color: #0f172a; }
      #dis-btn { margin-top: 5px; color: #cbd5e1; }
    </style>
    <div class="row">
      <button id="ok-btn">Submit</button>
      <button id="dis-btn" disabled>Disabled</button>
    </div>`);

    const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
    const disAtom = extracted.atoms.find((a) => a.selector === '#dis-btn');
    expect(disAtom?.isDisabled).toBe(true);

    const decodedScreenshot = (await import('../src/core/png-codec.js')).decodePng(
      await page.screenshot(),
    );
    const res = analyzeAtomsAndOptical({ ...extracted, decodedScreenshot, scaleFactor: 1 });
    expect(res.findings.some((f) => f.rule === 'y-rail-row-misalign')).toBe(true);
    expect(
      res.findings.some((f) => f.subject.selector === '#dis-btn' && f.rule === 'low-contrast-text'),
    ).toBe(false);
  });
});
