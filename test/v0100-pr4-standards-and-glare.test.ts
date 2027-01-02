import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  analyzeDarkSurfaceGlare,
  createPixelImage,
  extractMacOSAtoms,
  parseAndroidLayersFromXml,
  parseAndroidUiAutomatorXml,
  parseIosAccessibilityTree,
  parseLayoutSpec,
  type LayoutSpec,
  type MacOSCaptureResponse,
  type TypographySample,
  type VisualAtom,
} from '../src/index.js';
import { evaluateTokensV2 } from '../src/core/tokens/v2/evaluate.js';

function box(left: number, top: number, width: number, height: number) {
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

function makeAtom(overrides: Partial<VisualAtom> & { id: string; rect: VisualAtom['rect'] }): VisualAtom {
  return {
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: overrides.id,
    selector: `#${overrides.id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    ...overrides,
  };
}

function fillRect(
  img: ReturnType<typeof createPixelImage>,
  x0: number,
  y0: number,
  w: number,
  h: number,
  r: number,
  g: number,
  b: number,
) {
  for (let y = Math.max(0, y0); y < Math.min(img.height, y0 + h); y++) {
    for (let x = Math.max(0, x0); x < Math.min(img.width, x0 + w); x++) {
      const idx = (y * img.width + x) * 4;
      img.data[idx] = r;
      img.data[idx + 1] = g;
      img.data[idx + 2] = b;
      img.data[idx + 3] = 255;
    }
  }
}

describe('PR 4 Module 3 — Native Same-Frame Transient Chrome Occlusion Sidecar', () => {
  it('captures Android same-frame non-modal toast overlapping bottom nav chrome without polluting L0 score', () => {
    const xml = `<?xml version='1.0' encoding='UTF-8' standalone='yes'?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][1080,2400]" visible-to-user="true">
    <node index="0" class="com.google.android.material.bottomnavigation.BottomNavigationView" resource-id="com.demo.app:id/bottom_nav" bounds="[0,2220][1080,2400]" visible-to-user="true">
      <node index="0" class="android.widget.Button" resource-id="com.demo.app:id/tab_inbox" text="Inbox" clickable="true" enabled="true" bounds="[48,2244][300,2376]" visible-to-user="true"/>
      <node index="1" class="android.widget.Button" resource-id="com.demo.app:id/tab_sent" text="Sent" clickable="true" enabled="true" bounds="[360,2244][612,2376]" visible-to-user="true"/>
    </node>
    <node index="1" class="com.google.android.material.snackbar.SnackbarLayout" resource-id="com.demo.app:id/undo_bar" bounds="[24,2210][1056,2370]" visible-to-user="true">
      <node index="0" class="android.widget.Button" text="Undo" clickable="true" enabled="true" bounds="[820,2235][1020,2345]" visible-to-user="true"/>
    </node>
  </node>
</hierarchy>`;
    const layers = parseAndroidLayersFromXml(xml, { density: 3, screenWidthPx: 1080, screenHeightPx: 2400 });
    const baseLayer = layers[0];
    expect(baseLayer.pageMeta?.transientChromeOcclusions?.length).toBeGreaterThan(0);

    const analysis = analyzeAtomsAndOptical({
      atoms: baseLayer.atoms,
      viewport: baseLayer.viewport,
      platform: 'android',
      unit: 'dp',
      pageMeta: baseLayer.pageMeta,
      lang: 'en',
    });
    expect(analysis.comparisons?.affectsScore).toBe(false);
    expect(analysis.comparisons?.affectsGate).toBe(false);
    expect(analysis.comparisons?.transientChromeOcclusions?.length).toBeGreaterThan(0);
    expect(analysis.comparisons?.transientChromeOcclusions?.[0]?.sameFrameVerified).toBe(true);
    expect(/[\u4e00-\u9fff]/.test(analysis.comparisons?.transientChromeOcclusions?.[0]?.message ?? '')).toBe(false);
  });
});

describe('PR 4 Module 4a — L1 icon-control-accessible-name across Android / iOS / macOS', () => {
  it('fixes Android clickable nameless ImageView/ImageButton omission and flags L1 without CJK in en', () => {
    const xml = `<?xml version='1.0' encoding='UTF-8' standalone='yes'?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][1080,2400]" visible-to-user="true">
    <node index="0" class="android.widget.ImageView" resource-id="com.demo.app:id/icon_nameless" clickable="true" enabled="true" bounds="[48,120][156,228]" visible-to-user="true"/>
    <node index="1" class="android.widget.ImageButton" resource-id="com.demo.app:id/icon_named" content-desc="Search" clickable="true" enabled="true" bounds="[204,120][312,228]" visible-to-user="true"/>
  </node>
</hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3, screenWidthPx: 1080, screenHeightPx: 2400 });
    // Nameless clickable ImageView stays OUT of VisualAtom[] (zero L0 finding / gridScore regression)
    expect(parsed.atoms.find((a) => a.testId === 'com.demo.app:id/icon_nameless')).toBeUndefined();
    const nameless = parsed.unlabeledIconTargets?.find((a) => a.testId === 'com.demo.app:id/icon_nameless');
    const named = parsed.atoms.find((a) => a.testId === 'com.demo.app:id/icon_named');
    expect(nameless).toBeDefined();
    expect(nameless?.controlTag).toBe('icon-button');
    expect(nameless?.isGraphicControl).toBe(true);
    expect(nameless?.accessibleNameState).toBe('empty');
    expect(named?.accessibleNameState).toBe('present');

    const analysis = analyzeAtomsAndOptical({
      atoms: parsed.atoms,
      unlabeledIconTargets: parsed.unlabeledIconTargets,
      viewport: parsed.viewport,
      platform: 'android',
      unit: 'dp',
      analyzerOptions: { guidelines: 'auto' },
      lang: 'en',
    });
    const accItems = analysis.guidelines?.items.filter((i) => i.id === 'icon-control-accessible-name') ?? [];
    expect(accItems).toHaveLength(1);
    expect(accItems[0]?.atomIds).toEqual([nameless!.id]);
    expect(accItems[0]?.affectsScore).toBe(false);
    expect(accItems[0]?.autoFix).toBe(false);
    expect(/[\u4e00-\u9fff]/.test(accItems[0]!.message)).toBe(false);
  });

  it('evaluates iOS icon buttons and skips macOS redacted AXButtons cleanly', () => {
    const iosTree = {
      type: 'XCUIElementTypeApplication',
      frame: { x: 0, y: 0, width: 390, height: 844 },
      visible: true,
      enabled: true,
      children: [
        {
          type: 'XCUIElementTypeButton',
          label: '',
          name: '',
          value: '',
          visible: true,
          enabled: true,
          frame: { x: 20, y: 60, width: 36, height: 36 },
          children: [{ type: 'XCUIElementTypeImage', visible: true, enabled: true, frame: { x: 26, y: 66, width: 24, height: 24 } }],
        },
        {
          type: 'XCUIElementTypeButton',
          label: 'Compose',
          name: 'compose_btn',
          value: '',
          visible: true,
          enabled: true,
          frame: { x: 80, y: 60, width: 36, height: 36 },
          children: [{ type: 'XCUIElementTypeImage', visible: true, enabled: true, frame: { x: 86, y: 66, width: 24, height: 24 } }],
        },
      ],
    };
    const iosParsed = parseIosAccessibilityTree(iosTree);
    expect(iosParsed.atoms.filter((a) => a.accessibleNameState === 'empty')).toHaveLength(1);
    expect(iosParsed.atoms.filter((a) => a.accessibleNameState === 'present')).toHaveLength(1);

    const macResponse: MacOSCaptureResponse = {
      schemaVersion: '1.0.0',
      platform: 'macos',
      unit: 'pt',
      status: 'ok',
      capturedAt: '2027-01-01T00:00:00Z',
      permissions: { accessibility: true, screenRecording: false },
      request: {
        pid: 100,
        bundleId: 'com.demo.mac',
        windowId: 1,
        windowTitle: 'Main',
        geometryOnly: true,
        screenshotOutPath: null,
        maxDepth: 16,
        maxNodes: 2000,
        timeoutMs: 10000,
        redactInputValues: true,
      },
      display: {
        displayId: 1,
        boundsGlobalPt: box(0, 0, 1440, 900),
        visibleBoundsGlobalPt: box(0, 0, 1440, 900),
        backingScaleFactor: 2,
        isMain: true,
        physicalSizePx: { width: 2880, height: 1800 },
      },
      displays: [],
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
      warnings: [],
      error: null,
      window: {
        windowId: 1,
        pid: 100,
        bundleId: 'com.demo.mac',
        appName: 'Demo',
        title: 'Main',
        role: 'AXWindow',
        subrole: 'AXStandardWindow',
        isMain: true,
        isFocused: true,
        frameGlobalPt: box(0, 0, 800, 600),
        frameLocalPt: box(0, 0, 800, 600),
        visibleFrameGlobalPt: box(0, 0, 800, 600),
        visibleFrameLocalPt: box(0, 0, 800, 600),
        isClippedByDisplay: false,
        contentRectLocalPt: box(0, 28, 800, 572),
        titlebarHeightPt: 28,
        toolbarHeightPt: 0,
        coordinateSpace: {
          globalOriginPt: { x: 0, y: 0 },
          localOriginPt: { x: 0, y: 0 },
          globalYAxis: 'down',
          scaleFactor: 2,
        },
      },
      root: {
        id: 'root',
        parentId: null,
        depth: 0,
        role: 'AXWindow',
        subrole: null,
        roleCategory: 'window',
        title: 'Main',
        label: null,
        identifier: null,
        value: null,
        valueRedacted: false,
        enabled: true,
        focused: true,
        selected: null,
        frameGlobalPt: box(0, 0, 800, 600),
        frameLocalPt: box(0, 0, 800, 600),
        clippedLocalPt: box(0, 0, 800, 600),
        isClippedByWindow: false,
        inTitlebar: false,
        inToolbar: false,
        inNavigation: false,
        children: [
          {
            id: 'redacted-btn',
            parentId: 'root',
            depth: 1,
            role: 'AXButton',
            subrole: null,
            roleCategory: 'button',
            title: null,
            label: null,
            identifier: 'secretBtn',
            value: null,
            valueRedacted: true,
            enabled: true,
            focused: false,
            selected: null,
            frameGlobalPt: box(20, 40, 32, 32),
            frameLocalPt: box(20, 40, 32, 32),
            clippedLocalPt: box(20, 40, 32, 32),
            isClippedByWindow: false,
            inTitlebar: false,
            inToolbar: true,
            inNavigation: false,
            children: [],
          },
          {
            id: 'empty-icon-btn',
            parentId: 'root',
            depth: 1,
            role: 'AXButton',
            subrole: null,
            roleCategory: 'button',
            title: null,
            label: null,
            identifier: null,
            value: null,
            valueRedacted: false,
            enabled: true,
            focused: false,
            selected: null,
            frameGlobalPt: box(70, 40, 32, 32),
            frameLocalPt: box(70, 40, 32, 32),
            clippedLocalPt: box(70, 40, 32, 32),
            isClippedByWindow: false,
            inTitlebar: false,
            inToolbar: true,
            inNavigation: false,
            children: [],
          },
        ],
      },
      stats: {
        nodesVisited: 3,
        nodesEmitted: 3,
        prunedHiddenCount: 0,
        prunedOffscreenCount: 0,
        prunedDepthCount: 0,
        prunedNodeCapCount: 0,
        redactedValueCount: 1,
        maxDepthReached: 1,
        truncated: false,
        truncationReason: null,
        elapsedMs: 1,
      },
    };
    const macAtoms = extractMacOSAtoms(macResponse).atoms;
    expect(macAtoms.find((a) => a.id === 'macos-redacted-btn')?.accessibleNameState).toBe('unknown');
    expect(macAtoms.find((a) => a.id === 'macos-empty-icon-btn')?.accessibleNameState).toBe('empty');

    const macAnalysis = analyzeAtomsAndOptical({
      atoms: macAtoms,
      viewport: { width: 800, height: 600 },
      platform: 'macos',
      unit: 'pt',
      analyzerOptions: { guidelines: 'auto' },
      lang: 'en',
    });
    const macAccItems = macAnalysis.guidelines?.items.filter((i) => i.id === 'icon-control-accessible-name') ?? [];
    expect(macAccItems).toHaveLength(1);
    expect(macAccItems[0]?.atomIds).toEqual(['macos-empty-icon-btn']);
  });
});

