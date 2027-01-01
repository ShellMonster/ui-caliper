import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  compareCrossStateViews,
  compareThemeSwitch,
  parseAndroidUiAutomatorXml,
  parseLayoutSpec,
  type BoxRect,
  type PixelImage,
  type ScanView,
  type TypographySample,
  type VisualAtom,
} from '../src/index.js';
import { parseViewportSpec } from '../src/core/geometry.js';
import { evaluateTokensV2 } from '../src/core/tokens/v2/evaluate.js';
import { parseMcpDiffParams } from '../src/interfaces/mcp/diff/schema.js';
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

function makeViewFromAtoms(atoms: readonly VisualAtom[], extraComparisons?: Record<string, unknown>): ScanView {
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

describe('PR 4 Round-2 Blind-Review Regressions (Items #1–#9)', () => {
  it('[R2 #1] blocks Symbol.iterator tampering on allowedGaps and executes zero getters on viewport, subject.id, targets[0], and scan.viewports[0]', () => {
    // 1a. Symbol.iterator on allowedGaps trying to yield 20 when own data is [8]
    let iterCalls = 0;
    const tamperedGaps = [8];
    Object.defineProperty(tamperedGaps, Symbol.iterator, {
      enumerable: false,
      value() {
        iterCalls++;
        return [20][Symbol.iterator]();
      },
    });
    const spec = parseLayoutSpec({
      version: 2,
      conventions: { siblingSpacing: [{ id: 'gap-8', allowedGaps: tamperedGaps }] },
    });
    const a1 = makeAtom({ id: 'A1', directParentId: 'p', rect: box(16, 20, 100, 32) });
    const a2 = makeAtom({ id: 'A2', directParentId: 'p', rect: box(16, 72, 100, 32) }); // gap = 20 != 8
    const ev = evaluateTokensV2({
      spec,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      viewKey: 'v1',
      scopeId: 'doc:0',
      retainedAtoms: [a1, a2],
    });
    expect(iterCalls).toBe(0);
    expect(ev.violations.some((v) => v.metric === 'siblingSpacing')).toBe(true);

    // 1b. Inherited viewport.height and getter on findings[0].subject.id in compareCrossStateViews
    const cleanView = makeViewFromAtoms([
      makeAtom({ id: 'H1', kind: 'heading', rect: box(16, 16, 200, 28) }),
      makeAtom({ id: 'C1', kind: 'card', rect: box(16, 60, 300, 60) }),
    ]);

    let vpGetterCalls = 0;
    const vpProto = {};
    Object.defineProperty(vpProto, 'height', {
      enumerable: true,
      get() {
        vpGetterCalls++;
        return 844;
      },
    });
    const inheritedVp = Object.create(vpProto);
    inheritedVp.width = 390;
    const badVpView = { ...cleanView, viewport: inheritedVp };
    expect(() => compareCrossStateViews(badVpView as unknown as ScanView, cleanView)).toThrow(TypeError);
    expect(vpGetterCalls).toBe(0);

    let subjectIdCalls = 0;
    const poisonedSubject = {
      kind: 'control',
      rect: box(16, 200, 80, 36),
    };
    Object.defineProperty(poisonedSubject, 'id', {
      enumerable: true,
      get() {
        subjectIdCalls++;
        return 'A-1';
      },
    });
    const badFindingView = {
      ...cleanView,
      analysis: { ...cleanView.analysis, findings: [{ subject: poisonedSubject }] },
    };
    expect(() => compareCrossStateViews(badFindingView as unknown as ScanView, cleanView)).toThrow(TypeError);
    expect(subjectIdCalls).toBe(0);

    // 1c. Getter on targets[0] in compareThemeSwitch
    let targetGetterCalls = 0;
    const badTargets: unknown[] = [];
    Object.defineProperty(badTargets, '0', {
      enumerable: true,
      get() {
        targetGetterCalls++;
        return { stableKey: 'k', atomId: 'A-1', selector: '#a', kind: 'control', rect: box(0, 0, 50, 30) };
      },
    });
    badTargets.length = 1;
    expect(() =>
      compareThemeSwitch({
        coldLight: { scheme: 'light', unit: 'px', canvasLuminance: 0.95, targets: badTargets as never },
        liveDark: { scheme: 'dark', unit: 'px', canvasLuminance: 0.05, targets: [] },
      }),
    ).toThrow(TypeError);
    expect(targetGetterCalls).toBe(0);

    // 1d. Getter on scan.viewports[0] in parseViewportSpec / parseMcpDiffParams
    let vpArrGetterCalls = 0;
    const badViewports: unknown[] = [];
    Object.defineProperty(badViewports, '0', {
      enumerable: true,
      get() {
        vpArrGetterCalls++;
        return '13inch';
      },
    });
    badViewports.length = 1;
    expect(() => parseViewportSpec(badViewports)).toThrow(TypeError);
    expect(vpArrGetterCalls).toBe(0);
    expect(() =>
      parseMcpDiffParams({
        beforeReportJsonPath: '/tmp/before.json',
        scan: { urls: ['http://127.0.0.1:4173/'], viewports: badViewports },
      }),
    ).toThrow(McpInvalidParamsError);
    expect(vpArrGetterCalls).toBe(0);
  });

  it('[R2 #2a/#2b] detects 16th/17th duplicate anchor ambiguity before 16-cap in both orders, preserves valid canvasLuminanceColdDark=0.02, and rejects forged summary=999', () => {
    const landmarks = [
      makeAtom({ id: 'H1', kind: 'heading', testId: 'lm-h1', rect: box(16, 16, 200, 28) }),
      makeAtom({ id: 'C1', kind: 'card', testId: 'lm-c1', rect: box(16, 60, 300, 40) }),
    ];
    const unique15 = Array.from({ length: 15 }, (_, i) =>
      makeAtom({ id: `U-${i}`, testId: `u-${i}`, rect: box(20, 120 + i * 40, 80, 28) }),
    );
    const explicitKeys = [...unique15.map((a) => `testId:${a.testId}`), 'testId:dup-16'];

    const beforeView = makeViewFromAtoms([
      ...landmarks,
      ...unique15,
      makeAtom({ id: 'D1', testId: 'dup-16', rect: box(100, 740, 80, 28) }),
    ]);
    const dupB1 = makeViewFromAtoms([
      ...landmarks,
      ...unique15,
      makeAtom({ id: 'D1', testId: 'dup-16', rect: box(200, 680, 80, 28) }),
      makeAtom({ id: 'D2', testId: 'dup-16', rect: box(100, 740, 80, 28) }),
    ]);
    const dupB2 = makeViewFromAtoms([
      ...landmarks,
      ...unique15,
      makeAtom({ id: 'D2', testId: 'dup-16', rect: box(100, 740, 80, 28) }),
      makeAtom({ id: 'D1', testId: 'dup-16', rect: box(200, 680, 80, 28) }),
    ]);

    const res1 = compareCrossStateViews(beforeView, dupB1, { anchors: explicitKeys, lang: 'en' });
    const res2 = compareCrossStateViews(beforeView, dupB2, { anchors: explicitKeys, lang: 'en' });
    expect(res1.anchorStability.ambiguousKeys).toContain('testId:dup-16');
    expect(res1.anchorStability.drifts).toHaveLength(0);
    expect(res2.anchorStability.ambiguousKeys).toContain('testId:dup-16');
    expect(res2.anchorStability.drifts).toHaveLength(0);

    // #2b: preserves valid canvasLuminanceColdDark=0.02 and rejects forged summary liveSwitchOnlyCount=999
    const validOfflineTs = {
      affectsScore: false,
      affectsGate: false,
      state: 'measured',
      canvasLuminanceLight: 0.98,
      canvasLuminanceLiveDark: 0.03,
      canvasLuminanceDelta: 0.95,
      canvasLuminanceColdDark: 0.02,
      evaluatedTargets: 1,
      ambiguousKeys: [],
      regressions: [],
      frozenSurfaces: [],
      summary: {
        liveSwitchOnlyCount: 0,
        darkThemeInherentCount: 0,
        unverifiedRegressionCount: 0,
        frozenSurfaceCount: 0,
        ambiguousCount: 0,
      },
      message: 'No regressions.',
    };
    const preserved = compareCrossStateViews(
      beforeView,
      makeViewFromAtoms(landmarks, { themeSwitch: validOfflineTs }),
    );
    expect(preserved.themeSwitch?.canvasLuminanceColdDark).toBe(0.02);

    const forgedOfflineTs = {
      ...validOfflineTs,
      summary: { ...validOfflineTs.summary, liveSwitchOnlyCount: 999 },
    };
    expect(() =>
      compareCrossStateViews(
        beforeView,
        makeViewFromAtoms(landmarks, { themeSwitch: forgedOfflineTs }),
      ),
    ).toThrow(RangeError);
  });

  it('[R2 #4a/#4b] withholds passedProof after 64-violation cap deterministically and keeps 256×256 offset separators O((N+S) log S) via R-Tree', () => {
    const spec = parseLayoutSpec({
      version: 2,
      conventions: { siblingSpacing: [{ id: 'sep-cap', minSeparatorClearance: 10 }] },
    });

    // 4a: 64 failing controls (A-000..A-063) + 1 passing control (A-064)
    const atoms65: VisualAtom[] = [];
    const seps65: BoxRect[] = [];
    for (let i = 0; i < 65; i++) {
      const id = `A-${String(i).padStart(3, '0')}`;
      const y = 20 + i * 80;
      atoms65.push(makeAtom({ id, rect: box(16, y, 200, 20) }));
      // First 64 have gap = 2 (< 10); 65th (A-064) has gap = 20 (>= 10)
      seps65.push(box(16, y + 20 + (i < 64 ? 2 : 20), 200, 1));
    }
    const rFwd = evaluateTokensV2({
      spec,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      viewKey: 'v1',
      scopeId: 'doc:0',
      retainedAtoms: atoms65,
      separatorRects: seps65,
    });
    const rRev = evaluateTokensV2({
      spec,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      viewKey: 'v1',
      scopeId: 'doc:0',
      retainedAtoms: [...atoms65].reverse(),
      separatorRects: [...seps65].reverse(),
    });
    expect(rFwd.violations).toHaveLength(64);
    expect(rFwd.passedProofs.some((p) => p.atomIds.includes('A-064'))).toBe(false);
    expect(rRev.passedProofs.some((p) => p.atomIds.includes('A-064'))).toBe(false);
    expect(rFwd.passedProofs).toEqual(rRev.passedProofs);

    // 4b: 256 controls at x=0..100, 256 separators horizontally offset at x=160..300
    const offsetAtoms = Array.from({ length: 256 }, (_, i) =>
      makeAtom({ id: `C-${i}`, rect: box(0, 10 + i * 2, 100, 12) }),
    );
    const offsetSeps = Array.from({ length: 256 }, (_, i) => box(160, 23 + i * 2, 140, 1));
    const t0 = performance.now();
    const rOff = evaluateTokensV2({
      spec,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      viewKey: 'v1',
      scopeId: 'doc:0',
      retainedAtoms: offsetAtoms,
      separatorRects: offsetSeps,
    });
    expect(performance.now() - t0).toBeLessThan(50);
    expect(rOff.violations).toHaveLength(0);
    expect(rOff.specSkips.some((s) => s.reason === 'no-adjacent-separators')).toBe(true);
  });

  it('[R2 #5] evaluates darkSurfaceSlots maxWhitePatchRatio with unrounded ratios so 1,049/10,000 (0.1049 > 0.1) flags violation with zero proof', () => {
    const spec = parseLayoutSpec({
      version: 2,
      conventions: {
        darkSurfaceSlots: [{ id: 'white-01', scope: 'regionId:r1', maxWhitePatchRatio: 0.1 }],
      },
    });
    const img = makePixelImage(120, 120, [0, 0, 0, 255]);
    // Paint exactly 1,049 white pixels inside [10..110) x [10..110) = 10,000 pixels -> 0.1049
    let painted = 0;
    for (let y = 10; y < 110 && painted < 1049; y++) {
      for (let x = 10; x < 110 && painted < 1049; x++) {
        const idx = (y * 120 + x) * 4;
        img.data[idx] = 255;
        img.data[idx + 1] = 255;
        img.data[idx + 2] = 255;
        painted++;
      }
    }
    const res = evaluateTokensV2({
      spec,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      scaleFactor: 1,
      scheme: 'dark',
      viewKey: 'v1',
      scopeId: 'doc:0',
      retainedAtoms: [makeAtom({ id: 'ic', regionId: 'r1', rect: box(10, 10, 100, 100) })],
      decodedScreenshot: img,
    });
    expect(res.violations).toHaveLength(1);
    expect(res.violations[0]?.metric).toBe('darkSurfaceWhitePatch');
    if (res.violations[0]?.basis === 'project-convention-spec') {
      expect(res.violations[0].expected).toBe(0.1);
      expect(res.violations[0].measured).toBeGreaterThan(0.1);
      expect(res.violations[0].delta).toBeGreaterThan(0);
    }
    expect(res.passedProofs).toHaveLength(0);
  });

  it('[R2 #6] keeps dense same-Y 400 mobile pairs and 400 headings × 400 rows strictly sub-quadratic', () => {
    // 6a: 400 label+control pairs sharing identical Y=60
    const sameYAtoms: VisualAtom[] = [];
    const sameYSamples: TypographySample[] = [];
    for (let i = 0; i < 400; i++) {
      const baseX = i * 400;
      sameYAtoms.push(
        makeAtom({
          id: `sy-c-${i}`,
          directParentId: 'same-y-box',
          hasDistinctSurface: true,
          fontSizePx: 16,
          lineCount: 1,
          rect: box(baseX + 220, 60, 140, 36),
        }),
      );
      sameYSamples.push({
        sampleId: `sy-l-${i}`,
        selector: `#sy-l-${i}`,
        label: `L${i}`,
        source: 'ax-attributed',
        role: 'form-label',
        fontSize: 16,
        unit: 'pt',
        script: 'latin',
        lineCount: 1,
        groupContainerId: 'same-y-box',
        rect: box(baseX + 16, 68, 120, 20),
      });
    }
    const t0 = performance.now();
    analyzeAtomsAndOptical({
      atoms: sameYAtoms,
      typographySamples: sameYSamples,
      viewport: { width: 390, height: 844 },
      platform: 'ios',
      unit: 'pt',
      analyzerOptions: { advisories: 'craft' },
      lang: 'en',
    });
    expect(performance.now() - t0).toBeLessThan(120);

    // 6b: 400 headings × 400 rows monotonic two-pointer scan
    const rowAtoms: VisualAtom[] = [];
    const headAtoms: VisualAtom[] = [];
    for (let i = 0; i < 400; i++) {
      const y = 20 + i * 60;
      headAtoms.push(makeAtom({ id: `h-${i}`, kind: 'heading', rect: box(16, y, 200, 18) }));
      rowAtoms.push(makeAtom({ id: `r-${i}`, directParentId: `stack-${Math.floor(i / 64)}`, rect: box(16, y + 24, 300, 28) }));
    }
    const t1 = performance.now();
    const resHead = analyzeAtomsAndOptical({
      atoms: [...headAtoms, ...rowAtoms],
      viewport: { width: 390, height: 844 },
      platform: 'ios',
      unit: 'pt',
      analyzerOptions: { advisories: 'craft' },
      lang: 'en',
    });
    expect(performance.now() - t1).toBeLessThan(150);
    expect(resHead.advisories?.items.some((i) => 'id' in i && i.id === 'vertical-rhythm-gap-outlier')).toBe(false);
  });

  it('[R2 #9] reports exactly 20 L1 items and coverage.truncated=80 for 100 visible nameless Android ImageViews without polluting VisualAtom[]', () => {
    const nodes = Array.from({ length: 100 }, (_, i) => {
      const col = i % 10;
      const row = Math.floor(i / 10);
      const x0 = 18 + col * 102;
      const y0 = 60 + row * 102;
      return `<node index="${i}" class="android.widget.ImageView" resource-id="com.demo:id/ic_${i}" clickable="true" enabled="true" bounds="[${x0},${y0}][${x0 + 72},${y0 + 72}]" visible-to-user="true"/>`;
    }).join('\n');
    const xml = `<?xml version='1.0' encoding='UTF-8' standalone='yes'?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="com.demo" bounds="[0,0][1080,2400]" visible-to-user="true">
    ${nodes}
  </node>
</hierarchy>`;
    const parsed = parseAndroidUiAutomatorXml(xml, { density: 3, screenWidthPx: 1080, screenHeightPx: 2400 });
    expect(parsed.atoms).toHaveLength(0);
    expect(parsed.unlabeledIconTargets).toHaveLength(100);

    const analysis = analyzeAtomsAndOptical({
      ...parsed,
      platform: 'android',
      unit: 'dp',
      analyzerOptions: { guidelines: 'auto' },
      lang: 'en',
    });
    const accItems = analysis.guidelines?.items.filter((i) => i.id === 'icon-control-accessible-name') ?? [];
    expect(accItems).toHaveLength(20);
    expect(analysis.guidelines?.coverage.truncated).toBe(80);
  });

  it('[R3 #1/#2] revokes PassedSpecProof on queryBounded incomplete (129 separators) and across strict/lenient rules & minGap+minSeparatorClearance caps', () => {
    // R3 #1: 129 separators near single control (10,100,360,32) -> queryBounded().complete === false -> 0 proof + candidates-truncated skip
    const spec129 = parseLayoutSpec({
      version: 2,
      conventions: { siblingSpacing: [{ id: 'sep-129', minSeparatorClearance: 6 }] },
    });
    const singleCtrl = makeAtom({ id: 'c0', rect: box(10, 100, 360, 32) });
    const seps129: BoxRect[] = Array.from({ length: 128 }, (_, i) =>
      box(10, 141 + (i % 4), 360, 1), // gap >= 9
    );
    seps129.push(box(10, 134, 360, 1)); // 129th separator at gap = 2 (< 6)
    const r129 = evaluateTokensV2({
      spec: spec129,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      viewKey: 'v1',
      scopeId: 'doc:0',
      retainedAtoms: [singleCtrl],
      separatorRects: seps129,
    });
    expect(r129.passedProofs).toHaveLength(0);
    expect(r129.specSkips.some((s) => s.reason === 'candidates-truncated')).toBe(true);

    // R3 #2a: 65 controls all gap 2, two rules minSeparatorClearance=6 and 1 -> c064 must NOT get lenient proof
    const specDual = parseLayoutSpec({
      version: 2,
      conventions: {
        siblingSpacing: [
          { id: 'sep-strict', minSeparatorClearance: 6 },
          { id: 'sep-lenient', minSeparatorClearance: 1 },
        ],
      },
    });
    const ctrls65: VisualAtom[] = [];
    const seps65: BoxRect[] = [];
    for (let i = 0; i < 65; i++) {
      const y = 20 + i * 80;
      ctrls65.push(makeAtom({ id: `c${String(i).padStart(3, '0')}`, directParentId: 'p', rect: box(16, y, 200, 20) }));
      seps65.push(box(16, y + 22, 200, 1)); // gap = 2
    }
    const rDual = evaluateTokensV2({
      spec: specDual,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      viewKey: 'v1',
      scopeId: 'doc:0',
      retainedAtoms: ctrls65,
      separatorRects: seps65,
    });
    expect(rDual.passedProofs.some((p) => p.atomIds.includes('c064'))).toBe(false);

    // R3 #2b: single rule minGap=8 + minSeparatorClearance=6 on 66 controls -> truncated c064/c065 get NO gap proof
    const specCombo = parseLayoutSpec({
      version: 2,
      conventions: {
        siblingSpacing: [{ id: 'combo', minGap: 8, minSeparatorClearance: 6 }],
      },
    });
    const ctrls66: VisualAtom[] = [];
    const seps66: BoxRect[] = [];
    for (let i = 0; i < 66; i++) {
      const y = 20 + i * 40; // gap between consecutive controls = 20 >= 8 (passes minGap)
      ctrls66.push(makeAtom({ id: `c${String(i).padStart(3, '0')}`, directParentId: 'p-combo', rect: box(16, y, 200, 20) }));
      seps66.push(box(16, y + 22, 200, 1)); // gap to sep = 2 (< 6)
    }
    const rCombo = evaluateTokensV2({
      spec: specCombo,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      viewKey: 'v1',
      scopeId: 'doc:0',
      retainedAtoms: ctrls66,
      separatorRects: seps66,
    });
    expect(rCombo.passedProofs.some((p) => p.atomIds.includes('c064') || p.atomIds.includes('c065'))).toBe(false);
  });

  it('[R3 #3] binary-searches preceding headings per parent group (O(G log H) midY reads for 400 headings × 80 groups)', () => {
    let midYReads = 0;
    const headings: VisualAtom[] = [];
    for (let i = 0; i < 400; i++) {
      const rawRect = box(16, 10 + i * 2, 200, 10);
      const trackedRect = { ...rawRect };
      Object.defineProperty(trackedRect, 'midY', {
        enumerable: true,
        get() {
          midYReads++;
          return rawRect.midY;
        },
      });
      headings.push(makeAtom({ id: `hd-${i}`, kind: 'heading', rect: trackedRect }));
    }
    const rows: VisualAtom[] = [];
    for (let g = 0; g < 80; g++) {
      for (let j = 0; j < 5; j++) {
        rows.push(
          makeAtom({
            id: `g${g}-r${j}`,
            directParentId: `grp-${g}`,
            rect: box(16, 1000 + g * 250 + j * 40, 300, 28),
          }),
        );
      }
    }
    analyzeAtomsAndOptical({
      atoms: [...headings, ...rows],
      viewport: { width: 390, height: 844 },
      platform: 'ios',
      unit: 'pt',
      analyzerOptions: { advisories: 'craft' },
      lang: 'en',
    });
    // Sort (~400 log 400) + 80 binary searches (~80 * 9) stays far below quadratic 32,798 reads
    expect(midYReads).toBeLessThan(12_000);
  });

  it('[R3 #5] rejects unlabeledIconTargets index getters, inherited indices, and Symbol.iterator getters with zero invocations', () => {
    // 5a: index getter
    let idxGetterCalls = 0;
    const getterArr: VisualAtom[] = [];
    Object.defineProperty(getterArr, '0', {
      enumerable: true,
      get() {
        idxGetterCalls++;
        return makeAtom({ id: 'ic-g', isGraphicControl: true, accessibleNameState: 'empty', rect: box(10, 10, 32, 32) });
      },
    });
    getterArr.length = 1;
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [],
        unlabeledIconTargets: getterArr,
        viewport: { width: 390, height: 844 },
        platform: 'android',
        unit: 'dp',
        analyzerOptions: { guidelines: 'auto' },
      }),
    ).toThrow(TypeError);
    expect(idxGetterCalls).toBe(0);

    // 5b: inherited prototype index
    const inheritedArr = new Array<VisualAtom>(1);
    Object.setPrototypeOf(
      inheritedArr,
      Object.assign(Object.create(Array.prototype), {
        0: makeAtom({ id: 'ic-p', isGraphicControl: true, accessibleNameState: 'empty', rect: box(10, 10, 32, 32) }),
      }),
    );
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [],
        unlabeledIconTargets: inheritedArr,
        viewport: { width: 390, height: 844 },
        platform: 'android',
        unit: 'dp',
        analyzerOptions: { guidelines: 'auto' },
      }),
    ).toThrow(TypeError);

    // 5c: Symbol.iterator getter
    let iterCalls = 0;
    const iterArr = [
      makeAtom({ id: 'ic-ok', isGraphicControl: true, accessibleNameState: 'empty', rect: box(10, 10, 32, 32) }),
    ];
    Object.defineProperty(iterArr, Symbol.iterator, {
      enumerable: false,
      get() {
        iterCalls++;
        return Array.prototype[Symbol.iterator];
      },
    });
    const res = analyzeAtomsAndOptical({
      atoms: [],
      unlabeledIconTargets: iterArr,
      viewport: { width: 390, height: 844 },
      platform: 'android',
      unit: 'dp',
      analyzerOptions: { guidelines: 'auto' },
    });
    expect(iterCalls).toBe(0);
    expect(res.guidelines?.items.filter((i) => i.id === 'icon-control-accessible-name')).toHaveLength(1);
  });
});
