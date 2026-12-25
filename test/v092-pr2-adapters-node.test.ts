import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAndroidLayersWithRelations } from '../src/adapters/android/layers.js';
import { parseIosLayersWithRelations } from '../src/adapters/ios/layers.js';
import { adaptMacOSCaptureResponse } from '../src/adapters/macos/index.js';
import { planCoverage } from '../src/adapters/web/coverage/plan.js';
import { collectMediaQueryBreakpointsInBrowser } from '../src/adapters/web/extractor/page/dynamic/media-queries.js';
import { decodeDomExtractResult } from '../src/adapters/web/extractor/wire/decode.js';
import { decodeStandards } from '../src/adapters/web/extractor/wire/standards/decode.js';
import {
  extractSanitizedImageStem,
  fnv1a32Hex,
  formatTruncatedLabelText,
  sanitizeFrameUrlForHash,
} from '../src/adapters/web/page-shared/hash.js';
import { runReadOnlyCdpPlan } from '../src/adapters/web/scan/cdp-runner.js';
import { parseIosAccessibilityTree } from '../src/index.js';
import { analyzeCaptureSnapshot } from '../src/runtime/node-pipeline.js';

function makeMinimalDomExtract(extra: Record<string, unknown> = {}) {
  return {
    frameId: 'doc:0',
    viewport: { width: 1280, height: 800 },
    atoms: [],
    stats: {
      domNodesVisited: 10,
      prunedSubtrees: 0,
      tableRowsSampled: 0,
      virtualItemsSampled: 0,
      extractTimeMs: 1,
      samplingTruncated: false,
      stopReason: 'complete',
      budgetReached: false,
      candidatesSampled: 0,
      supplementalNodesVisited: 0,
      supplementalBudgetReached: false,
      signalNodesIndexed: 10,
      textNodesScanned: 0,
      clipScanned: 0,
      probedOpticalAtomIds: [],
    },
    ...extra,
  };
}

function makeMinimalStyleFacts(overrides: Record<string, unknown> = {}) {
  return {
    gradientCount: 0,
    gradientSurfaceAtomIds: [],
    gradientTextCount: 0,
    gradientTextAtomIds: [],
    stackedGradientButtonCount: 0,
    stackedGradientButtonAtomIds: [],
    blurOrbCount: 0,
    blurOrbAtomIds: [],
    restingGlowCount: 0,
    restingGlowAtomIds: [],
    restingGlowColors: [],
    nestedCardChains: [],
    iconCardGroups: [],
    eyebrowPillCount: 0,
    eyebrowPillAtomIds: [],
    infinitePingDotCount: 0,
    infinitePingDotAtomIds: [],
    heroSlots: {
      detected: false,
      centeredEyebrow: false,
      centeredHeadline: false,
      centeredSubtitle: false,
      centeredCtaGroup: false,
      centeredPreviewMedia: false,
      atomIds: [],
    },
    structuralEmojiCount: 0,
    structuralEmojiAtomIds: [],
    centeredLongProseCount: 0,
    centeredLongProseAtomIds: [],
    radiusSamples: [],
    concentricPairs: [],
    colorSamples: [],
    truncated: false,
    nodesVisited: 5,
    ...overrides,
  };
}

function makeMinimalWorkspaceFacts(overrides: Record<string, unknown> = {}) {
  return {
    hasDockedPrimarySidebar: false,
    measuredTableRowCount: 0,
    formControlRatio: 0,
    heroEvidenceScore: 0,
    totalInteractiveCount: 0,
    peerFilterGroups: [],
    kpiGrids: [],
    desktopPrimaryNavEllipsis: [],
    actionBars: [],
    formLabelGroups: [],
    truncated: false,
    nodesVisited: 5,
    ...overrides,
  };
}

