import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../src/adapters/ios/extract.js';
import { adaptMacOSCaptureResponse } from '../src/adapters/macos/mapper/snapshot.js';
import { MACOS_CAPTURE_SCHEMA_VERSION } from '../src/adapters/macos/types.js';
import {
  evaluateInlineControlBloat,
  getPlatformCompactHeightMax,
  isFullWidthPrimaryCtaAtom,
} from '../src/core/control-visual-metrics.js';
import { makeBoxRect } from '../src/core/geometry.js';
import { GUIDELINE_CATALOG } from '../src/core/guideline-catalog.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { evaluateTargets } from '../src/core/target-guidelines.js';
import { parseLayoutSpec } from '../src/core/tokens/v2/validate.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { TypographySample } from '../src/core/types/typography.js';
import { parseCliScanArgs } from '../src/interfaces/cli/parse-argv.js';
import { diffScanFindings } from '../src/report/finding-evidence.js';

function makeAtom(id: string, overrides: Partial<VisualAtom> = {}): VisualAtom {
  const rect = overrides.rect ?? makeBoxRect(16, 100, 120, 148);
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'Button',
    label: id,
    selector: `#${id}`,
    regionId: 'r1',
    ancestorAtomIds: [],
    rect,
    ...overrides,
  };
}

function makeTypoSample(id: string, overrides: Partial<TypographySample> = {}): TypographySample {
  const rect = overrides.rect ?? makeBoxRect(200, 100, 320, 150);
  return {
    sampleId: `TS-${id}`,
    atomId: id,
    source: 'native-bridge',
    unit: 'dp',
    fontSize: 15,
    rect,
    selector: `#${id}`,
    label: id,
    regionId: 'r1',
    role: 'button-solid',
    script: 'latin',
    hasDistinctSurface: true,
    ...overrides,
  };
}

