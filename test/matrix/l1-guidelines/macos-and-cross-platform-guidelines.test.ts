import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { adaptMacOSCaptureResponse } from '../../../src/adapters/macos/mapper/snapshot.js';
import type { MacOSAXNodeSnapshot, MacOSCaptureResponse } from '../../../src/adapters/macos/types.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import { analyzeCaptureSnapshot } from '../../../src/runtime/node-pipeline.js';
import {
  box,
  expectL0Unpolluted,
  guidelineItemsOf,
  makeNormalConfidenceFillerAtoms,
  makeTargetAtom,
  unwrapMacGuidelineSnapshot,
} from './_helpers.js';

function makeMacNode(
  id: string,
  role: string,
  roleCategory: MacOSAXNodeSnapshot['roleCategory'],
  frame: ReturnType<typeof box>,
  overrides: Partial<MacOSAXNodeSnapshot> = {},
): MacOSAXNodeSnapshot {
  return {
    id,
    parentId: overrides.parentId ?? 'ax-win',
    depth: overrides.depth ?? 1,
    role,
    subrole: overrides.subrole ?? null,
    roleCategory,
    title: overrides.title ?? null,
    label: overrides.label ?? null,
    value: overrides.value ?? null,
    valueRedacted: overrides.valueRedacted ?? false,
    identifier: overrides.identifier ?? id,
    enabled: overrides.enabled ?? true,
    focused: overrides.focused ?? false,
    selected: overrides.selected ?? false,
    inTitlebar: overrides.inTitlebar ?? false,
    inToolbar: overrides.inToolbar ?? false,
    inNavigation: overrides.inNavigation ?? false,
    frameGlobalPt: frame,
    frameLocalPt: frame,
    clippedLocalPt: overrides.clippedLocalPt ?? frame,
    isClippedByWindow: overrides.isClippedByWindow ?? false,
    ...(overrides.visualFrameLocalPt ? { visualFrameLocalPt: overrides.visualFrameLocalPt } : {}),
    ...(overrides.typography ? { typography: overrides.typography } : {}),
    children: overrides.children ?? [],
  };
}

function wrapMac(width: number, height: number, children: readonly MacOSAXNodeSnapshot[]): MacOSCaptureResponse {
  const winBox = box(0, 0, width, height);
  return {
    schemaVersion: '1.0.0',
    platform: 'macos',
    unit: 'pt',
    status: 'ok',
    capturedAt: '2026-06-01T00:00:00.000Z',
    request: { pid: 4400, bundleId: 'com.matrix.mac', windowId: 303, windowTitle: null, geometryOnly: true, screenshotOutPath: null, maxDepth: 24, maxNodes: 2000, timeoutMs: 10_000, redactInputValues: true },
    permissions: { accessibility: true, screenRecording: false },
    display: { displayId: 1, boundsGlobalPt: winBox, visibleBoundsGlobalPt: winBox, backingScaleFactor: 2, isMain: true, physicalSizePx: { width: width * 2, height: height * 2 } },
    displays: [],
    window: {
      windowId: 303, pid: 4400, bundleId: 'com.matrix.mac', appName: 'MacMatrix', title: 'Mac Matrix',
      role: 'AXWindow', subrole: 'AXStandardWindow', isMain: true, isFocused: true,
      frameGlobalPt: winBox, frameLocalPt: winBox, visibleFrameGlobalPt: winBox, visibleFrameLocalPt: winBox,
      isClippedByDisplay: false, contentRectLocalPt: winBox, titlebarHeightPt: 0, toolbarHeightPt: 0,
      coordinateSpace: { globalOriginPt: { x: 0, y: 0 }, localOriginPt: { x: 0, y: 0 }, globalYAxis: 'down', scaleFactor: 2 },
    },
    screenshot: { status: 'skipped_geometry_only', filePath: null, format: null, physicalSizePx: null, logicalSizePt: null, contentRectLocalPt: null, scaleFactor: null, failureReason: null },
    root: makeMacNode('ax-win', 'AXWindow', 'window', winBox, { parentId: null, depth: 0, title: 'Mac Matrix', children }),
    stats: { nodesVisited: 1 + children.length, nodesEmitted: 1 + children.length, prunedHiddenCount: 0, prunedOffscreenCount: 0, prunedDepthCount: 0, prunedNodeCapCount: 0, redactedValueCount: 0, maxDepthReached: 4, truncated: false, truncationReason: null, elapsedMs: 1 },
    warnings: [],
    error: null,
  };
}