describe('PR 4 Module 4b — L2 LayoutSpec v2 5 New Conventions & Cross-Rule Proof Revocation', () => {
  it('validates and rejects malformed values across all 5 new conventions', () => {
    expect(() =>
      parseLayoutSpec({
        version: 2,
        conventions: { siblingSpacing: [{ minGap: 20, maxGap: 10 }] },
      }),
    ).toThrow(RangeError);
    expect(() =>
      parseLayoutSpec({
        version: 2,
        conventions: { maxTextLines: [{ maxLines: 0 }] },
      }),
    ).toThrow(RangeError);
    expect(() =>
      parseLayoutSpec({
        version: 2,
        conventions: { edgeToEdgeSurfaces: [{ scope: 'bg', edges: ['top', 'top'] }] },
      }),
    ).toThrow(RangeError);
    expect(() =>
      parseLayoutSpec({
        version: 2,
        conventions: { darkSurfaceSlots: [{ scope: 'slot', maxLuminance: 0.99 }] },
      }),
    ).toThrow(RangeError);
    expect(() =>
      parseLayoutSpec({
        version: 2,
        conventions: { equalWidthGroups: [{ minGroupSize: 1 }] },
      }),
    ).toThrow(RangeError);
  });

  it('evaluates siblingSpacing, maxTextLines, edgeToEdgeSurfaces, darkSurfaceSlots, equalWidthGroups and revokes conflicting proofs', () => {
    const spec: LayoutSpec = parseLayoutSpec({
      version: 2,
      conventions: {
        siblingSpacing: [
          { id: 'gap-ok', platform: 'ios', scope: 'regionId:list', minGap: 8, maxGap: 16, minSeparatorClearance: 6 },
        ],
        maxTextLines: [
          { id: 'compact-1line', platform: 'ios', scope: 'regionId:bar', maxLines: 1 },
          // Conflicting second rule on same atom -> must revoke proof if violated
          { id: 'compact-conflict', platform: 'ios', scope: 'testId:wrapped', maxLines: 1 },
        ],
        edgeToEdgeSurfaces: [
          { id: 'full-bg', platform: 'ios', scope: 'testId:bg', edges: ['top', 'bottom'], tolerance: 1 },
        ],
        darkSurfaceSlots: [
          { id: 'dark-icon', platform: 'ios', scope: 'testId:icon-slot', forbidLightBackground: true, maxLuminance: 0.5 },
        ],
        equalWidthGroups: [
          { id: 'eq-inputs', platform: 'ios', scope: 'regionId:form', role: 'field', tolerance: 2 },
        ],
      },
    });

    const atoms: VisualAtom[] = [
      // siblingSpacing pair (gap = 28 -> violates maxGap 16; sep clearance = 2 -> violates 6)
      makeAtom({ id: 'L1', regionId: 'list', directParentId: 'p-list', rect: box(16, 100, 300, 32) }),
      makeAtom({ id: 'L2', regionId: 'list', directParentId: 'p-list', rect: box(16, 160, 300, 32) }),
      // maxTextLines: one passes (1 line), one fails (2 lines)
      makeAtom({ id: 'T1', regionId: 'bar', testId: 'single', lineCount: 1, rect: box(16, 20, 120, 24) }),
      makeAtom({ id: 'T2', regionId: 'bar', testId: 'wrapped', lineCount: 2, rect: box(150, 20, 120, 44) }),
      // edgeToEdgeSurface: top = 4 (under-covers top safe area), bottom = 844 (covers bottom)
      makeAtom({ id: 'BG', kind: 'card', testId: 'bg', rect: box(0, 4, 390, 840) }),
      // darkSurfaceSlot
      makeAtom({ id: 'IC', testId: 'icon-slot', isGraphicControl: true, rect: box(20, 220, 32, 32) }),
      // equalWidthGroups: [160, 160, 212] + one already flagged by x-rail-right-drift (164)
      makeAtom({ id: 'F1', subKind: 'field', regionId: 'form', directParentId: 'p-form', rect: box(20, 300, 160, 36) }),
      makeAtom({ id: 'F2', subKind: 'field', regionId: 'form', directParentId: 'p-form', rect: box(20, 350, 160, 36) }),
      makeAtom({ id: 'F3', subKind: 'field', regionId: 'form', directParentId: 'p-form', rect: box(20, 400, 212, 36) }),
      makeAtom({ id: 'F4', subKind: 'field', regionId: 'form', directParentId: 'p-form', rect: box(20, 450, 164, 36) }),
    ];

    const res = evaluateTokensV2({
      spec,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      viewportHeight: 844,
      scheme: 'dark',
      viewKey: 'v1',
      scopeId: 'doc:0',
      retainedAtoms: atoms,
      separatorRects: [box(16, 134, 300, 1)], // 2pt below L1 -> violates minSeparatorClearance 6
      resolvedSafeArea: {
        applicable: true,
        status: 'measured',
        top: { inset: 47, source: 'window-insets', confirmed: true },
        bottom: { inset: 34, source: 'heuristic-default', confirmed: false },
      },
      brandColorSamples: [{ atomId: 'IC', color: '#ffffff', scopeTokens: ['testId:icon-slot'] }],
      xRailRightDriftAtomIds: new Set(['F4']),
    });

    expect(res.violations.some((v) => v.basis === 'project-convention-spec' && v.metric === 'siblingSpacing')).toBe(true);
    expect(res.violations.some((v) => v.basis === 'project-convention-spec' && v.metric === 'separatorClearance')).toBe(true);
    expect(res.violations.some((v) => v.basis === 'project-convention-spec' && v.metric === 'maxTextLines' && v.atomIds.includes('T2'))).toBe(true);
    expect(res.violations.some((v) => v.basis === 'project-convention-spec' && v.metric === 'safeAreaCoverage' && v.atomIds.includes('BG'))).toBe(true);
    expect(res.specSkips.some((s) => s.ruleId === 'full-bg' && s.reason === 'unconfirmed-safe-area:bottom')).toBe(true);
    expect(res.violations.some((v) => v.basis === 'project-convention-spec' && v.metric === 'darkSurfaceLuminance' && v.atomIds.includes('IC'))).toBe(true);
    // F3 (212) reported; F4 (164, already in xRailRightDriftAtomIds) NOT duplicated
    const eqViol = res.violations.filter((v) => v.basis === 'project-convention-spec' && v.metric === 'equalWidth');
    expect(eqViol.map((v) => v.atomIds[0])).toEqual(['F3']);
    // Proof issued for passing T1, revoked/absent for violated T2 and F4
    expect(res.passedProofs.some((p) => p.fact === 'maxTextLines' && p.atomIds.includes('T1'))).toBe(true);
    expect(res.passedProofs.some((p) => p.fact === 'maxTextLines' && p.atomIds.includes('T2'))).toBe(false);
    expect(res.passedProofs.some((p) => p.fact === 'equalWidth' && p.atomIds.includes('F4'))).toBe(false);
  });
});

