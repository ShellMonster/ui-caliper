import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { extractMacOSAtoms } from '../../../src/adapters/macos/index.js';
import { analyzeSpacingAndGeometry } from '../../../src/core/rules/spacing/analyze.js';
import {
  androidBounds,
  box,
  buildMacCaptureResponse,
  DESKTOP_VP,
  expectExactFinding,
  makeAtom,
  wrapAndroidHierarchy,
  wrapIosApp,
} from '../l0-rails/_fixtures.js';

function makeHorizontalButtons(gaps: readonly number[], width = 80, height = 36) {
  const out = [];
  let x = 40;
  for (let i = 0; i <= gaps.length; i++) {
    out.push(makeAtom(`b-${i}`, box(x, 100, width, height), { subKind: 'button' }));
    if (i < gaps.length) x += width + gaps[i];
  }
  return out;
}

describe('L0 Spacing Matrix — sibling-gap-inconsistent, block-gap-collapsed & heading-proximity-violation', () => {
  describe('Q1 TP-Canonical (exact subject, anchor, axis, severity, signed deltaPx)', () => {
    it('locks sibling-gap-inconsistent for horizontal/vertical runs, 2-gap runs, and gap=0 preservation', () => {
      // 3-gap run [12, 12, 18] -> med=12, delta=+6 (error)
      const hPos = analyzeSpacingAndGeometry(makeHorizontalButtons([12, 12, 18]), DESKTOP_VP);
      const fPos = expectExactFinding(hPos.findings, {
        rule: 'sibling-gap-inconsistent',
        subjectId: 'b-3',
        anchorId: 'b-2',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 6,
      });
      expect(fPos.spacingMetrics).toMatchObject({ kind: 'gap', direction: 'horizontal', measuredPx: 18, expectedPx: 12 });

      // Negative delta: [12, 12, 9] -> med=12, delta=-3 (warn)
      const hNeg = analyzeSpacingAndGeometry(makeHorizontalButtons([12, 12, 9]), DESKTOP_VP);
      expectExactFinding(hNeg.findings, {
        rule: 'sibling-gap-inconsistent',
        subjectId: 'b-3',
        anchorId: 'b-2',
        axis: 'spacing',
        severity: 'warn',
        deltaPx: -3,
      });

      // Zero gap preserved: [12, 12, 0] -> med=12, delta=-12 (error)
      const zeroGap = analyzeSpacingAndGeometry(makeHorizontalButtons([12, 12, 0]), DESKTOP_VP);
      expectExactFinding(zeroGap.findings, {
        rule: 'sibling-gap-inconsistent',
        subjectId: 'b-3',
        anchorId: 'b-2',
        axis: 'spacing',
        severity: 'error',
        deltaPx: -12,
      });

      // Vertical column 2-gap run [10, 16] -> med=13, diffFromMed=3 -> delta=+3 (warn)
      const vTwo = analyzeSpacingAndGeometry(
        [
          makeAtom('v0', box(80, 60, 160, 36)),
          makeAtom('v1', box(80, 106, 160, 36)), // gap 10
          makeAtom('v2', box(80, 158, 160, 36)), // gap 16
        ],
        DESKTOP_VP,
      );
      expectExactFinding(vTwo.findings, {
        rule: 'sibling-gap-inconsistent',
        subjectId: 'v2',
        anchorId: 'v1',
        axis: 'spacing',
        severity: 'warn',
        deltaPx: 3,
      });
    });

    it('locks block-gap-collapsed for vertical and horizontal touching cards', () => {
      const vZero = analyzeSpacingAndGeometry(
        [
          makeAtom('c1', box(40, 80, 300, 120), { kind: 'card', borderRadiusPx: 8 }),
          makeAtom('c2', box(40, 200, 300, 120), { kind: 'card', borderRadiusPx: 8 }),
        ],
        DESKTOP_VP,
      );
      expectExactFinding(vZero.findings, {
        rule: 'block-gap-collapsed',
        subjectId: 'c2',
        anchorId: 'c1',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 0,
      });

      const hTight = analyzeSpacingAndGeometry(
        [
          makeAtom('cL', box(40, 80, 260, 140), { kind: 'card', borderRadiusPx: 8, hasDistinctSurface: true }),
          makeAtom('cR', box(302.5, 80, 260, 140), { kind: 'card', borderRadiusPx: 8, hasDistinctSurface: true }),
        ],
        DESKTOP_VP,
      );
      expectExactFinding(hTight.findings, {
        rule: 'block-gap-collapsed',
        subjectId: 'cR',
        anchorId: 'cL',
        axis: 'spacing',
        severity: 'warn',
        deltaPx: 2.5,
      });
    });

    it('locks heading-proximity-violation for cramped-below and Gestalt proximity inversion', () => {
      const cramped = analyzeSpacingAndGeometry(
        [
          makeAtom('h2', box(40, 100, 280, 28), { kind: 'heading', tag: 'h2' }),
          makeAtom('c1', box(40, 129, 400, 120), { kind: 'card' }),
        ],
        DESKTOP_VP,
      );
      expectExactFinding(cramped.findings, {
        rule: 'heading-proximity-violation',
        subjectId: 'h2',
        anchorId: 'c1',
        axis: 'spacing',
        severity: 'warn',
        deltaPx: 1,
      });

      // Gestalt inversion: above gap=8, below gap=16 -> invDelta=8 (error)
      const inverted = analyzeSpacingAndGeometry(
        [
          makeAtom('prev-card', box(40, 40, 400, 80), { kind: 'card' }),
          makeAtom('sec-h2', box(40, 128, 280, 28), { kind: 'heading', tag: 'h2' }),
          makeAtom('own-card', box(40, 172, 400, 120), { kind: 'card' }),
        ],
        DESKTOP_VP,
      );
      const fInv = expectExactFinding(inverted.findings, {
        rule: 'heading-proximity-violation',
        subjectId: 'sec-h2',
        anchorId: 'own-card',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 8,
      });
      expect(fInv.spacingMetrics).toMatchObject({ kind: 'gap', measuredPx: 8, expectedPx: 16 });
    });
  });

  describe('Q2 Knife-Edge (θ ± ε)', () => {
    it.each([
      { label: 'gap delta 1.99px (below gapMin=2)', delta: 1.99, expectSev: null },
      { label: 'gap delta 2.0px (exact warn)', delta: 2.0, expectSev: 'warn' as const },
      { label: 'gap delta 4.99px (upper warn)', delta: 4.99, expectSev: 'warn' as const },
      { label: 'gap delta 5.0px (exact error)', delta: 5.0, expectSev: 'error' as const },
      { label: 'gap delta 16.0px (exact gapMax=16)', delta: 16.0, expectSev: 'error' as const },
      { label: 'gap delta 16.01px (beyond gapMax=16)', delta: 16.01, expectSev: null },
    ])('sibling-gap-inconsistent boundary: $label', ({ delta, expectSev }) => {
      const res = analyzeSpacingAndGeometry(makeHorizontalButtons([12, 12, 12 + delta]), DESKTOP_VP);
      const hits = res.findings.filter((f) => f.rule === 'sibling-gap-inconsistent');
      if (expectSev) {
        expectExactFinding(res.findings, {
          rule: 'sibling-gap-inconsistent',
          subjectId: 'b-3',
          anchorId: 'b-2',
          axis: 'spacing',
          severity: expectSev,
          deltaPx: delta,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });

    it.each([
      { label: 'block gap 1.0px (error)', gap: 1.0, expectSev: 'error' as const },
      { label: 'block gap 1.01px (warn)', gap: 1.01, expectSev: 'warn' as const },
      { label: 'block gap 3.99px (warn)', gap: 3.99, expectSev: 'warn' as const },
      { label: 'block gap 4.0px (clean)', gap: 4.0, expectSev: null },
    ])('block-gap-collapsed boundary: $label', ({ gap, expectSev }) => {
      const res = analyzeSpacingAndGeometry(
        [
          makeAtom('c1', box(40, 80, 320, 120), { kind: 'card', borderRadiusPx: 8 }),
          makeAtom('c2', box(40, 200 + gap, 320, 120), { kind: 'card', borderRadiusPx: 8 }),
        ],
        DESKTOP_VP,
      );
      const hits = res.findings.filter((f) => f.rule === 'block-gap-collapsed');
      if (expectSev) {
        expectExactFinding(res.findings, {
          rule: 'block-gap-collapsed',
          subjectId: 'c2',
          anchorId: 'c1',
          axis: 'spacing',
          severity: expectSev,
          deltaPx: gap,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });

    it.each([
      { label: 'cramped 1.99px (TP warn)', above: 30, below: 1.99, expectSev: 'warn' as const, expectedDelta: 1.99 },
      { label: 'cramped 2.0px (clean)', above: 30, below: 2.0, expectSev: null, expectedDelta: 0 },
      { label: 'inversion below=7.99px (below 8px floor -> clean)', above: 4, below: 7.99, expectSev: null, expectedDelta: 0 },
      { label: 'inversion delta 1.99px (clean)', above: 8.01, below: 10, expectSev: null, expectedDelta: 0 },
      { label: 'inversion delta 2.0px (exact warn)', above: 8, below: 10, expectSev: 'warn' as const, expectedDelta: 2 },
      { label: 'inversion delta 5.99px (upper warn)', above: 6.01, below: 12, expectSev: 'warn' as const, expectedDelta: 5.99 },
      { label: 'inversion delta 6.0px (exact error)', above: 6, below: 12, expectSev: 'error' as const, expectedDelta: 6 },
    ])('heading-proximity-violation boundary: $label', ({ above, below, expectSev, expectedDelta }) => {
      const hTop = 120 + above;
      const res = analyzeSpacingAndGeometry(
        [
          makeAtom('top-c', box(40, 40, 400, 80), { kind: 'card' }),
          makeAtom('h2', box(40, hTop, 280, 28), { kind: 'heading', tag: 'h2' }),
          makeAtom('bot-c', box(40, hTop + 28 + below, 400, 120), { kind: 'card' }),
        ],
        DESKTOP_VP,
      );
      const hits = res.findings.filter((f) => f.rule === 'heading-proximity-violation');
      if (expectSev) {
        expectExactFinding(res.findings, {
          rule: 'heading-proximity-violation',
          subjectId: 'h2',
          anchorId: 'bot-c',
          axis: 'spacing',
          severity: expectSev,
          deltaPx: expectedDelta,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });
  });

  describe('Q3 Hard-Negative Lookalikes + Adjacent TP Counterexamples', () => {
    it('splits sibling gap runs on visible separator, controlGroupId, wrapAxis, and calendar grid header<->body transition while catching shifted same-size rows', () => {
      const atoms = makeHorizontalButtons([8, 20, 8]);
      // With visible separator between b-1 and b-2 -> 0 FP
      const withSep = analyzeSpacingAndGeometry(atoms, DESKTOP_VP, {
        separators: [box(218, 100, 2, 36)],
      });
      expect(withSep.findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(0);

      // Adjacent TP counterexample: without separator -> fires +12 error
      const noSep = analyzeSpacingAndGeometry(atoms, DESKTOP_VP);
      expectExactFinding(noSep.findings, {
        rule: 'sibling-gap-inconsistent',
        subjectId: 'b-2',
        anchorId: 'b-1',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 12,
      });

      // Different controlGroupId splits run -> 0 FP
      const diffGroups = [
        makeAtom('g0', box(40, 100, 80, 36), { controlGroupId: 'left-grp' }),
        makeAtom('g1', box(128, 100, 80, 36), { controlGroupId: 'left-grp' }),
        makeAtom('g2', box(228, 100, 80, 36), { controlGroupId: 'right-grp' }),
      ];
      expect(
        analyzeSpacingAndGeometry(diffGroups, DESKTOP_VP).findings.filter(
          (f) => f.rule === 'sibling-gap-inconsistent',
        ),
      ).toHaveLength(0);

      // Calendar 4x3 grid + shorter weekday header row 12px above body (body row gap=4px) -> header/body split (0 FP)
      const calAtoms = [];
      for (let c = 0; c < 4; c++) {
        calAtoms.push(
          makeAtom(`wk-${c}`, box(100 + c * 44, 60, 40, 20), { subKind: 'button', isDisabled: true }),
        );
      }
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 4; c++) {
          calAtoms.push(
            makeAtom(`day-${r}-${c}`, box(100 + c * 44, 92 + r * 40, 40, 36), { subKind: 'button' }),
          );
        }
      }
      expect(
        analyzeSpacingAndGeometry(calAtoms, DESKTOP_VP).findings.filter(
          (f) => f.rule === 'sibling-gap-inconsistent',
        ),
      ).toHaveLength(0);

      // Adjacent TP counterexample: body row 2 shifted +6px down (same-size grid peers -> stays in one run -> TP!)
      const shiftedCal = calAtoms.map((a) =>
        a.id.startsWith('day-2-') ? { ...a, rect: box(a.rect.left, a.rect.top + 6, 40, 36) } : a,
      );
      expect(
        analyzeSpacingAndGeometry(shiftedCal, DESKTOP_VP).findings.filter(
          (f) => f.rule === 'sibling-gap-inconsistent',
        ).length,
      ).toBeGreaterThanOrEqual(1);
    });

    it('exempts complementary rounded stacked cards & top chrome flush to workspace while catching unjoined cards', () => {
      // Complementary squared join within same directParentId -> 0 FP
      const joined = analyzeSpacingAndGeometry(
        [
          makeAtom('u', box(40, 80, 320, 100), {
            kind: 'card',
            directParentId: 'stack',
            topBorderRadiusPx: 12,
            bottomBorderRadiusPx: 0,
          }),
          makeAtom('l', box(40, 180, 320, 100), {
            kind: 'card',
            directParentId: 'stack',
            topBorderRadiusPx: 0,
            bottomBorderRadiusPx: 12,
          }),
        ],
        DESKTOP_VP,
      );
      expect(joined.findings.filter((f) => f.rule === 'block-gap-collapsed')).toHaveLength(0);

      // Adjacent TP counterexample: different directParentId (no shared wrapper) -> TP!
      const diffParent = analyzeSpacingAndGeometry(
        [
          makeAtom('u', box(40, 80, 320, 100), {
            kind: 'card',
            directParentId: 'p1',
            topBorderRadiusPx: 12,
            bottomBorderRadiusPx: 0,
          }),
          makeAtom('l', box(40, 180, 320, 100), {
            kind: 'card',
            directParentId: 'p2',
            topBorderRadiusPx: 0,
            bottomBorderRadiusPx: 12,
          }),
        ],
        DESKTOP_VP,
      );
      expectExactFinding(diffParent.findings, {
        rule: 'block-gap-collapsed',
        subjectId: 'l',
        anchorId: 'u',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 0,
      });

      // Top app header flush to main workspace shell (width=1180 < 0.95*1280 & borderRadiusPx=4 so isFullBleedSquaredBar is false)
      const hdr = makeAtom('hdr', box(40, 0, 1180, 56), { kind: 'card', tag: 'header', regionId: 'hdr', inPageHeader: true, borderRadiusPx: 4 });
      const ws = makeAtom('ws', box(40, 56, 1180, 700), { kind: 'card', tag: 'main', regionId: 'main', isMainWorkspaceCanvas: true, borderRadiusPx: 4 });
      expect(analyzeSpacingAndGeometry([hdr, ws], DESKTOP_VP).findings.filter((f) => f.rule === 'block-gap-collapsed')).toHaveLength(0);
      // Adjacent TP counterexample: non-workspace card below header -> fires block-gap-collapsed error
      const nonWs = makeAtom('ws', box(40, 56, 1180, 700), { kind: 'card', tag: 'div', regionId: 'main', borderRadiusPx: 4 });
      expectExactFinding(analyzeSpacingAndGeometry([hdr, nonWs], DESKTOP_VP).findings, {
        rule: 'block-gap-collapsed', subjectId: 'ws', anchorId: 'hdr', axis: 'spacing', severity: 'error', deltaPx: 0,
      });
    });

    it('exempts h1 topmost heading, tight h2+h3 subtitle pair, and visualBelowGapPx override', () => {
      // 1. h1 topmost heading
      const h1Res = analyzeSpacingAndGeometry(
        [
          makeAtom('nav-btn', box(40, 40, 120, 32), { inNavContainer: true }),
          makeAtom('title', box(40, 80, 300, 36), { kind: 'heading', tag: 'h1' }),
          makeAtom('body-c', box(40, 140, 400, 120), { kind: 'card' }),
        ],
        DESKTOP_VP,
      );
      expect(h1Res.findings.filter((f) => f.rule === 'heading-proximity-violation')).toHaveLength(0);

      // 2. Tight h2 + h3 subtitle pair
      const subtitleRes = analyzeSpacingAndGeometry(
        [
          makeAtom('h2', box(40, 80, 300, 28), { kind: 'heading', tag: 'h2' }),
          makeAtom('h3', box(40, 114, 280, 20), { kind: 'heading', tag: 'h3' }),
          makeAtom('c', box(40, 154, 400, 120), { kind: 'card' }),
        ],
        DESKTOP_VP,
      );
      expect(subtitleRes.findings.filter((f) => f.rule === 'heading-proximity-violation')).toHaveLength(0);

      // 3. visualBelowGapPx=6 overrides inflated box gap=20 (so effectiveBelowGap < 8 -> 0 FP)
      const visGapRes = analyzeSpacingAndGeometry(
        [
          makeAtom('prev', box(40, 40, 400, 80), { kind: 'card' }),
          makeAtom('h2', box(40, 128, 280, 28), { kind: 'heading', tag: 'h2', visualBelowGapPx: 6 }),
          makeAtom('next', box(40, 176, 400, 120), { kind: 'card' }),
        ],
        DESKTOP_VP,
      );
      expect(visGapRes.findings.filter((f) => f.rule === 'heading-proximity-violation')).toHaveLength(0);
    });
  });

  describe('Q4 Multi-Platform Native Adapter Pipelines (Android / iOS / macOS)', () => {
    it('detects sibling-gap-inconsistent & block-gap-collapsed via Android parseAndroidUiAutomatorXml', () => {
      const xml = wrapAndroidHierarchy(
        `<node index="0" text="One" resource-id="com.demo:id/b1" class="android.widget.Button" package="com.demo" content-desc="" clickable="true" enabled="true" bounds="${androidBounds(16, 80, 80, 48)}" />
         <node index="1" text="Two" resource-id="com.demo:id/b2" class="android.widget.Button" package="com.demo" content-desc="" clickable="true" enabled="true" bounds="${androidBounds(104, 80, 80, 48)}" />
         <node index="2" text="Three" resource-id="com.demo:id/b3" class="android.widget.Button" package="com.demo" content-desc="" clickable="true" enabled="true" bounds="${androidBounds(192, 80, 80, 48)}" />
         <node index="3" text="Four" resource-id="com.demo:id/b4" class="android.widget.Button" package="com.demo" content-desc="" clickable="true" enabled="true" bounds="${androidBounds(286, 80, 80, 48)}" />
         <node index="4" text="" resource-id="com.demo:id/card_a" class="androidx.cardview.widget.CardView" package="com.demo" content-desc="" clickable="false" enabled="true" bounds="${androidBounds(16, 160, 358, 120)}" />
         <node index="5" text="" resource-id="com.demo:id/card_b" class="androidx.cardview.widget.CardView" package="com.demo" content-desc="" clickable="false" enabled="true" bounds="${androidBounds(16, 281, 358, 120)}" />`,
      );
      const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
      expect(parsed.atoms.length).toBeGreaterThanOrEqual(6);
      const res = analyzeSpacingAndGeometry(parsed.atoms, parsed.viewport, { platform: 'android', unit: 'dp' });
      expectExactFinding(res.findings, {
        rule: 'sibling-gap-inconsistent',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 6,
      });
      expectExactFinding(res.findings, {
        rule: 'block-gap-collapsed',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 1,
      });
    });

    it('detects sibling-gap-inconsistent & block-gap-collapsed via iOS parseIosAccessibilityTree and splits on thin separator', () => {
      const baseNodes = [
        { type: 'XCUIElementTypeButton', name: 'b1', label: 'A', frame: { x: 16, y: 100, width: 70, height: 44 } },
        { type: 'XCUIElementTypeButton', name: 'b2', label: 'B', frame: { x: 94, y: 100, width: 70, height: 44 } },
        { type: 'XCUIElementTypeButton', name: 'b3', label: 'C', frame: { x: 182, y: 100, width: 70, height: 44 } },
        {
          type: 'XCUIElementTypeGroup',
          name: 'card1',
          frame: { x: 16, y: 280, width: 361, height: 110 },
          children: [
            { type: 'XCUIElementTypeButton', name: 'c1a', label: 'X', frame: { x: 32, y: 296, width: 100, height: 44 } },
            { type: 'XCUIElementTypeButton', name: 'c1b', label: 'Y', frame: { x: 148, y: 296, width: 100, height: 44 } },
          ],
        },
        {
          type: 'XCUIElementTypeGroup',
          name: 'card2',
          frame: { x: 16, y: 390, width: 361, height: 110 },
          children: [
            { type: 'XCUIElementTypeButton', name: 'c2a', label: 'Z', frame: { x: 32, y: 406, width: 100, height: 44 } },
            { type: 'XCUIElementTypeButton', name: 'c2b', label: 'W', frame: { x: 148, y: 406, width: 100, height: 44 } },
          ],
        },
      ];
      const bad = parseIosAccessibilityTree(wrapIosApp(baseNodes));
      const badRes = analyzeSpacingAndGeometry(bad.atoms, bad.viewport, {
        platform: 'ios',
        unit: 'pt',
        separators: bad.pageMeta?.separatorRects,
      });
      expectExactFinding(badRes.findings, {
        rule: 'sibling-gap-inconsistent',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 5,
      });
      expectExactFinding(badRes.findings, {
        rule: 'block-gap-collapsed',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 0,
      });

      // Adding a 1pt vertical separator between b2 and b3 splits the gap run -> 0 sibling-gap-inconsistent
      const split = parseIosAccessibilityTree(wrapIosApp([
        ...baseNodes.slice(0, 3),
        { type: 'XCUIElementTypeOther', frame: { x: 172, y: 102, width: 1, height: 40 } },
      ]));
      expect(split.atoms.filter((a) => a.kind === 'control')).toHaveLength(3);
      expect(split.pageMeta?.separatorRects?.length).toBe(1);
      const splitRes = analyzeSpacingAndGeometry(split.atoms, split.viewport, {
        platform: 'ios', unit: 'pt', separators: split.pageMeta?.separatorRects,
      });
      expect(splitRes.findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(0);
    });

    it('detects sibling-gap, block-gap & heading-proximity via macOS extractMacOSAtoms and splits sibling run on AXSplitter', () => {
      const macBad = extractMacOSAtoms(buildMacCaptureResponse([
        { id: 'b1', role: 'AXButton', roleCategory: 'button', title: 'New', frame: box(40, 60, 80, 30) },
        { id: 'b2', role: 'AXButton', roleCategory: 'button', title: 'Open', frame: box(128, 60, 80, 30) },
        { id: 'b3', role: 'AXButton', roleCategory: 'button', title: 'Save', frame: box(228, 60, 80, 30) },
        { id: 'c1', role: 'AXGroup', roleCategory: 'card', identifier: 'top-panel', frame: box(40, 120, 400, 100) },
        { id: 'h2', role: 'AXHeading', roleCategory: 'heading', title: 'Details', frame: box(40, 228, 220, 24) },
        { id: 'c2', role: 'AXGroup', roleCategory: 'card', identifier: 'bot-panel', frame: box(40, 272, 400, 100) },
        { id: 'c3', role: 'AXGroup', roleCategory: 'card', identifier: 'stuck-panel', frame: box(40, 372, 400, 100) },
      ]));
      const resBad = analyzeSpacingAndGeometry(macBad.atoms, { width: 1000, height: 700 }, {
        platform: 'macos', unit: 'pt', separators: macBad.pageMeta.separatorRects,
      });
      expectExactFinding(resBad.findings, { rule: 'sibling-gap-inconsistent', subjectId: 'macos-b3', anchorId: 'macos-b2', axis: 'spacing', severity: 'error', deltaPx: 6 });
      expectExactFinding(resBad.findings, { rule: 'heading-proximity-violation', subjectId: 'macos-h2', anchorId: 'macos-c2', axis: 'spacing', severity: 'error', deltaPx: 12 });
      expectExactFinding(resBad.findings, { rule: 'block-gap-collapsed', subjectId: 'macos-c3', anchorId: 'macos-c2', axis: 'spacing', severity: 'error', deltaPx: 0 });

      // Inserting an AXSplitter between b2 and b3 splits the horizontal run -> 0 sibling-gap-inconsistent
      const macSplit = extractMacOSAtoms(buildMacCaptureResponse([
        { id: 'b1', role: 'AXButton', roleCategory: 'button', title: 'New', frame: box(40, 60, 80, 30) },
        { id: 'b2', role: 'AXButton', roleCategory: 'button', title: 'Open', frame: box(128, 60, 80, 30) },
        { id: 'sp', role: 'AXSplitter', roleCategory: 'other', frame: box(217, 60, 2, 30) },
        { id: 'b3', role: 'AXButton', roleCategory: 'button', title: 'Save', frame: box(228, 60, 80, 30) },
      ]));
      expect(macSplit.atoms.filter((a) => a.subKind === 'button' && !a.isEdgeHandle)).toHaveLength(3);
      expect(macSplit.pageMeta.separatorRects?.length).toBe(1);
      const resSplit = analyzeSpacingAndGeometry(macSplit.atoms, { width: 1000, height: 700 }, {
        platform: 'macos', unit: 'pt', separators: macSplit.pageMeta.separatorRects,
      });
      expect(resSplit.findings.filter((f) => f.rule === 'sibling-gap-inconsistent')).toHaveLength(0);
    });
  });
});
