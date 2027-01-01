import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  analyzeDarkSurfaceGlare,
  compareCrossStateViews,
  parseAndroidUiAutomatorXml,
  parseLayoutSpec,
  type BoxRect,
  type PixelImage,
  type ScanView,
  type TypographySample,
  type VisualAtom,
} from '../src/index.js';
import { resolveThemeTargetStableKey } from '../src/core/dynamic/theme-regression.js';
import { evaluateTokensV2 } from '../src/core/tokens/v2/evaluate.js';
import { handleDiff } from '../src/interfaces/mcp/diff/handle.js';
import { MCP_DIFF_TOOL_SCHEMA, parseMcpDiffParams } from '../src/interfaces/mcp/diff/schema.js';
import { McpInvalidParamsError } from '../src/interfaces/mcp/protocol.js';

function box(left: number, top: number, width: number, height: number): BoxRect {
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

function makeAtom(overrides: Partial<VisualAtom> & { id: string; rect: BoxRect }): VisualAtom {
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

function makePixelImage(width: number, height: number, fill: readonly [number, number, number, number]): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = fill[0];
    data[i * 4 + 1] = fill[1];
    data[i * 4 + 2] = fill[2];
    data[i * 4 + 3] = fill[3];
  }
  return { width, height, data };
}

function makeViewWithDecisions(
  decisions: Array<{
    atomId: string;
    kind: 'control' | 'heading' | 'card' | 'table';
    selector: string;
    testId?: string;
    label?: string;
    rect: BoxRect;
  }>,
  extraComparisons?: Record<string, unknown>,
): ScanView {
  const atoms: VisualAtom[] = decisions.map((d) => ({
    id: d.atomId,
    kind: d.kind,
    subKind: d.kind === 'control' ? 'button' : undefined,
    tag: d.kind === 'control' ? 'button' : 'div',
    label: d.label ?? d.atomId,
    selector: d.selector,
    ...(d.testId ? { testId: d.testId } : {}),
    regionId: 'main',
    ancestorAtomIds: [],
    rect: d.rect,
  }));
  const analysis = analyzeAtomsAndOptical({
    atoms,
    viewport: { width: 390, height: 844 },
    platform: 'web',
    unit: 'px',
    lang: 'en',
  });
  return {
    url: 'https://example.test/app',
    title: 'App',
    platform: 'web',
    unit: 'px',
    viewport: { id: 'm390', label: '390x844', width: 390, height: 844 },
    scannedAt: '2027-01-01T00:00:00.000Z',
    analysis: {
      ...analysis,
      ...(extraComparisons ? { comparisons: extraComparisons as never } : {}),
    },
  };
}