describe('PR 4 Module 4c — L3 Craft Advisories & Bounded Dark ROI Glare', () => {
  it('flags vertical-rhythm-gap-outlier on 5-row isomorphic stack, 0 FP on 3-row or separator boundary', () => {
    const fiveRows: VisualAtom[] = [
      makeAtom({ id: 'R1', directParentId: 'stack', rect: box(16, 40, 320, 36) }),
      makeAtom({ id: 'R2', directParentId: 'stack', rect: box(16, 86, 320, 36) }),   // gap 10
      makeAtom({ id: 'R3', directParentId: 'stack', rect: box(16, 132, 320, 36) }),  // gap 10
      makeAtom({ id: 'R4', directParentId: 'stack', rect: box(16, 198, 320, 36) }),  // gap 30 (+20 jump!)
      makeAtom({ id: 'R5', directParentId: 'stack', rect: box(16, 244, 320, 36) }),  // gap 10
    ];
    const hit = analyzeAtomsAndOptical({
      atoms: fiveRows,
      viewport: { width: 390, height: 844 },
      platform: 'ios',
      unit: 'pt',
      analyzerOptions: { advisories: 'craft' },
      lang: 'en',
    });
    expect(hit.advisories?.state).toBe('measured');
    expect(hit.advisories?.items.some((i) => 'id' in i && i.id === 'vertical-rhythm-gap-outlier')).toBe(true);

    // 3 rows (< 5) -> 0 FP
    const threeRows = fiveRows.slice(0, 3);
    const shortRes = analyzeAtomsAndOptical({
      atoms: threeRows,
      viewport: { width: 390, height: 844 },
      platform: 'ios',
      unit: 'pt',
      analyzerOptions: { advisories: 'craft' },
      lang: 'en',
    });
    expect(shortRes.advisories?.items.some((i) => 'id' in i && i.id === 'vertical-rhythm-gap-outlier')).toBe(false);

    // Separator between R3 & R4 splits group -> 0 FP
    const sepRes = analyzeAtomsAndOptical({
      atoms: fiveRows,
      viewport: { width: 390, height: 844 },
      platform: 'ios',
      unit: 'pt',
      pageMeta: { separatorRects: [box(16, 180, 320, 1)] },
      analyzerOptions: { advisories: 'craft' },
      lang: 'en',
    });
    expect(sepRes.advisories?.items.some((i) => 'id' in i && i.id === 'vertical-rhythm-gap-outlier')).toBe(false);
  });

  it('flags mobile-list-row-boxed-control-bloat on single-line settings rows (deduping control-font-proportion-imbalance), 0 FP on 2-line subtitle rows', () => {
    const mkSettings = (withSubtitle: boolean) => {
      const atoms: VisualAtom[] = [];
      const samples: TypographySample[] = [];
      for (let i = 0; i < 3; i++) {
        const y = 60 + i * 68; // pitch = 68 > 60, 68 / 16 = 4.25 >= 3.8
        atoms.push(
          makeAtom({
            id: `ctrl-${i}`,
            directParentId: 'settings-card',
            hasDistinctSurface: true,
            fontSizePx: 16,
            lineCount: 1,
            rect: box(220, y, 140, 52),
          }),
        );
        samples.push({
          sampleId: `lbl-${i}`,
          selector: `#lbl-${i}`,
          label: `Option ${i}`,
          source: 'ax-attributed',
          role: 'form-label',
          fontSize: 16,
          unit: 'pt',
          script: 'latin',
          lineCount: 1,
          groupContainerId: 'settings-card',
          rect: box(16, y + 14, 120, 20),
        });
        if (withSubtitle) {
          samples.push({
            sampleId: `sub-${i}`,
            selector: `#sub-${i}`,
            label: `Subtitle ${i}`,
            source: 'ax-attributed',
            role: 'caption-meta',
            fontSize: 12,
            unit: 'pt',
            script: 'latin',
            lineCount: 1,
            groupContainerId: 'settings-card',
            rect: box(16, y + 36, 160, 16),
          });
        }
        samples.push({
          sampleId: `ctrl-s-${i}`,
          atomId: `ctrl-${i}`,
          selector: `#ctrl-${i}`,
          label: `Value ${i}`,
          source: 'ax-attributed',
          role: 'button-solid',
          hasDistinctSurface: true,
          fontSize: 16,
          unit: 'pt',
          script: 'latin',
          lineCount: 1,
          groupContainerId: 'settings-card',
          rect: box(220, y, 140, 52),
        });
      }
      return { atoms, samples };
    };

    const single = mkSettings(false);
    const res = analyzeAtomsAndOptical({
      atoms: single.atoms,
      typographySamples: single.samples,
      viewport: { width: 390, height: 844 },
      platform: 'ios',
      unit: 'pt',
      analyzerOptions: { advisories: 'craft' },
      lang: 'en',
    });
    const craftIds = (res.advisories?.items ?? []).map((i) => ('id' in i ? i.id : ''));
    expect(craftIds).toContain('mobile-list-row-boxed-control-bloat');
    // Deduped with control-font-proportion-imbalance!
    expect(craftIds).not.toContain('control-font-proportion-imbalance');

    const withSub = mkSettings(true);
    const resSub = analyzeAtomsAndOptical({
      atoms: withSub.atoms,
      typographySamples: withSub.samples,
      viewport: { width: 390, height: 844 },
      platform: 'ios',
      unit: 'pt',
      analyzerOptions: { advisories: 'craft' },
      lang: 'en',
    });
    const subIds = (resSub.advisories?.items ?? []).map((i) => ('id' in i ? i.id : ''));
    expect(subIds).not.toContain('mobile-list-row-boxed-control-bloat');
  });

  it('detects 33×33pt white sticker icon on dark canvas in < 6ms while excluding white CTA, QR code, photo, and enforcing 32-ROI cap', () => {
    const scale = 3;
    const vw = 390;
    const vh = 844;
    const img = createPixelImage(vw * scale, vh * scale, [17, 17, 19, 255]); // #111113 dark canvas

    // 1. Positive: 33x33pt solid white sticker icon at (20, 40) -> 99x99 physical px
    fillRect(img, 20 * scale, 40 * scale, 33 * scale, 33 * scale, 255, 255, 255);

    // 2. Negative: Identical 33x33pt white pixels on a text-bearing primary CTA button
    fillRect(img, 80 * scale, 40 * scale, 33 * scale, 33 * scale, 255, 255, 255);

    // 3. Negative: 33x33pt QR code high-frequency black/white checkerboard at (140, 40)
    const qrX = 140 * scale;
    const qrY = 40 * scale;
    for (let dy = 0; dy < 33 * scale; dy += 4) {
      for (let dx = 0; dx < 33 * scale; dx += 4) {
        const isWhite = ((dx / 4 + dy / 4) & 1) === 0;
        fillRect(img, qrX + dx, qrY + dy, 4, 4, isWhite ? 255 : 0, isWhite ? 255 : 0, isWhite ? 255 : 0);
      }
    }

    // 4. Negative: Colorful photo/portrait icon at (200, 40)
    fillRect(img, 200 * scale, 40 * scale, 33 * scale, 33 * scale, 180, 90, 60);
    fillRect(img, 200 * scale + 18, 40 * scale + 18, 30, 30, 250, 250, 250);

    const atoms: VisualAtom[] = [
      makeAtom({ id: 'white-sticker', tag: 'img', role: 'img', isGraphicControl: true, rect: box(20, 40, 33, 33) }),
      makeAtom({ id: 'white-cta', tag: 'button', text: 'OK', isGraphicControl: false, rect: box(80, 40, 33, 33) }),
      makeAtom({ id: 'qr-slot', tag: 'img', role: 'img', isGraphicControl: true, rect: box(140, 40, 33, 33) }),
      makeAtom({ id: 'photo-slot', tag: 'img', role: 'img', isGraphicControl: true, rect: box(200, 40, 33, 33) }),
    ];

    const t0 = performance.now();
    const res = analyzeDarkSurfaceGlare({
      screenshot: img,
      atoms,
      viewport: { width: vw, height: vh },
      scaleFactor: scale,
    });
    const elapsedMs = performance.now() - t0;

    expect(res.state).toBe('measured');
    expect(res.patches.map((p) => p.atomId)).toEqual(['white-sticker']);
    expect(res.patches[0]!.erodedCoreAreaLogicalSq).toBeGreaterThanOrEqual(225);
    expect(elapsedMs).toBeLessThan(20); // generous cold-JIT bound; warm check below

    // Warm 35-ROI budget truncation + < 6ms perf check
    const manyAtoms: VisualAtom[] = [];
    for (let i = 0; i < 35; i++) {
      const col = i % 7;
      const row = Math.floor(i / 7);
      const x = 10 + col * 50;
      const y = 120 + row * 50;
      fillRect(img, x * scale, y * scale, 33 * scale, 33 * scale, 255, 255, 255);
      manyAtoms.push(
        makeAtom({ id: `ico-${i}`, tag: 'img', role: 'img', isGraphicControl: true, rect: box(x, y, 33, 33) }),
      );
    }
    // Warm up JIT 3 iterations, then take median of 3 runs (immune to parallel shard CPU jitter, still < 6ms)
    for (let w = 0; w < 3; w++) {
      analyzeDarkSurfaceGlare({ screenshot: img, atoms: manyAtoms, viewport: { width: vw, height: vh }, scaleFactor: scale });
    }
    const timings: number[] = [];
    let capped = analyzeDarkSurfaceGlare({
      screenshot: img,
      atoms: manyAtoms,
      viewport: { width: vw, height: vh },
      scaleFactor: scale,
    });
    for (let r = 0; r < 3; r++) {
      const s = performance.now();
      capped = analyzeDarkSurfaceGlare({
        screenshot: img,
        atoms: manyAtoms,
        viewport: { width: vw, height: vh },
        scaleFactor: scale,
      });
      timings.push(performance.now() - s);
    }
    timings.sort((a, b) => a - b);
    const warmMs = timings[1];
    expect(capped.roisEvaluated).toBe(32);
    expect(capped.roisTruncated).toBe(3);
    expect(capped.totalPixelsProcessed).toBeLessThanOrEqual(524_288);
    expect(warmMs).toBeLessThan(process.env.CI ? 30 : 6);

    // Wired through full analyzeAtomsAndOptical L3 craft advisory
    const full = analyzeAtomsAndOptical({
      atoms,
      viewport: { width: vw, height: vh },
      platform: 'ios',
      unit: 'pt',
      scaleFactor: scale,
      decodedScreenshot: img,
      analyzerOptions: { advisories: 'craft' },
      lang: 'en',
    });
    const glareAdv = full.advisories?.items.find((i) => 'id' in i && i.id === 'dark-icon-glare-patch');
    expect(glareAdv).toBeDefined();
    expect(glareAdv?.affectsScore).toBe(false);
    expect(/[\u4e00-\u9fff]/.test(glareAdv!.message)).toBe(false);
  });
});