describe('v0.9.2 PR 2 — Native adapters, Wire, Planner, CDP & Media Queries (Node)', () => {
  it('[P1-7] iOS multi-root [StatusBar(390x47), Application(390x844)] selects Application viewport order-independently', async () => {
    const statusBar = {
      type: 'XCUIElementTypeStatusBar',
      frame: { x: 0, y: 0, width: 390, height: 47 },
      children: [],
    };
    const app = {
      type: 'XCUIElementTypeApplication',
      frame: { x: 0, y: 0, width: 390, height: 844 },
      children: [
        {
          type: 'XCUIElementTypeButton',
          label: 'Continue',
          frame: { x: 24, y: 120, width: 342, height: 48 },
        },
      ],
    };

    for (const roots of [
      [statusBar, app],
      [app, statusBar],
    ]) {
      const parsed = parseIosAccessibilityTree(roots);
      expect(parsed.viewport).toEqual({ width: 390, height: 844 });
      expect(parsed.atoms.length).toBeGreaterThanOrEqual(1);
      expect(parsed.atoms.some((a) => a.label.includes('Continue'))).toBe(true);

      const snapshotRes = await analyzeCaptureSnapshot({
        platform: 'ios',
        unit: 'pt',
        scaleFactor: 3,
        target: 'ios-multiroot',
        title: 'iOS Multi-root',
        viewport: { id: 'ios', label: 'iOS', ...parsed.viewport },
        atoms: parsed.atoms,
        stats: parsed.stats,
      });
      expect(snapshotRes.analysis.metrics.totalAtoms).toBeGreaterThanOrEqual(1);

      const layered = parseIosLayersWithRelations(roots);
      expect(layered.layers[0].viewport).toEqual({ width: 390, height: 844 });
      expect(layered.layers[0].atoms.some((a) => a.label.includes('Continue'))).toBe(true);
    }
  });

  it('[P2-15] Android parentPanel containing alertTitle stays a single dialog layer', () => {
    const xml = `<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
      <node class="android.widget.Button" text="Open" clickable="true" bounds="[48,200][300,320]"/>
      <node class="android.widget.LinearLayout" resource-id="android:id/parentPanel" bounds="[90,700][990,1500]">
        <node class="android.widget.TextView" resource-id="android:id/alertTitle" text="Delete item?" bounds="[150,760][930,860]"/>
        <node class="android.widget.Button" text="Cancel" clickable="true" bounds="[150,1320][450,1440]"/>
        <node class="android.widget.Button" text="Confirm" clickable="true" bounds="[510,1320][930,1440]"/>
      </node>
    </node></hierarchy>`;
    const layered = parseAndroidLayersWithRelations(xml, { density: 3 });
    const overlays = layered.layers.filter((l) => l.layer.kind !== 'base');
    expect(overlays).toHaveLength(1);
    expect(overlays[0].layer.kind).toBe('dialog');
    expect(overlays[0].atoms.length).toBeGreaterThanOrEqual(2);
  });

  it('[P2-16] iOS Popover containing a same-bounds nested Alert splits into two independent overlay layers', () => {
    const tree = {
      type: 'XCUIElementTypeApplication',
      frame: { x: 0, y: 0, width: 390, height: 844 },
      children: [
        {
          type: 'XCUIElementTypeButton',
          label: 'BaseBtn',
          frame: { x: 24, y: 100, width: 120, height: 44 },
        },
        {
          type: 'XCUIElementTypePopover',
          frame: { x: 40, y: 200, width: 300, height: 220 },
          children: [
            {
              type: 'XCUIElementTypeButton',
              label: 'PopoverAction',
              frame: { x: 60, y: 220, width: 260, height: 44 },
            },
            {
              type: 'XCUIElementTypeAlert',
              frame: { x: 40, y: 200, width: 300, height: 220 },
              children: [
                {
                  type: 'XCUIElementTypeButton',
                  label: 'AlertConfirm',
                  frame: { x: 60, y: 340, width: 260, height: 44 },
                },
              ],
            },
          ],
        },
      ],
    };

    const layered = parseIosLayersWithRelations(tree);
    const overlays = layered.layers.filter((l) => l.layer.kind !== 'base');
    expect(overlays).toHaveLength(2);
    const pop = overlays.find((o) => o.layer.kind === 'popover');
    const alert = overlays.find((o) => o.layer.kind === 'dialog');
    expect(pop).toBeDefined();
    expect(alert).toBeDefined();
    expect(pop!.atoms.some((a) => a.label.includes('PopoverAction'))).toBe(true);
    expect(pop!.atoms.some((a) => a.label.includes('AlertConfirm'))).toBe(false);
    expect(alert!.atoms.some((a) => a.label.includes('AlertConfirm'))).toBe(true);
  });

  it('[P2-17] iOS ScrollView repeated Cell children obey maxRowsPerList and set virtualItemsSampled/samplingTruncated', () => {
    const cells = Array.from({ length: 12 }, (_, idx) => ({
      type: 'XCUIElementTypeCell',
      frame: { x: 16, y: 100 + idx * 56, width: 358, height: 48 },
      children: [
        {
          type: 'XCUIElementTypeButton',
          label: `Row ${idx + 1}`,
          frame: { x: 24, y: 104 + idx * 56, width: 340, height: 40 },
        },
      ],
    }));
    const tree = {
      type: 'XCUIElementTypeApplication',
      frame: { x: 0, y: 0, width: 390, height: 844 },
      children: [
        {
          type: 'XCUIElementTypeScrollView',
          frame: { x: 0, y: 80, width: 390, height: 700 },
          children: cells,
        },
      ],
    };

    const parsed = parseIosAccessibilityTree(tree, { maxRowsPerList: 4 });
    expect(parsed.stats.virtualItemsSampled).toBe(4);
    expect(parsed.stats.samplingTruncated).toBe(true);
    const rowBtns = parsed.atoms.filter((a) => a.subKind === 'button');
    expect(rowBtns).toHaveLength(4);
  });

  it('[P2-18] iOS JSON tree exceeding depth 128 propagates prunedSubtrees and samplingTruncated=true', () => {
    let deepNode: Record<string, unknown> = {
      type: 'XCUIElementTypeButton',
      label: 'DeepLeaf',
      frame: { x: 20, y: 120, width: 120, height: 44 },
    };
    for (let d = 0; d < 135; d++) {
      deepNode = {
        type: 'XCUIElementTypeOther',
        frame: { x: 0, y: 0, width: 390, height: 844 },
        children: [deepNode],
      };
    }
    const root = {
      type: 'XCUIElementTypeApplication',
      frame: { x: 0, y: 0, width: 390, height: 844 },
      children: [
        {
          type: 'XCUIElementTypeButton',
          label: 'ShallowBtn',
          frame: { x: 20, y: 80, width: 120, height: 44 },
        },
        deepNode,
      ],
    };

    const parsed = parseIosAccessibilityTree(JSON.stringify(root));
    expect(parsed.stats.prunedSubtrees).toBeGreaterThan(0);
    expect(parsed.stats.samplingTruncated).toBe(true);

    const layered = parseIosLayersWithRelations(JSON.stringify(root));
    expect(layered.layers[0].stats.prunedSubtrees).toBeGreaterThan(0);
    expect(layered.layers[0].stats.samplingTruncated).toBe(true);
  });

  it('[P2-19] macOS AX element overflowing window left by 20pt with contradictory isClippedByWindow=false still flags clip', async () => {
    const raw = await readFile(
      resolve(process.cwd(), 'test/fixtures/macos-capture/retina-window-full.json'),
      'utf8',
    );
    const fixture = JSON.parse(raw) as {
      root: { children: Array<Record<string, unknown>> };
    };
    fixture.root.children.push({
      id: 'ax-left-clip-contradict',
      parentId: 'ax-1',
      depth: 1,
      role: 'AXButton',
      roleCategory: 'button',
      title: 'OverflowLeft',
      enabled: true,
      focused: false,
      inNavigation: false,
      inTitlebar: false,
      inToolbar: false,
      valueRedacted: false,
      frameGlobalPt: { left: 100, top: 200, right: 200, bottom: 232, width: 100, height: 32, midX: 150, midY: 216 },
      frameLocalPt: { left: -20, top: 120, right: 80, bottom: 152, width: 100, height: 32, midX: 30, midY: 136 },
      clippedLocalPt: { left: 0, top: 120, right: 80, bottom: 152, width: 80, height: 32, midX: 40, midY: 136 },
      isClippedByWindow: false,
      children: [],
    });

    const adapted = adaptMacOSCaptureResponse(JSON.stringify(fixture));
    expect(adapted.ok).toBe(true);
    if (!adapted.ok) return;

    const { analysis } = await analyzeCaptureSnapshot(adapted.snapshot);
    const clipFinding = analysis.findings.find(
      (f) =>
        f.rule === 'content-clipped-or-overflow' &&
        (f.subject.label.includes('OverflowLeft') || f.message.includes('OverflowLeft')),
    );
    expect(clipFinding).toBeDefined();
    expect(clipFinding?.deltaPx).toBe(20);
  });

  it('[P1-6] Wire decoder accepts 513px h1FontSizePx and isolates optional channel failures independently', () => {
    const okStd = decodeStandards({
      version: 1,
      styles: makeMinimalStyleFacts({ h1FontSizePx: 513, bodyFontSizePx: 16 }),
    });
    expect(okStd.styles?.h1FontSizePx).toBe(513);

    // Malformed styles + valid workspace + coverage channel: with allowOptionalStandardsFallback,
    // styles degrades independently while workspace and coverage survive!
    const rawWithBrokenStyles = makeMinimalDomExtract({
      scopes: [
        {
          id: 'doc:0',
          kind: 'document',
          compareGroup: 'doc:0',
          transform: [1, 0, 0, 1, 0, 0],
          clip: { left: 0, top: 0, right: 1280, bottom: 800, width: 1280, height: 800, midX: 640, midY: 400 },
        },
      ],
      witnesses: [],
      budgets: {
        coverCandidates: 0,
        coverRays: 0,
        tokenRangeProbes: 0,
        truncated: false,
        truncatedChannels: [],
      },
      workspace: makeMinimalWorkspaceFacts({ totalInteractiveCount: 7 }),
      styles: makeMinimalStyleFacts({ h1FontSizePx: 99999 }),
      dynamicStyles: { badField: true },
    });

    // Strict mode (default) still rejects malformed optional channels
    expect(() => decodeDomExtractResult(rawWithBrokenStyles)).toThrow();

    // Per-channel optional fallback drops ONLY broken styles & dynamicStyles, keeping core + coverage + workspace
    const recovered = decodeDomExtractResult(rawWithBrokenStyles, {
      allowOptionalStandardsFallback: true,
      allowOptionalDynamicFallback: true,
    });
    expect(recovered.workspace?.totalInteractiveCount).toBe(7);
    expect(recovered.styles).toBeUndefined();
    expect(recovered.dynamicStyles).toBeUndefined();
    expect(recovered.scopes).toHaveLength(1);
  });

  it('[P2-2] CDP 503 lease failure disposes target deadline timer cleanly with zero dangling Timeout', async () => {
    const server = createServer((_req, res) => {
      res.statusCode = 503;
      res.end('Service Unavailable');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const plan = planCoverage({
        urls: ['http://127.0.0.1:9999/'],
        cdpUrl: `http://127.0.0.1:${port}`,
        coverageMode: 'enhanced',
      });
      const getActiveTimerCount = () => {
        const proc = process as unknown as { _getActiveHandles?: () => unknown[] };
        return (proc._getActiveHandles?.() ?? []).filter(
          (h) => h && typeof h === 'object' && (h as { constructor?: { name?: string } }).constructor?.name === 'Timeout',
        ).length;
      };
      const beforeTimers = getActiveTimerCount();
      await expect(
        runReadOnlyCdpPlan(
          { urls: ['http://127.0.0.1:9999/'], cdpUrl: `http://127.0.0.1:${port}` },
          plan,
          25_000,
          undefined,
          [],
        ),
      ).rejects.toThrow();
      const afterTimers = getActiveTimerCount();
      expect(afterTimers).toBeLessThanOrEqual(beforeTimers);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('[P2-3] planCoverage does not reserve unused overlay layers on subsequent folds', () => {
    const plan = planCoverage({
      urls: ['http://127.0.0.1/'],
      viewports: [{ id: 'desktop', label: 'Desktop', width: 1280, height: 800 }],
      coverageMode: 'enhanced',
      folds: 3,
      exploreLayers: true,
      maxLayersPerPage: 2, // base0 + 1 child dialog0
      maxObservations: 4,
    });
    expect(plan.truncated).toBe(false);
    expect(plan.totalReservedSlots).toBe(4);
    expect(plan.observations.map((o) => ({ fold: o.fold, layerSlots: o.layerSlots }))).toEqual([
      { fold: 0, layerSlots: 2 },
      { fold: 1, layerSlots: 1 },
      { fold: 2, layerSlots: 1 },
    ]);
  });

  it('[P2-12] fractional @media breakpoints sample exact integer matchMedia transitions (floor/ceil)', () => {
    const mockDoc = {
      location: { origin: 'http://127.0.0.1' },
      styleSheets: [
        {
          disabled: false,
          href: null,
          media: { mediaText: '' },
          cssRules: [
            {
              type: 4,
              conditionText: '(max-width: 901.98px)',
              cssRules: [],
            },
            {
              type: 4,
              conditionText: '(min-width: 631.25px)',
              cssRules: [],
            },
            {
              type: 4,
              conditionText: '(width > 500.4px) and (width < 800.2px)',
              cssRules: [],
            },
          ],
        },
      ],
    } as unknown as Document;

    const facts = collectMediaQueryBreakpointsInBrowser(mockDoc);
    // max-width: 901.98px -> floor=901 (hit) and floor+1=902 (miss)
    expect(facts.criticalWidths).toContain(901);
    expect(facts.criticalWidths).toContain(902);
    expect(facts.criticalWidths).not.toContain(903);
    // min-width: 631.25px -> ceil-1=631 (miss) and ceil=632 (hit)
    expect(facts.criticalWidths).toContain(631);
    expect(facts.criticalWidths).toContain(632);
    expect(facts.criticalWidths).not.toContain(630);
    // width > 500.4px -> floor=500 (miss) & floor+1=501 (hit); width < 800.2px -> ceil-1=800 (hit) & ceil=801 (miss)
    expect(facts.criticalWidths).toContain(500);
    expect(facts.criticalWidths).toContain(501);
    expect(facts.criticalWidths).toContain(800);
    expect(facts.criticalWidths).toContain(801);
  });

  it('[Diff-27/28/29] hash/label helpers and healthyImages wire validation obey strict bounds', () => {
    expect(fnv1a32Hex('hello')).toMatch(/^[0-9a-f]{8}$/);
    expect(sanitizeFrameUrlForHash('https://user:secret@Example.COM/app/embed?token=abc#frag')).toBe(
      'https://example.com/app/embed',
    );
    expect(sanitizeFrameUrlForHash('https://Example.COM/app#/settings?x=1')).toBe(
      'https://example.com/app#/settings',
    );

    // Short labels unchanged; truncated labels append short hash or #trunc
    expect(formatTruncatedLabelText('Short Button', 28, true)).toBe('Short Button');
    const longA = 'A very long primary call to action label variant alpha';
    const longB = 'A very long primary call to action label variant beta';
    const fmtA = formatTruncatedLabelText(longA, 28, true);
    const fmtB = formatTruncatedLabelText(longB, 28, true);
    expect(fmtA).toMatch(/^A very long primary call to …#[0-9a-f]{8}$/);
    expect(fmtA).not.toBe(fmtB);
    expect(formatTruncatedLabelText(longA, 28, false)).toBe('A very long primary call to …#trunc');
    expect(formatTruncatedLabelText('x'.repeat(2100), 28, true)).toBe(`${'x'.repeat(28)}…#trunc`);

    expect(extractSanitizedImageStem('https://cdn.example.com/assets/hero_banner.webp?v=42')).toBe(
      'hero_banner',
    );
    expect(extractSanitizedImageStem('data:image/png;base64,AAAA')).toBe('');

    // Wire validation for healthyImages & imagesTruncated
    const valid = decodeDomExtractResult(
      makeMinimalDomExtract({
        pageMeta: {
          healthyImages: [{ selector: '#hero-img', label: 'img "Hero"' }],
          imagesTruncated: false,
        },
      }),
    );
    expect(valid.pageMeta?.healthyImages).toHaveLength(1);
    expect(valid.pageMeta?.imagesTruncated).toBe(false);

    // Exceeding 40 healthyImages is rejected by wire decoder
    const tooMany = Array.from({ length: 41 }, (_, i) => ({
      selector: `#img-${i}`,
      label: `img "I${i}"`,
    }));
    expect(() =>
      decodeDomExtractResult(makeMinimalDomExtract({ pageMeta: { healthyImages: tooMany } })),
    ).toThrow();
  });

  it('[Review #7] iOS prioritizes Application over equal-area Window regardless of root order and propagates Popover depth-128 pruning to popover layer', () => {
    const app = {
      type: 'XCUIElementTypeApplication',
      frame: { x: 0, y: 0, width: 390, height: 844 },
      children: [
        {
          type: 'XCUIElementTypeButton',
          label: 'Go',
          frame: { x: 20, y: 100, width: 120, height: 44 },
        },
      ],
    };
    const win = {
      type: 'XCUIElementTypeWindow',
      frame: { x: 0, y: 0, width: 844, height: 390 },
      children: [],
    };
    for (const roots of [
      [app, win],
      [win, app],
    ]) {
      const parsed = parseIosAccessibilityTree(roots);
      expect(parsed.viewport).toEqual({ width: 390, height: 844 });
      const layered = parseIosLayersWithRelations(roots);
      expect(layered.layers[0].viewport).toEqual({ width: 390, height: 844 });
    }

    // Popover containing a depth-128 pruned button propagates prunedSubtrees & samplingTruncated onto the popover layer
    let deepNode: Record<string, unknown> = {
      type: 'XCUIElementTypeButton',
      label: 'DeepPopoverBtn',
      frame: { x: 60, y: 240, width: 120, height: 44 },
    };
    for (let d = 0; d < 130; d++) {
      deepNode = {
        type: 'XCUIElementTypeOther',
        frame: { x: 40, y: 200, width: 300, height: 220 },
        children: [deepNode],
      };
    }
    const popTree = {
      type: 'XCUIElementTypeApplication',
      frame: { x: 0, y: 0, width: 390, height: 844 },
      children: [
        {
          type: 'XCUIElementTypeButton',
          label: 'BaseBtn',
          frame: { x: 20, y: 80, width: 120, height: 44 },
        },
        {
          type: 'XCUIElementTypePopover',
          frame: { x: 40, y: 200, width: 300, height: 220 },
          children: [
            {
              type: 'XCUIElementTypeButton',
              label: 'PopShallowBtn',
              frame: { x: 60, y: 220, width: 120, height: 44 },
            },
            deepNode,
          ],
        },
      ],
    };
    const layered = parseIosLayersWithRelations(JSON.stringify(popTree));
    const popLayer = layered.layers.find((l) => l.layer.kind === 'popover');
    expect(popLayer).toBeDefined();
    expect(popLayer!.stats.prunedSubtrees).toBeGreaterThan(0);
    expect(popLayer!.stats.samplingTruncated).toBe(true);
  });
});