describe('PR 4 Blind-Review Adversarial Regressions (Items #1–#11)', () => {
  it('[#1] resolveThemeTargetStableKey returns identical keys whether domNodeId is present or absent', () => {
    const coldDarkAtom = { testId: 'confirm', selector: '#confirm' };
    const liveSwitchAtom = { testId: 'confirm', selector: '#confirm', domNodeId: 'id:confirm' };
    expect(resolveThemeTargetStableKey(coldDarkAtom)).toBe('testId:confirm');
    expect(resolveThemeTargetStableKey(liveSwitchAtom)).toBe('testId:confirm');

    const noTestIdCold = { selector: '#submit-btn' };
    const noTestIdLive = { selector: '#submit-btn', domNodeId: 'id:submit-btn' };
    expect(resolveThemeTargetStableKey(noTestIdCold)).toBe('sel:#submit-btn');
    expect(resolveThemeTargetStableKey(noTestIdLive)).toBe('sel:#submit-btn');
  });

  it('[#2] cross-state-diff marks duplicate testId controls ambiguous regardless of order, rejects anchors:[NaN]/getters, and validates offline themeSwitch', () => {
    const landmarks = [
      { atomId: 'H1', kind: 'heading' as const, selector: '#h1', rect: box(16, 16, 200, 28) },
      { atomId: 'C1', kind: 'card' as const, selector: '#c1', rect: box(16, 60, 358, 60) },
    ];
    const before = makeViewWithDecisions([
      ...landmarks,
      { atomId: 'B1', kind: 'control', selector: '#btn-1', testId: 't', rect: box(100, 200, 80, 36) },
    ]);
    const dupOrder1 = makeViewWithDecisions([
      ...landmarks,
      { atomId: 'B1', kind: 'control', selector: '#btn-1', testId: 't', rect: box(200, 140, 80, 36) },
      { atomId: 'B2', kind: 'control', selector: '#btn-2', testId: 't', rect: box(100, 200, 80, 36) },
    ]);
    const dupOrder2 = makeViewWithDecisions([
      ...landmarks,
      { atomId: 'B2', kind: 'control', selector: '#btn-2', testId: 't', rect: box(100, 200, 80, 36) },
      { atomId: 'B1', kind: 'control', selector: '#btn-1', testId: 't', rect: box(200, 140, 80, 36) },
    ]);

    const r1 = compareCrossStateViews(before, dupOrder1, { lang: 'en' });
    const r2 = compareCrossStateViews(before, dupOrder2, { lang: 'en' });
    expect(r1.anchorStability.ambiguousKeys).toContain('testId:t');
    expect(r1.anchorStability.drifts).toHaveLength(0);
    expect(r2.anchorStability.ambiguousKeys).toContain('testId:t');
    expect(r2.anchorStability.drifts).toHaveLength(0);

    // Reject anchors: [NaN] and getter/prototype injection
    expect(() =>
      compareCrossStateViews(before, dupOrder1, { anchors: [Number.NaN as unknown as string] }),
    ).toThrow(TypeError);

    let getterCalls = 0;
    const poisonedOpts = {};
    Object.defineProperty(poisonedOpts, 'lang', {
      enumerable: true,
      get() {
        getterCalls++;
        return 'en';
      },
    });
    expect(() => compareCrossStateViews(before, dupOrder1, poisonedOpts as never)).toThrow(TypeError);
    expect(getterCalls).toBe(0);

    // Reject malformed offline themeSwitch (both fake fields & empty `{}`) with RangeError
    const badFake = makeViewWithDecisions(landmarks, {
      themeSwitch: { regressions: 'fake', frozenSurfaces: 'x', affectsScore: true },
    });
    expect(() => compareCrossStateViews(before, badFake)).toThrow(RangeError);

    const badEmpty = makeViewWithDecisions(landmarks, { themeSwitch: {} });
    expect(() => compareCrossStateViews(before, badEmpty)).toThrow(RangeError);
  });

  it('[#3] MCP layout_probe_diff schema matches offline cross-state mode and executes zero getters on inherited/accessor args', async () => {
    expect(MCP_DIFF_TOOL_SCHEMA.inputSchema.required).toEqual(['beforeReportJsonPath']);
    expect(MCP_DIFF_TOOL_SCHEMA.inputSchema.oneOf).toHaveLength(2);

    // Inherited beforeReportJsonPath rejected with 0 getter calls
    let protoGetterCalls = 0;
    const proto = {};
    Object.defineProperty(proto, 'beforeReportJsonPath', {
      enumerable: true,
      get() {
        protoGetterCalls++;
        return '/tmp/before.json';
      },
    });
    const inheritedArgs = Object.create(proto);
    inheritedArgs.scan = { urls: ['http://127.0.0.1:4173/'] };
    expect(() => parseMcpDiffParams(inheritedArgs)).toThrow(McpInvalidParamsError);
    expect(protoGetterCalls).toBe(0);

    // Getter on scan.urls[0] rejected with 0 getter calls
    let urlGetterCalls = 0;
    const urlsArr: unknown[] = [];
    Object.defineProperty(urlsArr, '0', {
      enumerable: true,
      get() {
        urlGetterCalls++;
        return 'http://127.0.0.1:4173/';
      },
    });
    urlsArr.length = 1;
    expect(() =>
      parseMcpDiffParams({
        beforeReportJsonPath: '/tmp/before.json',
        scan: { urls: urlsArr },
      }),
    ).toThrow(McpInvalidParamsError);
    expect(urlGetterCalls).toBe(0);

    // Offline cross-state handleDiff with afterReportJsonPath succeeds cleanly
    const dir = mkdtempSync(join(tmpdir(), 'caliper-pr4-mcp-'));
    try {
      const beforePath = join(dir, 'before.json');
      const afterPath = join(dir, 'after.json');
      const lm = [
        { atomId: 'H1', kind: 'heading' as const, selector: '#h1', rect: box(16, 16, 200, 28) },
        { atomId: 'C1', kind: 'card' as const, selector: '#c1', rect: box(16, 60, 358, 60) },
      ];
      writeFileSync(
        beforePath,
        JSON.stringify([
          makeViewWithDecisions([
            ...lm,
            { atomId: 'T1', kind: 'control', selector: '#toggle', testId: 'toggle', rect: box(20, 200, 64, 28) },
          ]),
        ]),
      );
      writeFileSync(
        afterPath,
        JSON.stringify([
          makeViewWithDecisions([
            ...lm,
            { atomId: 'T1', kind: 'control', selector: '#toggle', testId: 'toggle', rect: box(120, 140, 64, 28) },
          ]),
        ]),
      );

      const rpc = await handleDiff(
        42,
        {
          mode: 'cross-state',
          beforeReportJsonPath: beforePath,
          afterReportJsonPath: afterPath,
          scenario: 'disclosure',
          lang: 'en',
        },
        { readOptions: { allowedRootDir: dir } },
      );
      const resultText = (rpc.result as { content: Array<{ text: string }> }).content[0].text;
      const parsed = JSON.parse(resultText) as {
        mode: string;
        affectsScore: boolean;
        anchorStability: { drifts: unknown[] };
      };
      expect(parsed.mode).toBe('cross-state');
      expect(parsed.affectsScore).toBe(false);
      expect(parsed.anchorStability.drifts).toHaveLength(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('[#4] parseLayoutSpec rejects getter & prototype-inherited indices in allowedGaps and edges', () => {
    // Inherited array index: allowedGaps[0] = 8 from prototype
    const inheritedGaps = new Array<number>(1);
    Object.setPrototypeOf(
      inheritedGaps,
      Object.assign(Object.create(Array.prototype), { 0: 8 }),
    );
    expect(() =>
      parseLayoutSpec({
        version: 2,
        conventions: { siblingSpacing: [{ allowedGaps: inheritedGaps }] },
      }),
    ).toThrow(TypeError);

    // Getter index on allowedGaps[0]
    let gapGetterCalls = 0;
    const getterGaps: number[] = [];
    Object.defineProperty(getterGaps, '0', {
      enumerable: true,
      get() {
        gapGetterCalls++;
        return 8;
      },
    });
    getterGaps.length = 1;
    expect(() =>
      parseLayoutSpec({
        version: 2,
        conventions: { siblingSpacing: [{ allowedGaps: getterGaps }] },
      }),
    ).toThrow(TypeError);
    expect(gapGetterCalls).toBe(0);

    // Getter on convention object property
    let propGetterCalls = 0;
    const badRule = {};
    Object.defineProperty(badRule, 'maxLines', {
      enumerable: true,
      get() {
        propGetterCalls++;
        return 2;
      },
    });
    expect(() =>
      parseLayoutSpec({
        version: 2,
        conventions: { maxTextLines: [badRule as never] },
      }),
    ).toThrow(TypeError);
    expect(propGetterCalls).toBe(0);
  });

  it('[#5] darkSurfaceSlots is order-independent without screenshot (skips maxWhitePatchRatio) and reports accurate whiteRatio 0.31 vs 0.1 with screenshot', () => {
    const specWhite = parseLayoutSpec({
      version: 2,
      conventions: {
        darkSurfaceSlots: [{ id: 'dark-white', scope: 'regionId:r1', maxWhitePatchRatio: 0.1 }],
      },
    });
    const a = makeAtom({ id: 'a', regionId: 'r1', rect: box(10, 10, 32, 32) });
    const b = makeAtom({ id: 'b', regionId: 'r1', rect: box(60, 10, 32, 32) });
    const sA = { atomId: 'a', color: '#000000', scopeTokens: ['regionId:r1'] };
    const sB = { atomId: 'b', color: '#ffffff', scopeTokens: ['regionId:r1'] };

    // Without screenshot: maxWhitePatchRatio must skip honestly regardless of sample order
    const noShot1 = evaluateTokensV2({
      spec: specWhite,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      scheme: 'dark',
      viewKey: 'v1',
      scopeId: 'doc:0',
      retainedAtoms: [a, b],
      brandColorSamples: [sA, sB],
    });
    const noShot2 = evaluateTokensV2({
      spec: specWhite,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      scheme: 'dark',
      viewKey: 'v1',
      scopeId: 'doc:0',
      retainedAtoms: [a, b],
      brandColorSamples: [sB, sA],
    });
    expect(noShot1.violations).toHaveLength(0);
    expect(noShot2.violations).toHaveLength(0);
    expect(noShot1.specSkips.every((s) => s.reason === 'missing-screenshot')).toBe(true);
    expect(noShot2.specSkips.every((s) => s.reason === 'missing-screenshot')).toBe(true);

    // Without screenshot + maxLuminance: order-independent (only b fails in both orders!)
    const specLum = parseLayoutSpec({
      version: 2,
      conventions: {
        darkSurfaceSlots: [{ id: 'dark-lum', scope: 'regionId:r1', maxLuminance: 0.5 }],
      },
    });
    const lum1 = evaluateTokensV2({
      spec: specLum,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      scheme: 'dark',
      viewKey: 'v1',
      scopeId: 'doc:0',
      retainedAtoms: [a, b],
      brandColorSamples: [sA, sB],
    });
    const lum2 = evaluateTokensV2({
      spec: specLum,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      scheme: 'dark',
      viewKey: 'v1',
      scopeId: 'doc:0',
      retainedAtoms: [a, b],
      brandColorSamples: [sB, sA],
    });
    expect(lum1.violations.map((v) => v.atomIds[0])).toEqual(['b']);
    expect(lum2.violations.map((v) => v.atomIds[0])).toEqual(['b']);

    // With screenshot: 31% white pixels inside 100x100 dark rect -> reports darkSurfaceWhitePatch 0.31 vs 0.1
    const img = makePixelImage(120, 120, [0, 0, 0, 255]);
    for (let y = 10; y < 41; y++) {
      for (let x = 10; x < 110; x++) {
        const idx = (y * 120 + x) * 4;
        img.data[idx] = 255;
        img.data[idx + 1] = 255;
        img.data[idx + 2] = 255;
      }
    }
    const iconAtom = makeAtom({ id: 'icon1', regionId: 'r1', rect: box(10, 10, 100, 100) });
    const withShot = evaluateTokensV2({
      spec: specWhite,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      scaleFactor: 1,
      scheme: 'dark',
      viewKey: 'v1',
      scopeId: 'doc:0',
      retainedAtoms: [iconAtom],
      decodedScreenshot: img,
    });
    expect(withShot.violations).toHaveLength(1);
    const v = withShot.violations[0]!;
    expect(v.basis).toBe('project-convention-spec');
    expect(v.metric).toBe('darkSurfaceWhitePatch');
    if (v.basis === 'project-convention-spec') {
      expect(v.expected).toBe(0.1);
      expect(v.measured).toBe(0.31);
      expect(v.delta).toBe(0.21);
    }
  });

  it('[#6] siblingSpacing.minSeparatorClearance bounds 256 controls × 256 separators to <= 64 violations in linear time', () => {
    const spec = parseLayoutSpec({
      version: 2,
      conventions: {
        siblingSpacing: [{ id: 'sep-check', minSeparatorClearance: 10 }],
      },
    });
    const atoms: VisualAtom[] = [];
    const seps: BoxRect[] = [];
    for (let i = 0; i < 256; i++) {
      atoms.push(makeAtom({ id: `A-${i}`, rect: box(16, 10 + i * 2, 300, 12) }));
      seps.push(box(16, 23 + i * 2, 300, 1));
    }
    const t0 = performance.now();
    const res = evaluateTokensV2({
      spec,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      viewKey: 'v1',
      scopeId: 'doc:0',
      retainedAtoms: atoms,
      separatorRects: seps,
    });
    const elapsedMs = performance.now() - t0;
    expect(res.violations.length).toBeLessThanOrEqual(64);
    expect(res.violations.length).toBeGreaterThan(0);
    expect(res.specSkips.some((s) => s.reason === 'violations-capped')).toBe(true);
    expect(elapsedMs).toBeLessThan(100);
  });

  it('[#7] craft-layout scales linearly on 400 mobile pairs, prevents cross-container bloat FP, and cuts vertical-rhythm runs at headings', () => {
    // 7a: 400 pairs in same container -> fast O(N log N)
    const atoms400: VisualAtom[] = [];
    const samples400: TypographySample[] = [];
    for (let i = 0; i < 400; i++) {
      const y = 20 + i * 48; // pitch 48 <= 60 -> no bloat
      atoms400.push(
        makeAtom({
          id: `c-${i}`,
          directParentId: 'list-400',
          hasDistinctSurface: true,
          fontSizePx: 16,
          lineCount: 1,
          rect: box(220, y, 140, 36),
        }),
      );
      samples400.push({
        sampleId: `l-${i}`,
        selector: `#l-${i}`,
        label: `Row ${i}`,
        source: 'ax-attributed',
        role: 'form-label',
        fontSize: 16,
        unit: 'pt',
        script: 'latin',
        lineCount: 1,
        groupContainerId: 'list-400',
        rect: box(16, y + 8, 120, 20),
      });
    }
    const t0 = performance.now();
    const res400 = analyzeAtomsAndOptical({
      atoms: atoms400,
      typographySamples: samples400,
      viewport: { width: 390, height: 844 },
      platform: 'ios',
      unit: 'pt',
      analyzerOptions: { advisories: 'craft' },
      lang: 'en',
    });
    expect(performance.now() - t0).toBeLessThan(100);
    expect(res400.advisories?.items.some((i) => 'id' in i && i.id === 'mobile-list-row-boxed-control-bloat')).toBe(false);

    // 7a cross-container: labels in container-A, controls in container-B -> 0 FP!
    const crossAtoms: VisualAtom[] = [];
    const crossSamples: TypographySample[] = [];
    for (let i = 0; i < 3; i++) {
      const y = 60 + i * 68;
      crossAtoms.push(
        makeAtom({
          id: `xc-${i}`,
          directParentId: 'container-B',
          hasDistinctSurface: true,
          fontSizePx: 16,
          lineCount: 1,
          rect: box(220, y, 140, 52),
        }),
      );
      crossSamples.push({
        sampleId: `xl-${i}`,
        selector: `#xl-${i}`,
        label: `Other ${i}`,
        source: 'ax-attributed',
        role: 'form-label',
        fontSize: 16,
        unit: 'pt',
        script: 'latin',
        lineCount: 1,
        groupContainerId: 'container-A',
        rect: box(16, y + 14, 120, 20),
      });
    }
    const crossRes = analyzeAtomsAndOptical({
      atoms: crossAtoms,
      typographySamples: crossSamples,
      viewport: { width: 390, height: 844 },
      platform: 'ios',
      unit: 'pt',
      analyzerOptions: { advisories: 'craft' },
      lang: 'en',
    });
    expect(crossRes.advisories?.items.some((i) => 'id' in i && i.id === 'mobile-list-row-boxed-control-bloat')).toBe(false);

    // 7b: vertical-rhythm-gap-outlier split by heading at y=140 (both heading atom & TypographySample) -> 0 FP!
    const rows = [20, 60, 100, 172, 212].map((y, idx) =>
      makeAtom({ id: `row-${idx}`, directParentId: 'stack', rect: box(16, y, 320, 28) }),
    );
    const headingAtom = makeAtom({
      id: 'sec-head',
      kind: 'heading',
      directParentId: 'stack',
      rect: box(16, 140, 200, 22),
    });
    const resAtomHead = analyzeAtomsAndOptical({
      atoms: [...rows, headingAtom],
      viewport: { width: 390, height: 844 },
      platform: 'ios',
      unit: 'pt',
      analyzerOptions: { advisories: 'craft' },
      lang: 'en',
    });
    expect(resAtomHead.advisories?.items.some((i) => 'id' in i && i.id === 'vertical-rhythm-gap-outlier')).toBe(false);

    const headingSample: TypographySample = {
      sampleId: 'h-sample',
      selector: 'h2.section',
      label: 'Section 2',
      source: 'ax-attributed',
      role: 'section-heading',
      fontSize: 18,
      unit: 'pt',
      script: 'latin',
      lineCount: 1,
      rect: box(16, 140, 200, 22),
    };
    const resSampleHead = analyzeAtomsAndOptical({
      atoms: rows,
      typographySamples: [headingSample],
      viewport: { width: 390, height: 844 },
      platform: 'ios',
      unit: 'pt',
      analyzerOptions: { advisories: 'craft' },
      lang: 'en',
    });
    expect(resSampleHead.advisories?.items.some((i) => 'id' in i && i.id === 'vertical-rhythm-gap-outlier')).toBe(false);
  });

  it('[#10] Android nameless clickable ImageView triggers L1 via unlabeledIconTargets with ZERO change to L0 touch-target-too-small count or gridScore', () => {
    const baseXml = `<?xml version='1.0' encoding='UTF-8' standalone='yes'?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][1080,2400]" visible-to-user="true">
    <node index="0" class="android.widget.Button" text="Tiny" clickable="true" enabled="true" bounds="[48,200][156,284]" visible-to-user="true"/>
    <node index="1" class="android.widget.Button" text="Primary Action" clickable="true" enabled="true" bounds="[48,340][600,484]" visible-to-user="true"/>
  </node>
</hierarchy>`;
    const withNamelessXml = `<?xml version='1.0' encoding='UTF-8' standalone='yes'?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="com.demo.app" bounds="[0,0][1080,2400]" visible-to-user="true">
    <node index="0" class="android.widget.Button" text="Tiny" clickable="true" enabled="true" bounds="[48,200][156,284]" visible-to-user="true"/>
    <node index="1" class="android.widget.Button" text="Primary Action" clickable="true" enabled="true" bounds="[48,340][600,484]" visible-to-user="true"/>
    <node index="2" class="android.widget.ImageView" resource-id="com.demo.app:id/unlabeled_icon" clickable="true" enabled="true" bounds="[800,200][860,260]" visible-to-user="true"/>
  </node>
</hierarchy>`;

    const baseParsed = parseAndroidUiAutomatorXml(baseXml, { density: 3, screenWidthPx: 1080, screenHeightPx: 2400 });
    const withParsed = parseAndroidUiAutomatorXml(withNamelessXml, { density: 3, screenWidthPx: 1080, screenHeightPx: 2400 });
    expect(withParsed.atoms.length).toBe(baseParsed.atoms.length);
    expect(withParsed.unlabeledIconTargets?.length).toBe(1);

    const baseAnalysis = analyzeAtomsAndOptical({
      ...baseParsed,
      platform: 'android',
      unit: 'dp',
      analyzerOptions: { guidelines: 'auto' },
      lang: 'en',
    });
    const withAnalysis = analyzeAtomsAndOptical({
      ...withParsed,
      platform: 'android',
      unit: 'dp',
      analyzerOptions: { guidelines: 'auto' },
      lang: 'en',
    });

    // Zero L0 regression!
    expect(withAnalysis.findings.filter((f) => f.rule === 'touch-target-too-small').length).toBe(
      baseAnalysis.findings.filter((f) => f.rule === 'touch-target-too-small').length,
    );
    expect(withAnalysis.metrics.gridScore).toBe(baseAnalysis.metrics.gridScore);

    // L1 still catches the nameless ImageView!
    const accItems = withAnalysis.guidelines?.items.filter((i) => i.id === 'icon-control-accessible-name') ?? [];
    expect(accItems).toHaveLength(1);
    expect(accItems[0]?.affectsScore).toBe(false);
  });

  it('[#11] analyzeDarkSurfaceGlare skips invalid/NaN scaleFactor cleanly with totalPixelsProcessed=0 and zero NaN', () => {
    const img = makePixelImage(300, 300, [17, 17, 19, 255]);
    const icon = makeAtom({ id: 'ic1', isGraphicControl: true, rect: box(20, 20, 32, 32) });

    for (const badScale of [Number.NaN, 0, -2, Number.POSITIVE_INFINITY]) {
      const res = analyzeDarkSurfaceGlare({
        screenshot: img,
        atoms: [icon],
        viewport: { width: 300, height: 300 },
        scaleFactor: badScale,
      });
      expect(res.state).toBe('skipped');
      expect(res.skipReason).toBe('invalid-scale-factor');
      expect(res.totalPixelsProcessed).toBe(0);
      expect(Number.isNaN(res.totalPixelsProcessed)).toBe(false);
      expect(res.patches).toHaveLength(0);
    }
  });
});
