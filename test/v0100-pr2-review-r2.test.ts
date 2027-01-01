import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../src/adapters/ios/extract.js';
import { parseMacOSCaptureResponse } from '../src/adapters/macos/protocol/parse.js';
import { MACOS_CAPTURE_SCHEMA_VERSION } from '../src/adapters/macos/types.js';
import {
  findOccludedSiblingIndices,
  parseNativeColorRgb,
  parseNativeTypographyObject,
} from '../src/adapters/native-typography.js';
import { evaluateTypographyCraftAdvisories } from '../src/core/advisories/craft-typography.js';
import { makeBoxRect } from '../src/core/geometry.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { evaluateTokensV2 } from '../src/core/tokens/v2/evaluate.js';
import { parseLayoutSpec } from '../src/core/tokens/v2/validate.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { ProbeVerdict } from '../src/core/types/l0/extensions.js';
import type { ScanView } from '../src/core/types/scan.js';
import type { TypographySample } from '../src/core/types/typography.js';
import { diffSlotFindings } from '../src/report/diff-core.js';
import { verifySameColumnGroupProof } from '../src/report/diff-helpers.js';
import { analyzeCaptureSnapshot } from '../src/runtime/node-pipeline.js';

function makeAtom(id: string, overrides: Partial<VisualAtom> = {}): VisualAtom {
  const rect = overrides.rect ?? makeBoxRect(240, 100, 360, 136);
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

describe('PR 2 Round-2 Blind-Review Fixes (8 Blockers)', () => {
  it('#1 rejects getter and inherited indices inside textColorRgb arrays (iOS/macOS)', () => {
    let getterHits = 0;
    const arr = [10, 20];
    Object.defineProperty(arr, '2', {
      enumerable: true,
      get() {
        getterHits++;
        return 30;
      },
    });
    expect(parseNativeColorRgb(arr)).toBeUndefined();
    expect(getterHits).toBe(0);

    const sparse = [, 20, 30];
    Object.setPrototypeOf(sparse, Object.assign([], { 0: 10 }));
    expect(parseNativeColorRgb(sparse)).toBeUndefined();

    expect(parseNativeTypographyObject({ fontSize: 14, textColorRgb: arr })?.textColorRgb).toBeUndefined();
    expect(getterHits).toBe(0);

    const winRect = makeBoxRect(0, 0, 800, 600);
    const parsed = parseMacOSCaptureResponse({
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
        windowTitle: 'T',
        geometryOnly: true,
        screenshotOutPath: null,
        maxDepth: 16,
        maxNodes: 100,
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
        title: 'T',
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
        title: 'T',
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
            typography: { fontSize: 14, textColorRgb: arr },
            isClippedByWindow: false,
            inTitlebar: false,
            inToolbar: false,
            inNavigation: false,
            children: [],
          },
        ],
      },
      stats: {
        nodesVisited: 2,
        nodesEmitted: 2,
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
    });
    expect(parsed.root?.children[0].typography?.textColorRgb).toBeUndefined();
    expect(getterHits).toBe(0);
  });

  it('#2 respects Android drawing-order/alpha and rejects inherited visual-bounds/opaque attrs', () => {
    // Later sibling with LOWER drawing-order or alpha < 1 must NOT occlude earlier higher drawing-order sibling
    const xml = `
      <hierarchy>
        <node class="android.widget.FrameLayout" bounds="[0,0][1080,600]">
          <node class="android.widget.Button" text="TopOrder" drawing-order="5" bounds="[0,0][300,150]" />
          <node class="android.widget.View" opaque="true" drawing-order="1" bounds="[0,0][300,150]" />
          <node class="android.widget.Button" text="AlphaVictim" drawing-order="2" bounds="[400,0][700,150]" />
          <node class="android.widget.View" opaque="true" alpha="0.5" drawing-order="9" bounds="[400,0][700,150]" />
        </node>
      </hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    expect(parsed.atoms.some((a) => a.text === 'TopOrder')).toBe(true);
    expect(parsed.atoms.some((a) => a.text === 'AlphaVictim')).toBe(true);
  });

  it('#3 spatial-indexed occlusion stays fast on 2,400 same-Y items and ignores 32 remote-X occluders', () => {
    // 32 remote-X opaque siblings + 1 real full-covering occluder -> target idx 0 MUST still be pruned
    const siblings = [
      { rect: makeBoxRect(0, 0, 100, 100), opaque: false, visible: true, drawOrder: 0 },
      ...Array.from({ length: 32 }, (_, i) => ({
        rect: makeBoxRect(500 + i * 120, 0, 600 + i * 120, 100),
        opaque: true,
        visible: true,
        drawOrder: i + 1,
      })),
      { rect: makeBoxRect(0, 0, 100, 100), opaque: true, visible: true, drawOrder: 99 },
    ];
    expect(findOccludedSiblingIndices(siblings).has(0)).toBe(true);

    // 2,400 same-Y non-overlapping items (1,200 opaque + 1,200 plain) must run well under 80ms
    const sameY = Array.from({ length: 2400 }, (_, i) => ({
      rect: makeBoxRect(i * 10, 0, i * 10 + 8, 50),
      opaque: i < 1200,
      visible: true,
      drawOrder: i,
    }));
    const start = performance.now();
    const res = findOccludedSiblingIndices(sameY);
    expect(performance.now() - start).toBeLessThan(80);
    expect(res.size).toBe(0);
  });

  it('#4 distinguishes ephemeral form-N reorder+move (unverified) from reorder+real-fix (resolved)', () => {
    expect(
      verifySameColumnGroupProof({
        beforeContainer: 'r1||form-1',
        afterContainer: 'r1||form-1',
        afterAnchorContainer: 'r1||form-2',
      }),
    ).toBe(false);
    expect(
      verifySameColumnGroupProof({
        beforeContainer: 'r1||form-1',
        afterContainer: 'r1||form-2',
        afterAnchorContainer: 'r1||form-2',
      }),
    ).toBe(true);
    expect(
      verifySameColumnGroupProof({
        beforeContainer: 'r1||form#billing',
        afterContainer: 'r1||form#billing',
      }),
    ).toBe(true);
    expect(
      verifySameColumnGroupProof({
        beforeContainer: 'r1||form#billing',
        afterContainer: 'r1||form#shipping',
      }),
    ).toBe(false);
  });

  it('#5 node-pipeline emits probeVerdicts without typographySamples for 48->36 resolved diff', async () => {
    const mk = (id: string, top: number, h: number) =>
      makeAtom(id, { controlTag: 'select', formId: 'form#settings', hasDistinctSurface: true, rect: makeBoxRect(240, top, 360, top + h) });

    const beforeView = await analyzeCaptureSnapshot({
      platform: 'android',
      unit: 'dp',
      scaleFactor: 3,
      target: 'android://settings',
      title: 'Settings',
      viewport: { id: 'a', label: 'A', width: 390, height: 844 },
      atoms: [mk('a', 100, 36), mk('b', 160, 36), mk('c', 220, 48)],
    });
    const afterView = await analyzeCaptureSnapshot({
      platform: 'android',
      unit: 'dp',
      scaleFactor: 3,
      target: 'android://settings',
      title: 'Settings',
      viewport: { id: 'a', label: 'A', width: 390, height: 844 },
      atoms: [mk('a', 100, 36), mk('b', 160, 36), mk('c', 220, 36)],
    });
    expect(beforeView.probeVerdicts?.some((v) => v.rule === 'column-control-height-inconsistent' && v.state === 'failed')).toBe(true);
    expect(afterView.probeVerdicts?.some((v) => v.rule === 'column-control-height-inconsistent' && v.state === 'passed')).toBe(true);

    const diff = diffSlotFindings({
      left: [beforeView as ScanView],
      right: [afterView as ScanView],
      slotComparable: true,
      includeReason: true,
      sortFindingKeys: false,
    });
    expect(diff.find((c) => c.before?.rule === 'column-control-height-inconsistent')?.status).toBe('resolved');
  });

  it('#6 uses structured atom tag instead of selector substring for textarea exemption', () => {
    const inputAtom = makeAtom('inp', {
      tag: 'input',
      subKind: 'field',
      selector: '#textarea',
      hasDistinctSurface: true,
      rect: makeBoxRect(20, 100, 240, 150),
    });
    const textareaAtom = makeAtom('ta', {
      tag: 'textarea',
      subKind: 'field',
      selector: '#notes',
      hasDistinctSurface: true,
      rect: makeBoxRect(20, 200, 240, 320),
    });
    const samples: TypographySample[] = [
      {
        sampleId: 's1',
        atomId: 'inp',
        source: 'css-computed',
        unit: 'px',
        fontSize: 15,
        rect: inputAtom.rect,
        selector: '#textarea',
        label: 'Input named textarea',
        role: 'field-value',
        script: 'latin',
        hasDistinctSurface: true,
      },
      {
        sampleId: 's2',
        atomId: 'ta',
        source: 'css-computed',
        unit: 'px',
        fontSize: 14,
        rect: textareaAtom.rect,
        selector: '#notes',
        label: 'Notes textarea',
        role: 'field-value',
        script: 'latin',
        hasDistinctSurface: true,
      },
    ];
    const res = evaluateTypographyCraftAdvisories({
      samples,
      retainedAtoms: [inputAtom, textareaAtom],
      platform: 'web',
      viewportWidth: 390,
      lang: 'en',
    });
    const item = res.items.find((i) => i.id === 'control-font-proportion-imbalance');
    expect(item?.atomIds).toEqual(['inp']);
  });

  it('#7 maps Android Spinner (50dp) to select controlHeights maxVisualHeight:40', () => {
    const xml = `
      <hierarchy>
        <node class="android.widget.FrameLayout" bounds="[0,0][1080,2400]">
          <node class="android.widget.Spinner" resource-id="pkg:id/interval" text="5 min" bounds="[600,300][1020,450]" />
          <node class="android.widget.Button" resource-id="pkg:id/save" text="Save" bounds="[48,600][400,750]" />
          <node class="android.widget.EditText" resource-id="pkg:id/name" text="Alice" bounds="[48,800][800,950]" />
        </node>
      </hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
    const spec = parseLayoutSpec({
      version: 2,
      conventions: {
        controlHeights: [{ id: 'sel-max-40', platform: 'android', role: 'select', maxVisualHeight: 40, unit: 'dp' }],
      },
    });
    const evalRes = evaluateTokensV2({
      spec,
      platform: 'android',
      unit: 'dp',
      viewportWidth: 360,
      viewKey: 'v1',
      scopeId: 's1',
      retainedAtoms: parsed.atoms,
    });
    expect(evalRes.violations).toHaveLength(1);
    expect(evalRes.violations[0].atomIds[0]).toBe(parsed.atoms.find((a) => a.testId === 'pkg:id/interval')?.id);
  });

  it('#8 keeps iOS visualFrame-only atom and TypographySample hasDistinctSurface identical', () => {
    const tree = {
      type: 'Application',
      frame: { x: 0, y: 0, width: 393, height: 852 },
      children: [
        {
          type: 'Button',
          label: 'Filter',
          frame: { x: 16, y: 200, width: 120, height: 50 },
          visualFrame: { x: 16, y: 200, width: 120, height: 50 },
          typography: { fontSize: 14, fontWeight: 500 },
        },
      ],
    };
    const parsed = parseIosAccessibilityTree(tree);
    const atom = parsed.atoms[0];
    const sample = parsed.typographySamples?.[0];
    expect(atom?.hasDistinctSurface).toBeUndefined();
    expect(sample?.hasDistinctSurface).toBe(atom?.hasDistinctSurface);

    const analysis = analyzeAtomsAndOptical({
      platform: 'ios',
      unit: 'pt',
      viewport: { width: 393, height: 852 },
      atoms: parsed.atoms,
      typographySamples: parsed.typographySamples,
      analyzerOptions: { guidelines: 'auto', advisories: 'craft' },
    });
    const l1Hit = analysis.guidelines?.items.some((i) => i.id === 'inline-control-visual-height-range') ?? false;
    const l3Hit =
      analysis.advisories?.state === 'measured' &&
      analysis.advisories.items.some((i) => 'id' in i && i.id === 'control-font-proportion-imbalance');
    expect(l1Hit).toBe(l3Hit);
  });
});
