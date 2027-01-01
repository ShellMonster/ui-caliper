import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../src/adapters/ios/extract.js';
import { normalizeIosInput } from '../src/adapters/ios/json.js';
import { adaptMacOSCaptureResponse } from '../src/adapters/macos/mapper/snapshot.js';
import { parseMacOSCaptureResponse } from '../src/adapters/macos/protocol/parse.js';
import { MACOS_CAPTURE_SCHEMA_VERSION } from '../src/adapters/macos/types.js';
import {
  findOccludedSiblingIndices,
  isExplicitlyOpaqueNativeColor,
  parseAndroidTypographyAttrs,
  parseNativeTypographyObject,
  parseNativeVisualBoundsObject,
} from '../src/adapters/native-typography.js';
import { evaluateTypographyCraftAdvisories } from '../src/core/advisories/craft-typography.js';
import { resolveEffectiveVisualHeight } from '../src/core/control-visual-metrics.js';
import { makeBoxRect } from '../src/core/geometry.js';
import { GUIDELINE_CATALOG } from '../src/core/guideline-catalog.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { formatOverlayFindingBadge } from '../src/core/rails/overlay-dto.js';
import { evaluateColumnControlHeightInconsistent } from '../src/core/rules/typography/column-height.js';
import { evaluateTargets } from '../src/core/target-guidelines.js';
import { evaluateTokensV2 } from '../src/core/tokens/v2/evaluate.js';
import { parseLayoutSpec } from '../src/core/tokens/v2/validate.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { ProbeVerdict } from '../src/core/types/l0/extensions.js';
import type { ScanView } from '../src/core/types/scan.js';
import type { TypographySample } from '../src/core/types/typography.js';
import { diffSlotFindings } from '../src/report/diff-core.js';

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