describe('L1 Guidelines Matrix — macOS & Cross-Platform (pointer target, macOS typography, inline height, icon accessible name)', () => {
  it('checks macos-pointer-target-size (20pt knife-edge, 28pt recommendation copy, bounds provenance, splitter exclusion) & macos-hig-typography-minimum', async () => {
    const macAdapted = adaptMacOSCaptureResponse(
      wrapMac(800, 600, [
        // 1. Undersized pointer target: 19.8x19.8pt (< 20pt minimum) -> TP!
        makeMacNode('btn-tiny', 'AXButton', 'button', box(24, 80, 19.8, 19.8), { title: 'Close' }),
        // 2. Minimum passing pointer target: 20x20pt -> Hard-Negative PASS
        makeMacNode('btn-min-ok', 'AXButton', 'button', box(64, 80, 20, 20), { title: 'Add' }),
        // 3. Recommended 28x28pt pointer target -> PASS
        makeMacNode('btn-rec-ok', 'AXButton', 'button', box(104, 80, 28, 28), { title: 'Edit' }),
        // 4. AXSplitter thin handle (4x200pt) -> Hard-Negative excluded!
        makeMacNode('split-bar', 'AXSplitter', 'other', box(200, 60, 4, 200)),
        // 5. macos-hig-typography-minimum: Latin 9.5pt fail vs 10pt pass; CJK 10.5pt fail vs 11pt pass
        makeMacNode('lat-fail', 'AXStaticText', 'text', box(240, 80, 140, 14), { value: 'Too small Latin', typography: { fontSize: 9.5 } }),
        makeMacNode('lat-ok', 'AXStaticText', 'text', box(240, 108, 140, 14), { value: 'Readable Latin', typography: { fontSize: 10 } }),
        makeMacNode('cjk-fail', 'AXStaticText', 'text', box(240, 136, 140, 16), { value: '过小的中文标签', typography: { fontSize: 10.5 } }),
        makeMacNode('cjk-ok', 'AXStaticText', 'text', box(240, 164, 140, 16), { value: '可读的中文标签', typography: { fontSize: 11 } }),
      ]),
    );
    const macSnap = unwrapMacGuidelineSnapshot(macAdapted);
    const snap = {
      ...macSnap,
      atoms: [...makeNormalConfidenceFillerAtoms(20), ...macSnap.atoms],
    };

    const offRes = await analyzeCaptureSnapshot(snap, { analyzerOptions: { guidelines: 'off' }, lang: 'en' });
    const onRes = await analyzeCaptureSnapshot(snap, { analyzerOptions: { guidelines: 'auto' }, lang: 'en' });
    expectL0Unpolluted(offRes.analysis, onRes.analysis);

    const ptrItems = guidelineItemsOf(onRes.analysis, 'macos-pointer-target-size');
    expect(ptrItems).toHaveLength(1);
    expect(ptrItems[0].atomIds).toEqual(['macos-btn-tiny']);
    expect(ptrItems[0].referenceValue).toBe(20);
    expect(ptrItems[0].message).toContain('28×28pt');
    expect(ptrItems[0].message).toContain('20×20pt');
    expect((ptrItems[0].measured as { bounds: string }).bounds).toBe('layout');

    const macTypoItems = guidelineItemsOf(onRes.analysis, 'macos-hig-typography-minimum');
    expect(macTypoItems.map((i) => [i.selectors?.[0], i.referenceValue]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual([
      ['AXStaticText#cjk-fail', 11],
      ['AXStaticText#lat-fail', 10],
    ]);

    // Verify bounds provenance distinction (`measured` vs `estimated`) on macos-pointer-target-size
    const provRes = analyzeAtomsAndOptical({
      atoms: [
        ...makeNormalConfidenceFillerAtoms(20),
        makeTargetAtom('mac-measured', box(24, 100, 18, 18), {
          hitRect: box(24, 100, 18, 18),
          boundsEvidence: { layout: 'accessibility-tree', hit: 'native-view' },
        }),
        makeTargetAtom('mac-estimated', box(64, 100, 18, 18), {
          hitRect: box(64, 100, 18, 18),
          boundsEvidence: { layout: 'accessibility-tree', hit: 'heuristic-default' },
        }),
      ],
      viewport: { width: 800, height: 600 },
      platform: 'macos',
      unit: 'pt',
      analyzerOptions: { guidelines: 'macos-hig' },
      lang: 'en',
    });
    const provItems = guidelineItemsOf(provRes, 'macos-pointer-target-size');
    expect(
      provItems
        .map((i) => [i.atomIds[0], i.measured.bounds])
        .sort((a, b) => a[0].localeCompare(b[0])),
    ).toEqual([
      ['mac-estimated', 'estimated'],
      ['mac-measured', 'measured'],
    ]);
  });

  it('checks inline-control-visual-height-range across all 4 platforms, hitRect expansion Hard-Negative, and CTA/textarea/ghost exclusions', () => {
    const platformBounds: ReadonlyArray<{
      readonly platform: 'web' | 'macos' | 'ios' | 'android';
      readonly unit: 'px' | 'pt' | 'dp';
      readonly maxCompact: number;
      readonly vw: number;
    }> = [
      { platform: 'web', unit: 'px', maxCompact: 40, vw: 800 },
      { platform: 'macos', unit: 'pt', maxCompact: 36, vw: 800 },
      { platform: 'ios', unit: 'pt', maxCompact: 44, vw: 390 },
      { platform: 'android', unit: 'dp', maxCompact: 44, vw: 390 },
    ];

    for (const p of platformBounds) {
      const fillers = makeNormalConfidenceFillerAtoms(16);
      const atoms: VisualAtom[] = [
        ...fillers,
        // 1. θ - ε: exact maxCompact visual height -> PASS
        makeTargetAtom('ok-at-max', box(24, 90, 120, p.maxCompact), { fontSizePx: 14 }),
        // 2. θ + ε: maxCompact + 2 visible height -> TP!
        makeTargetAtom('bloated', box(24, 150, 120, p.maxCompact + 2), { fontSizePx: 14 }),
        // 3. Hard-Negative: compact visualRect (34) + expanded transparent hitRect (48) -> PASS!
        makeTargetAtom('good-hit-pad', box(24, 210, 120, 48), {
          visualRect: box(24, 217, 120, 34),
          hitRect: box(24, 210, 120, 48),
          fontSizePx: 14,
        }),
        // 4. Hard-Negatives: full-width primary CTA (>=72% viewport width), multi-line textarea, surfaceless ghost button
        makeTargetAtom('full-cta', box(20, 270, Math.round(p.vw * 0.8), 54), { fontSizePx: 16 }),
        makeTargetAtom('multi-ta', box(24, 340, 200, 88), { tag: 'textarea', subKind: 'field', controlTag: 'textarea', lineCount: 3, fontSizePx: 14 }),
        makeTargetAtom('ghost-tall', box(24, 440, 120, 56), { hasDistinctSurface: false, fontSizePx: 14 }),
      ];
      const offRes = analyzeAtomsAndOptical({
        atoms,
        viewport: { width: p.vw, height: 600 },
        platform: p.platform,
        unit: p.unit,
        analyzerOptions: { guidelines: 'off' },
        lang: 'en',
      });
      const onRes = analyzeAtomsAndOptical({
        atoms,
        viewport: { width: p.vw, height: 600 },
        platform: p.platform,
        unit: p.unit,
        analyzerOptions: { guidelines: 'auto' },
        lang: 'en',
      });
      expectL0Unpolluted(offRes, onRes);

      const hItems = guidelineItemsOf(onRes, 'inline-control-visual-height-range');
      expect(hItems).toHaveLength(1);
      expect(hItems[0].atomIds).toEqual(['bloated']);
      expect(hItems[0].referenceValue).toBe(p.maxCompact);
      expect((hItems[0].measured as { visualHeight: number }).visualHeight).toBe(p.maxCompact + 2);
    }
  });

  it('checks icon-control-accessible-name across Web + Android + iOS + macOS and enforces 20-item per-view cap', async () => {
    // 1. Web: empty vs present vs unknown + brandLogo exclusion
    const fillers = makeNormalConfidenceFillerAtoms(20);
    const webAtoms: VisualAtom[] = [
      ...fillers,
      makeTargetAtom('ic-empty', box(24, 100, 32, 32), { controlTag: 'icon-button', isGraphicControl: true, accessibleNameState: 'empty' }),
      makeTargetAtom('ic-named', box(72, 100, 32, 32), { controlTag: 'icon-button', isGraphicControl: true, accessibleNameState: 'present' }),
      makeTargetAtom('ic-unknown', box(120, 100, 32, 32), { controlTag: 'icon-button', isGraphicControl: true, accessibleNameState: 'unknown' }),
      makeTargetAtom('ic-logo', box(168, 100, 32, 32), { controlTag: 'icon-button', isGraphicControl: true, isBrandLogo: true, accessibleNameState: 'empty' }),
    ];
    const webOff = analyzeAtomsAndOptical({
      atoms: webAtoms,
      viewport: { width: 640, height: 320 },
      platform: 'web',
      unit: 'px',
      analyzerOptions: { guidelines: 'off' },
      lang: 'en',
    });
    const webOn = analyzeAtomsAndOptical({
      atoms: webAtoms,
      viewport: { width: 640, height: 320 },
      platform: 'web',
      unit: 'px',
      analyzerOptions: { guidelines: 'auto' },
      lang: 'en',
    });
    expectL0Unpolluted(webOff, webOn);
    expect((webOn.guidelines?.items ?? []).filter((i) => i.id === 'icon-control-accessible-name').map((i) => i.atomIds[0])).toEqual([
      'ic-empty',
    ]);

    // Unknown-only icon controls skip cleanly with `accessible-name-unknown`
    const unkOnly = analyzeAtomsAndOptical({
      atoms: [
        ...fillers,
        makeTargetAtom('ic-only-unk', box(24, 100, 32, 32), { controlTag: 'icon-button', isGraphicControl: true, accessibleNameState: 'unknown' }),
      ],
      viewport: { width: 640, height: 320 },
      platform: 'web',
      unit: 'px',
      analyzerOptions: { guidelines: 'auto' },
      lang: 'en',
    });
    expect(unkOnly.guidelines?.ruleSkips).toContainEqual({
      ruleId: 'icon-control-accessible-name',
      skipReason: 'accessible-name-unknown',
    });

    // 2. Android via parseAndroidUiAutomatorXml (unlabeled ImageButton vs labeled ImageButton)
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.LinearLayout" package="com.matrix.a11y" bounds="[0,0][1170,2532]">
    <node index="0" class="android.widget.ImageButton" resource-id="com.matrix.a11y:id/ic_no_desc" content-desc="" clickable="true" enabled="true" bounds="[60,240][180,360]"/>
    <node index="1" class="android.widget.ImageButton" resource-id="com.matrix.a11y:id/ic_with_desc" content-desc="Share" clickable="true" enabled="true" bounds="[240,240][360,360]"/>
  </node>
</hierarchy>`;
    const andParsed = parseAndroidUiAutomatorXml(xml, { density: 3, screenWidthPx: 1170, screenHeightPx: 2532 });
    const andRes = await analyzeCaptureSnapshot(
      {
        platform: 'android',
        unit: 'dp',
        scaleFactor: 3,
        target: 'android://matrix/icon-a11y',
        title: 'Android Icon A11y',
        viewport: { id: 'and', label: 'Android', width: 390, height: 844 },
        atoms: [...fillers, ...andParsed.atoms],
        unlabeledIconTargets: andParsed.unlabeledIconTargets,
      },
      { analyzerOptions: { guidelines: 'auto' } },
    );
    const andA11y = guidelineItemsOf(andRes.analysis, 'icon-control-accessible-name');
    expect(andA11y).toHaveLength(1);
    expect(andA11y[0].selectors?.[0]).toContain('ic_no_desc');

    // 3. iOS via parseIosAccessibilityTree (nameless icon Button vs named icon Button)
    const iosParsed = parseIosAccessibilityTree(
      {
        type: 'XCUIElementTypeApplication',
        name: 'A11yApp',
        visible: true,
        enabled: true,
        frame: { x: 0, y: 0, width: 390, height: 844 },
        children: [
          { type: 'XCUIElementTypeButton', name: '', label: '', visible: true, enabled: true, frame: { x: 20, y: 120, width: 36, height: 36 }, children: [{ type: 'XCUIElementTypeImage', name: 'gear', visible: true, enabled: true, frame: { x: 28, y: 128, width: 20, height: 20 } }] },
          { type: 'XCUIElementTypeButton', name: 'settings_btn', label: 'Settings', visible: true, enabled: true, frame: { x: 80, y: 120, width: 36, height: 36 }, children: [{ type: 'XCUIElementTypeImage', name: 'gear', visible: true, enabled: true, frame: { x: 88, y: 128, width: 20, height: 20 } }] },
        ],
      },
      { screenWidthPt: 390, screenHeightPt: 844, scaleFactor: 3 },
    );
    const iosRes = await analyzeCaptureSnapshot(
      {
        platform: 'ios',
        unit: 'pt',
        scaleFactor: 3,
        target: 'ios://matrix/icon-a11y',
        title: 'iOS Icon A11y',
        viewport: { id: 'ios', label: 'iOS', width: 390, height: 844 },
        atoms: [...fillers, ...iosParsed.atoms],
      },
      { analyzerOptions: { guidelines: 'auto' } },
    );
    expect((iosRes.analysis.guidelines?.items ?? []).filter((i) => i.id === 'icon-control-accessible-name')).toHaveLength(1);

    // 4. macOS via adaptMacOSCaptureResponse (nameless AXButton vs named AXButton)
    const macAdapted = adaptMacOSCaptureResponse(
      wrapMac(800, 600, [
        makeMacNode('mac-ic-empty', 'AXButton', 'button', box(24, 120, 32, 32), {
          title: '',
          label: '',
          children: [makeMacNode('mac-ic-img', 'AXImage', 'image', box(32, 128, 16, 16), { parentId: 'mac-ic-empty' })],
        }),
        makeMacNode('mac-ic-named', 'AXButton', 'button', box(72, 120, 32, 32), {
          title: 'Refresh',
          label: 'Refresh',
          children: [makeMacNode('mac-ic-img2', 'AXImage', 'image', box(80, 128, 16, 16), { parentId: 'mac-ic-named' })],
        }),
      ]),
    );
    const macA11ySnap = unwrapMacGuidelineSnapshot(macAdapted);
    const macRes = await analyzeCaptureSnapshot(
      { ...macA11ySnap, atoms: [...fillers, ...macA11ySnap.atoms] },
      { analyzerOptions: { guidelines: 'auto' } },
    );
    const macA11y = guidelineItemsOf(macRes.analysis, 'icon-control-accessible-name');
    expect(macA11y).toHaveLength(1);
    expect(macA11y[0].atomIds).toEqual(['macos-mac-ic-empty']);

    // 5. Per-view cap of 20 items & `coverage.truncated` accounting
    const manyUnlabeled: VisualAtom[] = Array.from({ length: 25 }, (_, idx) =>
      makeTargetAtom(`many-ic-${idx}`, box(20 + (idx % 10) * 52, 100 + Math.floor(idx / 10) * 52, 32, 32), {
        controlTag: 'icon-button',
        isGraphicControl: true,
        accessibleNameState: 'empty',
      }),
    );
    const capped = analyzeAtomsAndOptical({
      atoms: [...fillers, ...manyUnlabeled],
      viewport: { width: 640, height: 360 },
      platform: 'web',
      unit: 'px',
      analyzerOptions: { guidelines: 'auto' },
      lang: 'en',
    });
    expect(capped.guidelines?.items).toHaveLength(20);
    expect(capped.guidelines?.coverage.truncated).toBe(5);
  });
});