describe('PR 2 — Module A: native protocol typography, visualBounds & advisories unlock', () => {
  it('Android parses optional typography + visual-bounds and keeps plain TextView out of VisualAtom[]', () => {
    const xml = `
      <hierarchy rotation="0">
        <node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
          <node class="android.widget.TextView" resource-id="pkg:id/body" text="Hello world paragraph"
                bounds="[48,200][900,320]" font-size="14" font-weight="400" line-height="22" text-color="#FF222222" line-count="2" />
          <node class="android.widget.Button" resource-id="pkg:id/ok" text="OK"
                bounds="[48,400][300,544]" visual-bounds="[48,418][300,526]" font-size="15" font-weight="500" focused="true" />
        </node>
      </hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms.some((a) => a.testId === 'pkg:id/body')).toBe(false);
    const btn = parsed.atoms.find((a) => a.testId === 'pkg:id/ok');
    expect(btn?.visualRect?.height).toBe(36);
    expect(btn?.rect.height).toBe(48);
    expect(btn?.isActiveElement).toBe(true);
    expect(btn?.fontSizePx).toBe(15);
    expect(parsed.typographySamples?.some((s) => s.selector.includes('body') && !s.atomId)).toBe(true);
    expect(parsed.typographySamples?.some((s) => s.atomId === btn?.id && s.fontSize === 15)).toBe(true);

    const analysis = analyzeAtomsAndOptical({
      platform: 'android',
      unit: 'dp',
      viewport: { width: 360, height: 800 },
      atoms: parsed.atoms,
      typographySamples: parsed.typographySamples,
    });
    expect(analysis.coverage?.typography?.state).toBe('measured');
  });

  it('Android legacy XML without typography reports coverage.typography not-run', () => {
    const xml = `<hierarchy><node class="android.widget.Button" text="Legacy" bounds="[48,100][300,244]" /></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    const analysis = analyzeAtomsAndOptical({
      platform: 'android',
      unit: 'dp',
      viewport: { width: 360, height: 800 },
      atoms: parsed.atoms,
    });
    expect(analysis.coverage?.typography?.state).toBe('not-run');
    expect(analysis.coverage?.typography?.disabledReason).toBe('missing-typography-telemetry');
  });

  it('iOS preserves optional typography + visualFrame and keeps non-nav StaticText out of VisualAtom[]', () => {
    const tree = {
      type: 'Application',
      frame: { x: 0, y: 0, width: 393, height: 852 },
      children: [
        {
          type: 'StaticText',
          label: 'Body copy sentence',
          frame: { x: 16, y: 120, width: 320, height: 44 },
          typography: { fontSize: 10, fontWeight: 400, lineHeight: 15 },
        },
        {
          type: 'Button',
          label: 'Filter',
          focused: true,
          frame: { x: 16, y: 200, width: 120, height: 44 },
          visualFrame: { x: 16, y: 204, width: 120, height: 36 },
          typography: { fontSize: 14, fontWeight: 500 },
        },
      ],
    };
    const parsed = parseIosAccessibilityTree(tree);
    expect(parsed.atoms.some((a) => a.tag === 'StaticText')).toBe(false);
    const btn = parsed.atoms.find((a) => a.tag === 'Button');
    expect(btn?.visualRect?.height).toBe(36);
    expect(btn?.isActiveElement).toBe(true);
    expect(parsed.typographySamples?.some((s) => s.label === 'Body copy sentence' && s.fontSize === 10)).toBe(true);
  });

  it('macOS decodes optional typography + visualFrameLocalPt and strips typography when redacted', () => {
    const winRect = makeBoxRect(0, 0, 800, 600);
    const resp = {
      schemaVersion: MACOS_CAPTURE_SCHEMA_VERSION,
      platform: 'macos',
      unit: 'pt',
      status: 'ok',
      capturedAt: '2027-01-01T00:00:00Z',
      permissions: { accessibility: true, screenRecording: true },
      request: {
        pid: 123,
        bundleId: 'com.example.app',
        windowId: 1,
        windowTitle: 'Settings',
        geometryOnly: true,
        screenshotOutPath: null,
        maxDepth: 16,
        maxNodes: 1000,
        timeoutMs: 5000,
        redactInputValues: true,
      },
      display: null,
      displays: [],
      window: {
        windowId: 1,
        pid: 123,
        bundleId: 'com.example.app',
        appName: 'App',
        title: 'Settings',
        role: 'AXWindow',
        subrole: null,
        isMain: true,
        isFocused: true,
        frameGlobalPt: winRect,
        frameLocalPt: winRect,
        visibleFrameGlobalPt: winRect,
        visibleFrameLocalPt: winRect,
        isClippedByDisplay: false,
        contentRectLocalPt: winRect,
        titlebarHeightPt: 28,
        toolbarHeightPt: 0,
        coordinateSpace: { globalOriginPt: { x: 0, y: 0 }, localOriginPt: { x: 0, y: 0 }, globalYAxis: 'down', scaleFactor: 2 },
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
      root: {
        id: 'w1',
        parentId: null,
        depth: 0,
        role: 'AXWindow',
        subrole: null,
        roleCategory: 'window',
        title: 'Settings',
        label: null,
        identifier: null,
        value: null,
        valueRedacted: false,
        enabled: true,
        focused: false,
        selected: null,
        frameGlobalPt: winRect,
        frameLocalPt: winRect,
        clippedLocalPt: winRect,
        isClippedByWindow: false,
        inTitlebar: false,
        inToolbar: false,
        inNavigation: false,
        children: [
          {
            id: 'pwd',
            parentId: 'w1',
            depth: 1,
            role: 'AXSecureTextField',
            subrole: null,
            roleCategory: 'field',
            title: 'Password',
            label: null,
            identifier: null,
            value: 'secret',
            valueRedacted: false,
            enabled: true,
            focused: true,
            selected: null,
            frameGlobalPt: makeBoxRect(20, 40, 220, 72),
            frameLocalPt: makeBoxRect(20, 40, 220, 72),
            clippedLocalPt: makeBoxRect(20, 40, 220, 72),
            typography: { fontSize: 13, fontWeight: 400 },
            isClippedByWindow: false,
            inTitlebar: false,
            inToolbar: false,
            inNavigation: false,
            children: [],
          },
          {
            id: 'splitter',
            parentId: 'w1',
            depth: 1,
            role: 'AXSplitter',
            subrole: null,
            roleCategory: 'other',
            title: null,
            label: null,
            identifier: null,
            value: null,
            valueRedacted: false,
            enabled: true,
            focused: false,
            selected: null,
            frameGlobalPt: makeBoxRect(240, 0, 246, 600),
            frameLocalPt: makeBoxRect(240, 0, 246, 600),
            clippedLocalPt: makeBoxRect(240, 0, 246, 600),
            isClippedByWindow: false,
            inTitlebar: false,
            inToolbar: false,
            inNavigation: false,
            children: [],
          },
          {
            id: 'btn',
            parentId: 'w1',
            depth: 1,
            role: 'AXButton',
            subrole: null,
            roleCategory: 'button',
            title: 'Apply',
            label: null,
            identifier: 'applyBtn',
            value: null,
            valueRedacted: false,
            enabled: true,
            focused: true,
            selected: null,
            frameGlobalPt: makeBoxRect(300, 100, 420, 136),
            frameLocalPt: makeBoxRect(300, 100, 420, 136),
            clippedLocalPt: makeBoxRect(300, 100, 420, 136),
            visualFrameLocalPt: makeBoxRect(300, 104, 420, 132),
            typography: { fontSize: 9, fontWeight: 500 },
            isClippedByWindow: false,
            inTitlebar: false,
            inToolbar: false,
            inNavigation: false,
            children: [],
          },
        ],
      },
      stats: {
        nodesVisited: 4,
        nodesEmitted: 4,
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
    };
    const res = adaptMacOSCaptureResponse(resp);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const btn = res.snapshot.atoms.find((a) => a.testId === 'applyBtn');
    expect(btn?.visualRect?.height).toBe(28);
    expect(btn?.isActiveElement).toBe(true);
    const splitter = res.snapshot.atoms.find((a) => a.tag === 'Splitter');
    expect(splitter?.isEdgeHandle).toBe(true);
    expect(res.snapshot.pageMeta?.separatorRects?.length).toBeGreaterThanOrEqual(1);
    expect(res.snapshot.typographySamples?.some((s) => s.atomId === 'macos-pwd')).toBe(false);
    expect(res.snapshot.typographySamples?.some((s) => s.atomId === 'macos-btn' && s.fontSize === 9)).toBe(true);
  });

  it('unlocks --advisories craft for mobile and macos CLI parsing', async () => {
    const mobile = await parseCliScanArgs('mobile', ['--platform', 'android', '--tree', 'a.xml', '--advisories', 'craft'], {});
    expect(mobile.explicitWebOnlyExtendedFlagsUsed).toBe(false);
    expect(mobile.analyzerOptions?.advisories).toBe('craft');
    const mac = await parseCliScanArgs('macos', ['--tree', 'm.json', '--advisories', 'craft'], {});
    expect(mac.explicitWebOnlyExtendedFlagsUsed).toBe(false);
    expect(mac.analyzerOptions?.advisories).toBe('craft');
  });
});

describe('PR 2 — Module B & C: L1 native minimums + 4-tier control visual height detection', () => {
  it('emits L1 native minimum readable font-size hints on ios/android/macos', () => {
    const ios = analyzeAtomsAndOptical({
      platform: 'ios',
      unit: 'pt',
      viewport: { width: 393, height: 852 },
      atoms: [],
      typographySamples: [makeTypoSample('s1', { unit: 'pt', fontSize: 10, role: 'caption-meta' })],
      analyzerOptions: { guidelines: 'auto' },
    });
    expect(ios.guidelines?.state).toBe('measured');
    expect(ios.guidelines?.items.some((i) => i.id === 'ios-hig-typography-minimum')).toBe(true);

    const android = analyzeAtomsAndOptical({
      platform: 'android',
      unit: 'dp',
      viewport: { width: 390, height: 844 },
      atoms: [],
      typographySamples: [makeTypoSample('s2', { unit: 'dp', fontSize: 10, role: 'caption-meta' })],
      analyzerOptions: { guidelines: 'auto' },
    });
    expect(android.guidelines?.items.some((i) => i.id === 'material3-typography-minimum')).toBe(true);

    const mac = analyzeAtomsAndOptical({
      platform: 'macos',
      unit: 'pt',
      viewport: { width: 1200, height: 800 },
      atoms: [],
      typographySamples: [makeTypoSample('s3', { unit: 'pt', fontSize: 10.5, label: '邮件标题', script: 'cjk', role: 'caption-meta' })],
      analyzerOptions: { guidelines: 'auto' },
    });
    expect(mac.guidelines?.items.some((i) => i.id === 'macos-hig-typography-minimum')).toBe(true);
  });

  it('triggers L1 + L3 + L2 for bloated 50dp/15sp inline control and exempts full-width 48dp CTA', () => {
    expect(getPlatformCompactHeightMax('android')).toBe(44);
    expect(evaluateInlineControlBloat({ platform: 'android', visualHeight: 50, fontSize: 15, hasDistinctSurface: true }).bloated).toBe(true);
    expect(isFullWidthPrimaryCtaAtom(makeAtom('cta', { rect: makeBoxRect(16, 600, 374, 648) }), 390)).toBe(true);

    const spec = parseLayoutSpec({
      version: 2,
      conventions: {
        controlHeights: [{ id: 'compact-select', platform: 'android', role: 'select', maxVisualHeight: 40, unit: 'dp' }],
      },
    });
    const bloatedAtom = makeAtom('dd1', { controlTag: 'select', rect: makeBoxRect(220, 100, 360, 150), hasDistinctSurface: true });
    const ctaAtom = makeAtom('cta', { rect: makeBoxRect(16, 600, 374, 648), hasDistinctSurface: true });
    const analysis = analyzeAtomsAndOptical({
      platform: 'android',
      unit: 'dp',
      viewport: { width: 390, height: 844 },
      atoms: [bloatedAtom, ctaAtom],
      typographySamples: [
        makeTypoSample('dd1', { role: 'button-solid', fontSize: 15, rect: bloatedAtom.rect }),
        makeTypoSample('cta', { role: 'button-solid', fontSize: 15, rect: ctaAtom.rect }),
      ],
      analyzerOptions: { guidelines: 'auto', advisories: 'craft', layoutSpec: spec },
    });
    expect(analysis.guidelines?.items.some((i) => i.id === 'inline-control-visual-height-range')).toBe(true);
    expect(analysis.specViolations?.some((v) => v.ruleId === 'compact-select' && 'delta' in v && v.delta === 10)).toBe(true);
    expect(
      analysis.advisories?.state === 'measured' &&
        analysis.advisories.items.some((i) => 'id' in i && i.id === 'control-font-proportion-imbalance'),
    ).toBe(true);

    // Passing L2 controlHeight proof exempts L3
    const passingAtom = makeAtom('dd1', { controlTag: 'select', rect: makeBoxRect(220, 100, 360, 136), hasDistinctSurface: true });
    const passAnalysis = analyzeAtomsAndOptical({
      platform: 'android',
      unit: 'dp',
      viewport: { width: 390, height: 844 },
      atoms: [passingAtom],
      typographySamples: [makeTypoSample('dd1', { role: 'button-solid', fontSize: 11, rect: passingAtom.rect })],
      analyzerOptions: { advisories: 'craft', layoutSpec: spec },
    });
    expect(passAnalysis.specViolations?.length ?? 0).toBe(0);
    expect(
      passAnalysis.advisories?.state === 'measured' &&
        passAnalysis.advisories.items.some((i) => 'id' in i && i.id === 'control-font-proportion-imbalance'),
    ).toBe(false);
  });

  it('flags L0 column-control-height-inconsistent for 3x36+1x48 and 2x36+1x48, skips mixed Switch+select', () => {
    const mk = (id: string, top: number, h: number, tag = 'select', parent = 'card1') =>
      makeAtom(id, {
        controlTag: tag,
        directParentId: parent,
        hasDistinctSurface: true,
        rect: makeBoxRect(240, top, 360, top + h),
      });
    const before = analyzeAtomsAndOptical({
      platform: 'android',
      unit: 'dp',
      viewport: { width: 390, height: 844 },
      atoms: [mk('a', 100, 36), mk('b', 160, 36), mk('c', 220, 36), mk('d', 280, 48)],
    });
    expect(before.findings.some((f) => f.rule === 'column-control-height-inconsistent' && f.subject.id === 'd' && f.deltaPx === 12)).toBe(true);

    const n3 = analyzeAtomsAndOptical({
      platform: 'android',
      unit: 'dp',
      viewport: { width: 390, height: 844 },
      atoms: [mk('a', 100, 36), mk('b', 160, 36), mk('c', 220, 48)],
    });
    expect(n3.findings.some((f) => f.rule === 'column-control-height-inconsistent' && f.subject.id === 'c')).toBe(true);

    const mixed = analyzeAtomsAndOptical({
      platform: 'android',
      unit: 'dp',
      viewport: { width: 390, height: 844 },
      atoms: [mk('a', 100, 36, 'select'), mk('b', 160, 36, 'select'), mk('c', 220, 48, 'switch')],
    });
    expect(mixed.findings.some((f) => f.rule === 'column-control-height-inconsistent')).toBe(false);

    const after = analyzeAtomsAndOptical({
      platform: 'android',
      unit: 'dp',
      viewport: { width: 390, height: 844 },
      atoms: [mk('a', 100, 36), mk('b', 160, 36), mk('c', 220, 36), mk('d', 280, 36)],
    });
    expect(after.findings.some((f) => f.rule === 'column-control-height-inconsistent')).toBe(false);
    const diff = diffScanFindings(
      [{ url: 'android://col', viewport: { id: 'a', label: 'A', width: 390, height: 844 }, platform: 'android', unit: 'dp', analysis: before } as never],
      [{ url: 'android://col', viewport: { id: 'a', label: 'A', width: 390, height: 844 }, platform: 'android', unit: 'dp', analysis: after } as never],
      { sameConfiguration: true },
    );
    expect(diff.some((c) => c.before?.rule === 'column-control-height-inconsistent')).toBe(true);
  });
});

describe('PR 2 — Module D: generic root-cause fixes for the 11 Lanyou native false positives', () => {
  it('prunes occluded earlier sibling button drawn beneath opaque later sibling (FP-1)', () => {
    const xml = `
      <hierarchy>
        <node class="android.widget.FrameLayout" bounds="[0,0][1080,200]">
          <node class="android.widget.Button" text="Delete" bounds="[800,20][1060,180]" />
          <node class="android.widget.LinearLayout" opaque="true" bounds="[0,0][1080,200]" />
        </node>
      </hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms.some((a) => a.text === 'Delete')).toBe(false);
  });

  it('exempts uniform zero-gap >= 3-item bottom nav from element-crowded while keeping 2-button crowded warn (FP-2)', () => {
    const nav3 = [0, 1, 2].map((i) =>
      makeAtom(`tab${i}`, {
        directParentId: 'nav',
        hasDistinctSurface: true,
        isFlushTabSegment: true,
        rect: makeBoxRect(i * 100, 760, (i + 1) * 100, 816),
      }),
    );
    const r3 = analyzeAtomsAndOptical({
      platform: 'android',
      unit: 'dp',
      viewport: { width: 300, height: 844 },
      atoms: nav3,
    });
    expect(r3.findings.some((f) => f.rule === 'element-crowded')).toBe(false);

    const pair2 = [
      makeAtom('b1', { directParentId: 'bar', hasDistinctSurface: true, rect: makeBoxRect(16, 200, 116, 240) }),
      makeAtom('b2', { directParentId: 'bar', hasDistinctSurface: true, rect: makeBoxRect(116, 200, 216, 240) }),
    ];
    const r2 = analyzeAtomsAndOptical({
      platform: 'android',
      unit: 'dp',
      viewport: { width: 390, height: 844 },
      atoms: pair2,
    });
    expect(r2.findings.some((f) => f.rule === 'element-crowded')).toBe(true);
  });

  it('exempts scrolled continuing content from bottom safe-area-violation while catching fixed bottom bar (FP-3)', () => {
    const res = analyzeAtomsAndOptical({
      platform: 'ios',
      unit: 'pt',
      viewport: { width: 393, height: 852 },
      snapshotSafeArea: { insets: { top: 47, bottom: 34 }, source: 'window-insets' },
      atoms: [
        makeAtom('scrollItem', { insideScrollWrapper: true, rect: makeBoxRect(16, 800, 377, 860), visibleRect: makeBoxRect(16, 800, 377, 840) }),
        makeAtom('fixedBtn', { insideScrollWrapper: false, rect: makeBoxRect(16, 825, 377, 850) }),
      ],
    });
    const safeViol = res.findings.filter((f) => f.rule === 'safe-area-violation');
    expect(safeViol.some((f) => f.subject.id === 'scrollItem')).toBe(false);
    expect(safeViol.some((f) => f.subject.id === 'fixedBtn')).toBe(true);
  });

  it('marks Android Switch/textless ImageButton as graphic, leading icon row, scrollable clip, and 1px divider (FP-5/6/7/8/9)', () => {
    const xml = `
      <hierarchy>
        <node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
          <node class="android.widget.Switch" text="Alerts" bounds="[60,100][210,190]" />
          <node class="android.widget.ImageButton" content-desc="Compose" bounds="[900,2000][1068,2168]" />
          <node class="android.view.View" bounds="[300,100][303,200]" />
          <node class="android.view.View" scrollable="true" bounds="[0,300][1080,900]">
            <node class="android.widget.Button" text="Outside" bounds="[60,950][300,1090]" />
          </node>
          <node class="android.widget.LinearLayout" clickable="true" bounds="[60,400][600,520]">
            <node class="android.widget.ImageView" bounds="[60,430][120,490]" />
            <node class="android.widget.TextView" text="Inbox" bounds="[140,420][400,500]" />
          </node>
        </node>
      </hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms.find((a) => a.controlTag === 'switch')?.isGraphicControl).toBe(true);
    expect(parsed.atoms.find((a) => a.text === 'Compose')?.isGraphicControl).toBe(true);
    expect(parsed.atoms.find((a) => a.text === 'Compose')?.isPillCandidate).toBeUndefined();
    expect(parsed.atoms.some((a) => a.text === 'Outside')).toBe(false);
    expect(parsed.pageMeta?.separatorRects?.length).toBeGreaterThanOrEqual(1);
    expect(parsed.atoms.find((a) => a.text === 'Inbox')?.hasLeadingIcon).toBe(true);
  });

  it('skips AXSplitter and half-clipped scroll row in macos-pointer-target-size (FP-10)', () => {
    const res = evaluateTargets(
      GUIDELINE_CATALOG['macos-pointer-target-size'],
      [
        makeAtom('split', { tag: 'AXSplitter', isEdgeHandle: true, rect: makeBoxRect(240, 0, 246, 600) }),
        makeAtom('clippedRow', { rect: makeBoxRect(10, 592, 200, 624), visibleRect: makeBoxRect(10, 592, 200, 600) }),
        makeAtom('realSmall', { rect: makeBoxRect(300, 100, 314, 114) }),
      ],
      makeBoxRect(0, 0, 800, 600),
      'en',
    );
    expect(res.items?.map((i) => i.atomIds[0])).toEqual(['realSmall']);
  });

  it('uses visualRect for surfaceless 48x48dp hit wrappers in viewport-margin-asymmetry (FP-11)', () => {
    const res = analyzeAtomsAndOptical({
      platform: 'android',
      unit: 'dp',
      viewport: { width: 390, height: 844 },
      atoms: [
        makeAtom('iconLeft', {
          controlTag: 'icon-button',
          hasDistinctSurface: false,
          rect: makeBoxRect(4, 100, 52, 148),
          visualRect: makeBoxRect(16, 112, 40, 136),
        }),
        makeAtom('cardRight', {
          kind: 'card',
          subKind: 'card',
          hasDistinctSurface: true,
          rect: makeBoxRect(80, 100, 374, 160),
        }),
      ],
    });
    expect(res.findings.some((f) => f.rule === 'viewport-margin-asymmetry')).toBe(false);
  });
});