function makeMacResponse(children: unknown[]) {
  const winRect = makeBoxRect(0, 0, 800, 600);
  return {
    schemaVersion: MACOS_CAPTURE_SCHEMA_VERSION,
    platform: 'macos',
    unit: 'pt',
    status: 'ok',
    capturedAt: '2027-01-01T00:00:00Z',
    permissions: { accessibility: true, screenRecording: true },
    request: {
      pid: 1,
      bundleId: 'com.example.app',
      windowId: 1,
      windowTitle: 'Test',
      geometryOnly: true,
      screenshotOutPath: null,
      maxDepth: 16,
      maxNodes: 2000,
      timeoutMs: 5000,
      redactInputValues: true,
    },
    display: null,
    displays: [],
    window: {
      windowId: 1,
      pid: 1,
      bundleId: 'com.example.app',
      appName: 'App',
      title: 'Test',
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
      coordinateSpace: {
        globalOriginPt: { x: 0, y: 0 },
        localOriginPt: { x: 0, y: 0 },
        globalYAxis: 'down',
        scaleFactor: 2,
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
    root: {
      id: 'w1',
      parentId: null,
      depth: 0,
      role: 'AXWindow',
      subrole: null,
      roleCategory: 'window',
      title: 'Test',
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
      children,
    },
    stats: {
      nodesVisited: children.length + 1,
      nodesEmitted: children.length + 1,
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
}

describe('PR 2 Blind-Review Fixes (15 Blockers)', () => {
  it('#1 rejects inherited props, getters, "10oops", and 1e308 overflow in native decoders', () => {
    const inherited = Object.create({ fontSize: 14 });
    expect(parseNativeTypographyObject(inherited)).toBeUndefined();

    let getterHits = 0;
    const withGetter: Record<string, unknown> = {};
    Object.defineProperty(withGetter, 'fontSize', {
      enumerable: true,
      get() {
        getterHits++;
        return 14;
      },
    });
    expect(parseNativeTypographyObject(withGetter)).toBeUndefined();
    expect(getterHits).toBe(0);

    expect(parseNativeTypographyObject({ fontSize: '10oops' })).toBeUndefined();
    expect(parseAndroidTypographyAttrs({ 'font-size': '10oops' }, 3)).toBeUndefined();
    expect(parseNativeVisualBoundsObject({ x: 0, y: 0, width: 1e308, height: 40 })).toBeUndefined();
    expect(parseNativeVisualBoundsObject({ x: '10oops', y: 0, width: 40, height: 40 })).toBeUndefined();

    // iOS JSON ignores inherited / getter typography & visualFrame
    const proto = { typography: { fontSize: 12 }, isOpaque: true };
    const iosNode = Object.assign(Object.create(proto), {
      type: 'Button',
      label: 'Tap',
      rect: { x: 10, y: 10, width: 80, height: 44 },
    });
    Object.defineProperty(iosNode, 'visualFrame', {
      enumerable: true,
      get() {
        getterHits++;
        return { x: 10, y: 14, width: 80, height: 36 };
      },
    });
    const norm = normalizeIosInput({ type: 'Application', rect: { x: 0, y: 0, width: 393, height: 852 }, children: [iosNode] });
    expect(norm.roots[0].children[0].typography).toBeUndefined();
    expect(norm.roots[0].children[0].visualFrame).toBeUndefined();
    expect(norm.roots[0].children[0].isOpaque).toBeUndefined();
    expect(getterHits).toBe(0);

    // macOS protocol rejects getter typography
    const macBtn: Record<string, unknown> = {
      id: 'b1',
      parentId: 'w1',
      depth: 1,
      role: 'AXButton',
      subrole: null,
      roleCategory: 'button',
      title: 'Ok',
      label: null,
      identifier: null,
      value: null,
      valueRedacted: false,
      enabled: true,
      focused: false,
      selected: null,
      frameGlobalPt: makeBoxRect(10, 10, 90, 46),
      frameLocalPt: makeBoxRect(10, 10, 90, 46),
      clippedLocalPt: makeBoxRect(10, 10, 90, 46),
      isClippedByWindow: false,
      inTitlebar: false,
      inToolbar: false,
      inNavigation: false,
      children: [],
    };
    Object.defineProperty(macBtn, 'typography', {
      enumerable: true,
      get() {
        getterHits++;
        return { fontSize: 13 };
      },
    });
    const parsedMac = parseMacOSCaptureResponse(makeMacResponse([macBtn]));
    expect(parsedMac.root?.children[0].typography).toBeUndefined();
    expect(getterHits).toBe(0);
  });

  it('#2 ignores 350-digit visual-bounds gracefully without throwing', () => {
    const huge = '9'.repeat(350);
    const xml = `<hierarchy><node class="android.widget.Button" text="Safe" bounds="[48,100][300,244]" visual-bounds="[0,0][${huge},200]" /></hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms).toHaveLength(1);
    expect(parsed.atoms[0].visualRect).toBeUndefined();
  });

  it('#3 routes 513 AXStaticText nodes strictly to typographySamples (0 VisualAtom pollution)', () => {
    const texts = Array.from({ length: 513 }, (_, i) => ({
      id: `t${i}`,
      parentId: 'w1',
      depth: 1,
      role: 'AXStaticText',
      subrole: null,
      roleCategory: 'text',
      title: `Line ${i}`,
      label: null,
      identifier: null,
      value: null,
      valueRedacted: false,
      enabled: true,
      focused: false,
      selected: null,
      frameGlobalPt: makeBoxRect(20, 20 + i, 300, 36 + i),
      frameLocalPt: makeBoxRect(20, 20 + i, 300, 36 + i),
      clippedLocalPt: makeBoxRect(20, 20 + i, 300, 36 + i),
      typography: { fontSize: 13, fontWeight: 400 },
      isClippedByWindow: false,
      inTitlebar: false,
      inToolbar: false,
      inNavigation: false,
      children: [],
    }));
    const adapted = adaptMacOSCaptureResponse(makeMacResponse(texts));
    expect(adapted.ok).toBe(true);
    if (!adapted.ok) return;
    expect(adapted.snapshot.atoms).toHaveLength(0);
    expect(adapted.snapshot.typographySamples?.length).toBe(512);
    expect(adapted.snapshot.typographyTruncated).toBe(true);
  });

  it('#4 preserves unclipped hitRect on AXRow (32pt -> 8pt visible) to skip macos-pointer-target-size', () => {
    const listNode = {
      id: 'list1',
      parentId: 'w1',
      depth: 1,
      role: 'AXList',
      subrole: null,
      roleCategory: 'list',
      title: null,
      label: null,
      identifier: null,
      value: null,
      valueRedacted: false,
      enabled: true,
      focused: false,
      selected: null,
      frameGlobalPt: makeBoxRect(0, 0, 400, 600),
      frameLocalPt: makeBoxRect(0, 0, 400, 600),
      clippedLocalPt: makeBoxRect(0, 0, 400, 600),
      isClippedByWindow: false,
      inTitlebar: false,
      inToolbar: false,
      inNavigation: false,
      children: [
        {
          id: 'row1',
          parentId: 'list1',
          depth: 2,
          role: 'AXRow',
          subrole: null,
          roleCategory: 'container',
          title: 'Clipped row',
          label: null,
          identifier: 'row1',
          value: null,
          valueRedacted: false,
          enabled: true,
          focused: false,
          selected: null,
          frameGlobalPt: makeBoxRect(0, 592, 400, 624),
          frameLocalPt: makeBoxRect(0, 592, 400, 624),
          clippedLocalPt: makeBoxRect(0, 592, 400, 600),
          isClippedByWindow: true,
          inTitlebar: false,
          inToolbar: false,
          inNavigation: false,
          children: [],
        },
        {
          id: 'smallBtn',
          parentId: 'list1',
          depth: 2,
          role: 'AXButton',
          subrole: null,
          roleCategory: 'button',
          title: 'X',
          label: null,
          identifier: 'smallBtn',
          value: null,
          valueRedacted: false,
          enabled: true,
          focused: false,
          selected: null,
          frameGlobalPt: makeBoxRect(10, 10, 24, 24),
          frameLocalPt: makeBoxRect(10, 10, 24, 24),
          clippedLocalPt: makeBoxRect(10, 10, 24, 24),
          isClippedByWindow: false,
          inTitlebar: false,
          inToolbar: false,
          inNavigation: false,
          children: [],
        },
      ],
    };
    const adapted = adaptMacOSCaptureResponse(makeMacResponse([listNode]));
    expect(adapted.ok).toBe(true);
    if (!adapted.ok) return;
    const row = adapted.snapshot.atoms.find((a) => a.testId === 'row1');
    expect(row?.hitRect?.height).toBe(32);
    expect(row?.visibleRect?.height).toBe(8);
    const evalRes = evaluateTargets(
      GUIDELINE_CATALOG['macos-pointer-target-size'],
      adapted.snapshot.atoms,
      makeBoxRect(0, 0, 800, 600),
      'en',
    );
    expect(evalRes.items?.map((i) => ('selectors' in i ? i.selectors[0] : ''))).toEqual(['AXButton#smallBtn']);
  });

  it('#5 keeps explicit visual-bounds for viewport-margin-asymmetry & collects 3x 1px divider', () => {
    const xml = `
      <hierarchy>
        <node class="android.widget.FrameLayout" bounds="[0,0][1170,2532]">
          <node class="android.widget.Button" resource-id="pkg:id/leftIcon" text="Go"
                bounds="[12,300][156,444]" visual-bounds="[48,336][120,408]" />
          <node class="androidx.cardview.widget.CardView" resource-id="pkg:id/card"
                bounds="[240,300][1122,480]" />
          <node class="android.view.View" bounds="[200,300][201,390]" />
        </node>
      </hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.pageMeta?.separatorRects?.some((r) => r.width > 0 && r.width < 0.5)).toBe(true);
    const leftBtn = parsed.atoms.find((a) => a.testId === 'pkg:id/leftIcon');
    expect(leftBtn?.hasDistinctSurface).toBeUndefined();
    expect(leftBtn?.visualRect?.left).toBe(16);
    const res = analyzeAtomsAndOptical({
      platform: 'android',
      unit: 'dp',
      viewport: { width: 390, height: 844 },
      atoms: parsed.atoms,
    });
    expect(res.findings.some((f) => f.rule === 'viewport-margin-asymmetry')).toBe(false);
  });

  it('#6 does not prune 96%, translucent, invisible, or lower-draw-order siblings and stays linear on 1200 items', () => {
    expect(isExplicitlyOpaqueNativeColor('#80222222')).toBe(false);
    expect(isExplicitlyOpaqueNativeColor('#FF222222')).toBe(true);

    // 96% coverage, translucent, invisible, and lower draw-order must NOT prune
    const partial = findOccludedSiblingIndices([
      { rect: makeBoxRect(0, 0, 100, 100), opaque: false, visible: true },
      { rect: makeBoxRect(4, 0, 100, 100), opaque: true, visible: true },
    ]);
    expect(partial.size).toBe(0);

    const lowOrder = findOccludedSiblingIndices([
      { rect: makeBoxRect(0, 0, 100, 100), opaque: true, visible: true },
      { rect: makeBoxRect(0, 0, 100, 100), opaque: false, visible: true },
    ]);
    expect(lowOrder.size).toBe(0);

    const full = findOccludedSiblingIndices([
      { rect: makeBoxRect(0, 0, 100, 100), opaque: false, visible: true },
      { rect: makeBoxRect(0, 0, 100, 100), opaque: true, visible: true },
    ]);
    expect(full.has(0)).toBe(true);

    const xml = `
      <hierarchy>
        <node class="android.widget.FrameLayout" bounds="[0,0][1080,600]">
          <node class="android.widget.Button" text="Under" bounds="[0,0][300,150]" />
          <node class="android.widget.View" background-color="#80222222" bounds="[0,0][300,150]" />
          <node class="android.widget.View" visible-to-user="false" opaque="true" bounds="[0,0][300,150]" />
        </node>
      </hierarchy>`;
    expect(parseAndroidUiAutomatorXml(xml, { density: 3 }).atoms.some((a) => a.text === 'Under')).toBe(true);

    const start = performance.now();
    const dense = Array.from({ length: 1200 }, (_, i) => ({
      rect: makeBoxRect((i % 20) * 50, Math.floor(i / 20) * 40, (i % 20) * 50 + 48, Math.floor(i / 20) * 40 + 38),
      opaque: i % 2 === 1,
      visible: true,
    }));
    findOccludedSiblingIndices(dense);
    expect(performance.now() - start).toBeLessThan(80);
  });

  it('#7 flags unequal-gap x=16/116/258 while exempting real Android/iOS 7x6 zero-gap calendar grids', () => {
    const unequal = [16, 116, 258].map((x, i) =>
      makeAtom(`u${i}`, { directParentId: 'row', hasDistinctSurface: true, rect: makeBoxRect(x, 100, x + 100, 140) }),
    );
    const unequalRes = analyzeAtomsAndOptical({
      platform: 'android',
      unit: 'dp',
      viewport: { width: 420, height: 844 },
      atoms: unequal,
    });
    expect(unequalRes.findings.some((f) => f.rule === 'element-crowded')).toBe(true);

    const androidCells: string[] = [];
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 7; c++) {
        androidCells.push(
          `<node class="android.widget.Button" text="${r * 7 + c + 1}" bounds="[${c * 150},${300 + r * 150}][${(c + 1) * 150},${300 + (r + 1) * 150}]" />`,
        );
      }
    }
    const aXml = `<hierarchy><node class="android.widget.GridLayout" bounds="[0,0][1050,1500]">${androidCells.join('')}</node></hierarchy>`;
    const aParsed = parseAndroidUiAutomatorXml(aXml, { density: 3 });
    expect(aParsed.atoms.every((a) => Boolean(a.directParentId))).toBe(true);
    const aRes = analyzeAtomsAndOptical({ platform: 'android', unit: 'dp', viewport: { width: 350, height: 500 }, atoms: aParsed.atoms });
    expect(aRes.findings.filter((f) => f.rule === 'element-crowded')).toHaveLength(0);

    const iosChildren = [];
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 7; c++) {
        iosChildren.push({
          type: 'Button',
          label: `${r * 7 + c + 1}`,
          frame: { x: c * 50, y: 100 + r * 50, width: 50, height: 50 },
        });
      }
    }
    const iParsed = parseIosAccessibilityTree({ type: 'Group', frame: { x: 0, y: 0, width: 350, height: 500 }, children: iosChildren });
    expect(iParsed.atoms.every((a) => Boolean(a.directParentId))).toBe(true);
    const iRes = analyzeAtomsAndOptical({ platform: 'ios', unit: 'pt', viewport: { width: 350, height: 500 }, atoms: iParsed.atoms });
    expect(iRes.findings.filter((f) => f.rule === 'element-crowded')).toHaveLength(0);
  });

  it('#8 isolates column-height across missing parents and stays fast on 1200 dense controls', () => {
    const noParent = [
      makeAtom('a', { controlTag: 'select', hasDistinctSurface: true, rect: makeBoxRect(240, 100, 360, 136) }),
      makeAtom('b', { controlTag: 'select', hasDistinctSurface: true, rect: makeBoxRect(240, 160, 360, 196) }),
      makeAtom('c', { controlTag: 'select', hasDistinctSurface: true, rect: makeBoxRect(240, 220, 360, 268) }),
    ];
    expect(
      evaluateColumnControlHeightInconsistent({
        retainedAtoms: noParent,
        containerWidth: 390,
        unit: 'dp',
        lang: 'en',
        scopeId: 'doc:0',
      }),
    ).toHaveLength(0);

    const dense = Array.from({ length: 1200 }, (_, i) =>
      makeAtom(`d${i}`, {
        controlTag: 'select',
        directParentId: 'same',
        hasDistinctSurface: true,
        rect: makeBoxRect((i % 10) * 100, Math.floor(i / 10) * 50, (i % 10) * 100 + 80, Math.floor(i / 10) * 50 + 36),
      }),
    );
    const start = performance.now();
    evaluateColumnControlHeightInconsistent({
      retainedAtoms: dense,
      containerWidth: 1200,
      unit: 'dp',
      lang: 'en',
      scopeId: 'doc:0',
    });
    expect(performance.now() - start).toBeLessThan(80);
  });

  it('#9 rejects controlHeights role:"fake"', () => {
    expect(() =>
      parseLayoutSpec({
        version: 2,
        conventions: {
          controlHeights: [{ id: 'bad', platform: 'android', role: 'fake', maxVisualHeight: 40, unit: 'dp' }],
        },
      }),
    ).toThrow(/role/i);
  });

  it('#10 keeps normal buttons/inputs/CTAs out of select rules and revokes conflicting cross-rule proofs', () => {
    const btn = makeAtom('btn1', { controlTag: 'button', hasDistinctSurface: true, rect: makeBoxRect(20, 100, 140, 150) });
    const inp = makeAtom('inp1', { subKind: 'field', hasDistinctSurface: true, rect: makeBoxRect(20, 200, 240, 250) });
    const sel = makeAtom('sel1', { controlTag: 'select', hasDistinctSurface: true, rect: makeBoxRect(20, 300, 160, 350) });
    const spec = parseLayoutSpec({
      version: 2,
      conventions: {
        controlHeights: [
          { id: 'allow50', platform: 'android', role: 'select', allowedVisualHeights: [50], unit: 'dp' },
          { id: 'max40', platform: 'android', role: 'select', maxVisualHeight: 40, unit: 'dp' },
        ],
      },
    });
    const res = evaluateTokensV2({
      spec,
      platform: 'android',
      unit: 'dp',
      viewportWidth: 390,
      viewKey: 'v1',
      scopeId: 's1',
      retainedAtoms: [btn, inp, sel],
    });
    // Only sel1 matches select; btn1 & inp1 must NOT match
    expect(res.violations.map((v) => v.atomIds[0])).toEqual(['sel1']);
    // Because max40 violated sel1, allow50's PassedSpecProof must be revoked!
    expect(res.passedProofs.some((p) => p.fact === 'controlHeight' && p.atomIds.includes('sel1'))).toBe(false);

    // Same cross-rule invariant for fontSize
    const fSpec = parseLayoutSpec({
      version: 2,
      conventions: {
        typographyRoles: [
          { id: 'allow14', platform: 'android', role: 'button-solid', allowedFontSizes: [14], unit: 'dp' },
          { id: 'min16', platform: 'android', role: 'button-solid', minFontSize: 16, unit: 'dp' },
        ],
      },
    });
    const fRes = evaluateTokensV2({
      spec: fSpec,
      platform: 'android',
      unit: 'dp',
      viewportWidth: 390,
      viewKey: 'v1',
      scopeId: 's1',
      typographySamples: [
        {
          sampleId: 'ts1',
          atomId: 'btn1',
          source: 'native-bridge',
          unit: 'dp',
          fontSize: 14,
          rect: btn.rect,
          selector: '#btn1',
          label: 'Btn',
          role: 'button-solid',
          script: 'latin',
        },
      ],
    });
    expect(fRes.violations.some((v) => v.ruleId === 'min16')).toBe(true);
    expect(fRes.passedProofs.some((p) => p.fact === 'fontSize' && p.atomIds.includes('btn1'))).toBe(false);
  });

  it('#11 displays painted visual heights (36 vs 48) on column-control-height-inconsistent badge', () => {
    const anchor = makeAtom('a', { rect: makeBoxRect(240, 100, 360, 148), visualRect: makeBoxRect(240, 106, 360, 142) });
    const subject = makeAtom('s', { rect: makeBoxRect(240, 200, 360, 248), visualRect: makeBoxRect(240, 200, 360, 248) });
    expect(resolveEffectiveVisualHeight(anchor)).toBe(36);
    expect(resolveEffectiveVisualHeight(subject)).toBe(48);
    const badge = formatOverlayFindingBadge(
      {
        id: 'CH-1',
        rule: 'column-control-height-inconsistent',
        axis: 'size',
        severity: 'error',
        subject,
        anchor,
        deltaPx: 12,
        crossRegion: false,
        message: 'mismatch',
        evidence: { measurement: 'geometry', limitations: [] },
      },
      'dp',
    );
    expect(badge).toContain('H:36dp vs 48dp (+12dp)');
  });

  it('#12 & #13 retains column-height verdicts without typographySamples and marks cross-form moves unverified', () => {
    const mk = (id: string, top: number, h: number, formId: string) =>
      makeAtom(id, { controlTag: 'select', formId, hasDistinctSurface: true, rect: makeBoxRect(240, top, 360, top + h) });

    const beforeVerdicts: ProbeVerdict[] = [];
    const before = analyzeAtomsAndOptical({
      platform: 'android',
      unit: 'dp',
      viewport: { width: 390, height: 844 },
      atoms: [mk('a', 100, 36, 'formA'), mk('b', 160, 36, 'formA'), mk('c', 220, 48, 'formA')],
      probeVerdictsOut: beforeVerdicts,
    });
    expect(beforeVerdicts.some((v) => v.rule === 'column-control-height-inconsistent' && v.state === 'failed')).toBe(true);

    // Move unchanged 48dp control `c` into a DIFFERENT formB filled with 48dp peers -> must be `unverified`
    const movedVerdicts: ProbeVerdict[] = [];
    const moved = analyzeAtomsAndOptical({
      platform: 'android',
      unit: 'dp',
      viewport: { width: 390, height: 844 },
      atoms: [
        mk('a', 100, 36, 'formA'),
        mk('b', 160, 36, 'formA'),
        mk('x', 100, 48, 'formB'),
        mk('y', 160, 48, 'formB'),
        mk('c', 220, 48, 'formB'),
      ],
      probeVerdictsOut: movedVerdicts,
    });
    const mkView = (analysis: typeof before, probeVerdicts: ProbeVerdict[]): ScanView => ({
      url: 'android://col',
      title: 'Col',
      viewport: { id: 'a', label: 'A', width: 390, height: 844 },
      platform: 'android',
      unit: 'dp',
      scannedAt: '2027-01-01T00:00:00Z',
      analysis,
      probeVerdicts,
      provenance: {
        reportSchemaVersion: 2,
        detectorVersion: '0.9.2',
        configurationKey: 'cfg:default',
        planKey: 'plan:default',
        planned: 1,
        ordinal: 0,
        complete: true,
        key: {
          ordinal: 0,
          requested: 'android://col',
          effective: 'android://col',
          platform: 'android',
          profile: 'a',
          width: 390,
          height: 844,
          scheme: 'light',
          motion: 'no-preference',
          step: 0,
          fold: 0,
          scrollX: 0,
          scrollY: 0,
          layerPath: ['base'],
        },
        effectiveConfig: {
          coverageMode: 'standard',
          extendedChecks: false,
          opticalV2: false,
          checkPillOptical: false,
          exploreLayers: false,
          advisories: 'off',
          guidelines: 'off',
        },
      },
    } as unknown as ScanView);
    const diffMoved = diffSlotFindings({
      left: [mkView(before, beforeVerdicts)],
      right: [mkView(moved, movedVerdicts)],
      slotComparable: true,
      includeReason: true,
      sortFindingKeys: false,
    });
    const chChange = diffMoved.find((c) => c.before?.rule === 'column-control-height-inconsistent');
    expect(chChange?.status).toBe('unverified');
    expect(chChange?.reason).toBe('target-group-mismatch');

    // Fix `c` in the SAME formA from 48 -> 36 -> must be `resolved` (even without typographySamples!)
    const fixedVerdicts: ProbeVerdict[] = [];
    const fixed = analyzeAtomsAndOptical({
      platform: 'android',
      unit: 'dp',
      viewport: { width: 390, height: 844 },
      atoms: [mk('a', 100, 36, 'formA'), mk('b', 160, 36, 'formA'), mk('c', 220, 36, 'formA')],
      probeVerdictsOut: fixedVerdicts,
    });
    const diffFixed = diffSlotFindings({
      left: [mkView(before, beforeVerdicts)],
      right: [mkView(fixed, fixedVerdicts)],
      slotComparable: true,
      includeReason: true,
      sortFindingKeys: false,
    });
    expect(diffFixed.find((c) => c.before?.rule === 'column-control-height-inconsistent')?.status).toBe('resolved');
  });

  it('#14 skips inline-control-visual-height-range when no measured font size is available', () => {
    const noFont = analyzeAtomsAndOptical({
      platform: 'android',
      unit: 'dp',
      viewport: { width: 390, height: 844 },
      atoms: [makeAtom('dd', { controlTag: 'select', hasDistinctSurface: true, rect: makeBoxRect(200, 100, 360, 150) })],
      analyzerOptions: { guidelines: 'auto' },
    });
    expect(noFont.guidelines?.items.some((i) => i.id === 'inline-control-visual-height-range')).toBe(false);
  });

  it('#15 formats 50dp / 15sp units distinctly and exempts textarea without lineCount from inline bloat', () => {
    const samples: TypographySample[] = [
      {
        sampleId: 's1',
        atomId: 'dd1',
        source: 'native-bridge',
        unit: 'sp',
        fontSize: 15,
        rect: makeBoxRect(200, 100, 340, 150),
        selector: '#dd1',
        label: 'Dropdown',
        role: 'button-solid',
        script: 'latin',
        hasDistinctSurface: true,
      },
      {
        sampleId: 's2',
        atomId: 'ta1',
        source: 'css-computed',
        unit: 'px',
        fontSize: 14,
        rect: makeBoxRect(20, 200, 300, 320),
        selector: 'textarea#notes',
        label: 'Notes',
        role: 'field-value',
        script: 'latin',
        hasDistinctSurface: true,
      },
    ];
    const res = evaluateTypographyCraftAdvisories({
      samples,
      retainedAtoms: [makeAtom('ta1', { tag: 'textarea', subKind: 'field', rect: makeBoxRect(20, 200, 300, 320) })],
      platform: 'android',
      viewportWidth: 390,
      lang: 'en',
    });
    const item = res.items.find((i) => i.id === 'control-font-proportion-imbalance');
    expect(item?.message).toContain('50dp (hit 50dp) / 15sp');
    expect(item?.atomIds).toEqual(['dd1']);
  });
});
