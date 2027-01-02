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

function makePaddedCard(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  pad: { l: number; r: number; t: number; b: number },
  cardExtra: Record<string, unknown> = {},
  childExtra: Record<string, unknown> = {},
) {
  const card = makeAtom(id, box(left, top, width, height), { kind: 'card', ...cardExtra });
  const child = makeAtom(
    `${id}-child`,
    box(left + pad.l, top + pad.t, width - pad.l - pad.r, height - pad.t - pad.b),
    {
      kind: 'control',
      subKind: 'button',
      ancestorAtomIds: [id],
      ...childExtra,
    },
  );
  return [card, child];
}

describe('L0 Spacing Matrix — card-padding-asymmetry, card-padding-vertical-asymmetry & card-padding-inconsistent', () => {
  describe('Q1 TP-Canonical (exact subject, anchor, axis, severity, signed deltaPx)', () => {
    it('locks card-padding-asymmetry positive (error) and negative (warn) contracts', () => {
      const pos = analyzeSpacingAndGeometry(
        makePaddedCard('c1', 40, 80, 300, 140, { l: 16, r: 10, t: 16, b: 16 }),
        DESKTOP_VP,
      );
      expectExactFinding(pos.findings, {
        rule: 'card-padding-asymmetry',
        subjectId: 'c1',
        anchorId: 'c1',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 6,
      });

      const neg = analyzeSpacingAndGeometry(
        makePaddedCard('c1', 40, 80, 300, 140, { l: 16, r: 19, t: 16, b: 16 }),
        DESKTOP_VP,
      );
      expectExactFinding(neg.findings, {
        rule: 'card-padding-asymmetry',
        subjectId: 'c1',
        anchorId: 'c1',
        axis: 'spacing',
        severity: 'warn',
        deltaPx: -3,
      });
    });

    it('locks card-padding-vertical-asymmetry (balanced-band warn/error + cramped-edge error)', () => {
      const warnCase = analyzeSpacingAndGeometry(
        makePaddedCard('c1', 40, 80, 300, 140, { l: 16, r: 16, t: 16, b: 12 }),
        DESKTOP_VP,
      );
      expectExactFinding(warnCase.findings, {
        rule: 'card-padding-vertical-asymmetry',
        subjectId: 'c1',
        anchorId: 'c1',
        axis: 'spacing',
        severity: 'warn',
        deltaPx: 4,
      });

      const crampedTop = analyzeSpacingAndGeometry(
        makePaddedCard('c1', 40, 80, 300, 140, { l: 16, r: 16, t: 2, b: 16 }),
        DESKTOP_VP,
      );
      expectExactFinding(crampedTop.findings, {
        rule: 'card-padding-vertical-asymmetry',
        subjectId: 'c1',
        anchorId: 'c1',
        axis: 'spacing',
        severity: 'error',
        deltaPx: -14,
      });
    });

    it('locks card-padding-inconsistent across 3 peer cards and 2 peer cards', () => {
      const three = analyzeSpacingAndGeometry(
        [
          ...makePaddedCard('c1', 40, 80, 260, 120, { l: 16, r: 16, t: 16, b: 16 }),
          ...makePaddedCard('c2', 40, 220, 260, 120, { l: 16, r: 16, t: 16, b: 16 }),
          ...makePaddedCard('c3', 40, 360, 260, 120, { l: 22, r: 22, t: 16, b: 16 }),
        ],
        DESKTOP_VP,
      );
      // Both left & right drift by +6 against median 16 -> merged into 1 finding with signed delta +6
      const hits = three.findings.filter((f) => f.rule === 'card-padding-inconsistent');
      expect(hits.length).toBeGreaterThanOrEqual(1);
      expect(hits.every((f) => f.subject.id === 'c3' && f.severity === 'error' && f.deltaPx === 6)).toBe(true);

      const two = analyzeSpacingAndGeometry(
        [
          ...makePaddedCard('a', 40, 80, 260, 120, { l: 12, r: 12, t: 12, b: 12 }),
          ...makePaddedCard('b', 40, 220, 260, 120, { l: 18, r: 18, t: 12, b: 12 }),
        ],
        DESKTOP_VP,
      );
      const twoHits = two.findings.filter((f) => f.rule === 'card-padding-inconsistent');
      expect(twoHits.length).toBeGreaterThanOrEqual(1);
      expect(twoHits[0].subject.id).toBe('b');
      expect(twoHits[0].anchor.id).toBe('a');
      expect(twoHits[0].deltaPx).toBe(6);
      expect(twoHits[0].severity).toBe('error');
    });
  });

  describe('Q2 Knife-Edge (θ ± ε)', () => {
    it.each([
      { label: 'horiz diff 2.49px (clean)', diff: 2.49, expectSev: null },
      { label: 'horiz diff 2.5px (exact warn)', diff: 2.5, expectSev: 'warn' as const },
      { label: 'horiz diff 5.99px (upper warn)', diff: 5.99, expectSev: 'warn' as const },
      { label: 'horiz diff 6.0px (exact error)', diff: 6.0, expectSev: 'error' as const },
      { label: 'horiz diff 24.0px (exact max)', diff: 24.0, expectSev: 'error' as const },
      { label: 'horiz diff 24.01px (beyond max)', diff: 24.01, expectSev: null },
    ])('card-padding-asymmetry boundary: $label', ({ diff, expectSev }) => {
      const res = analyzeSpacingAndGeometry(
        makePaddedCard('c1', 40, 80, 300, 140, { l: 10 + diff, r: 10, t: 16, b: 16 }),
        DESKTOP_VP,
      );
      const hits = res.findings.filter((f) => f.rule === 'card-padding-asymmetry');
      if (expectSev) {
        expectExactFinding(res.findings, {
          rule: 'card-padding-asymmetry',
          subjectId: 'c1',
          anchorId: 'c1',
          axis: 'spacing',
          severity: expectSev,
          deltaPx: diff,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });

    it.each([
      { label: 'vert diff 2.99px (clean)', diff: 2.99, expectSev: null },
      { label: 'vert diff 3.0px (exact warn)', diff: 3.0, expectSev: 'warn' as const },
      { label: 'vert diff 7.99px (upper warn)', diff: 7.99, expectSev: 'warn' as const },
      { label: 'vert diff 8.0px (exact error)', diff: 8.0, expectSev: 'error' as const },
      { label: 'vert diff 24.0px (exact max)', diff: 24.0, expectSev: 'error' as const },
      { label: 'vert diff 24.01px (beyond max)', diff: 24.01, expectSev: null },
    ])('card-padding-vertical-asymmetry boundary: $label', ({ diff, expectSev }) => {
      const res = analyzeSpacingAndGeometry(
        makePaddedCard('c1', 40, 80, 300, 160, { l: 16, r: 16, t: 10 + diff, b: 10 }),
        DESKTOP_VP,
      );
      const hits = res.findings.filter((f) => f.rule === 'card-padding-vertical-asymmetry');
      if (expectSev) {
        expectExactFinding(res.findings, {
          rule: 'card-padding-vertical-asymmetry',
          subjectId: 'c1',
          anchorId: 'c1',
          axis: 'spacing',
          severity: expectSev,
          deltaPx: diff,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });

    it.each([
      { label: 'cross-card delta 2.49px (clean)', delta: 2.49, expectSev: null },
      { label: 'cross-card delta 2.5px (exact warn)', delta: 2.5, expectSev: 'warn' as const },
      { label: 'cross-card delta 6.0px (exact error)', delta: 6.0, expectSev: 'error' as const },
      { label: 'cross-card delta 16.0px (exact max)', delta: 16.0, expectSev: 'error' as const },
      { label: 'cross-card delta 16.01px (beyond max)', delta: 16.01, expectSev: null },
    ])('card-padding-inconsistent 3-card boundary: $label', ({ delta, expectSev }) => {
      const res = analyzeSpacingAndGeometry(
        [
          ...makePaddedCard('c1', 40, 60, 260, 120, { l: 16, r: 16, t: 16, b: 16 }),
          ...makePaddedCard('c2', 40, 200, 260, 120, { l: 16, r: 16, t: 16, b: 16 }),
          ...makePaddedCard('c3', 40, 340, 260, 120, { l: 16 + delta, r: 16 + delta, t: 16, b: 16 }),
        ],
        DESKTOP_VP,
      );
      const hits = res.findings.filter((f) => f.rule === 'card-padding-inconsistent');
      if (expectSev) {
        expect(hits.length).toBeGreaterThanOrEqual(1);
        expect(hits[0].subject.id).toBe('c3');
        expect(hits[0].severity).toBe(expectSev);
        expect(Math.abs(hits[0].deltaPx - delta)).toBeLessThanOrEqual(0.05);
      } else {
        expect(hits).toHaveLength(0);
      }
    });
  });

  describe('Q3 Hard-Negative Lookalikes + Adjacent TP Counterexamples', () => {
    it('exempts corner dismiss × button (isCornerDismissButton) from skewing card padding while catching non-dismiss corner buttons', () => {
      const base = makePaddedCard('modal', 100, 100, 320, 180, { l: 20, r: 20, t: 20, b: 20 });
      const dismissBtn = makeAtom('close-x', box(392, 106, 22, 22), {
        subKind: 'button',
        controlTag: 'icon-button',
        ancestorAtomIds: ['modal'],
        isCornerDismissButton: true,
      });
      const clean = analyzeSpacingAndGeometry([...base, dismissBtn], DESKTOP_VP);
      expect(
        clean.findings.filter(
          (f) => f.rule === 'card-padding-asymmetry' || f.rule === 'card-padding-vertical-asymmetry',
        ),
      ).toHaveLength(0);

      // Adjacent TP counterexample: same position WITHOUT isCornerDismissButton skews right & top padding!
      const regularBtn = { ...dismissBtn, isCornerDismissButton: false };
      const bad = analyzeSpacingAndGeometry([...base, regularBtn], DESKTOP_VP);
      expectExactFinding(bad.findings, {
        rule: 'card-padding-asymmetry',
        subjectId: 'modal',
        anchorId: 'modal',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 14,
      });
      expectExactFinding(bad.findings, {
        rule: 'card-padding-vertical-asymmetry',
        subjectId: 'modal',
        anchorId: 'modal',
        axis: 'spacing',
        severity: 'error',
        deltaPx: -14,
      });
    });

    it('exempts equal-height flex-stretched sibling cards with extra bottom whitespace, while catching unstretched single card', () => {
      const stretchedRow = analyzeSpacingAndGeometry(
        [
          ...makePaddedCard('short-card', 40, 80, 260, 200, { l: 16, r: 16, t: 16, b: 40 }),
          ...makePaddedCard('tall-card', 320, 80, 260, 200, { l: 16, r: 16, t: 16, b: 16 }),
        ],
        DESKTOP_VP,
      );
      expect(
        stretchedRow.findings.filter(
          (f) => f.rule === 'card-padding-vertical-asymmetry' || f.rule === 'card-padding-inconsistent',
        ),
      ).toHaveLength(0);

      // Adjacent TP counterexample: same short card standalone (not stretched to match a sibling) -> TP!
      const standalone = analyzeSpacingAndGeometry(
        makePaddedCard('short-card', 40, 80, 260, 200, { l: 16, r: 16, t: 16, b: 40 }),
        DESKTOP_VP,
      );
      expectExactFinding(standalone.findings, {
        rule: 'card-padding-vertical-asymmetry',
        subjectId: 'short-card',
        anchorId: 'short-card',
        axis: 'spacing',
        severity: 'error',
        deltaPx: -24,
      });
    });

    it('stratifies cross-card padding by aside vs main, interactive vs content, depth, and scale ratio > 2.5', () => {
      // 1. Sidebar compact card (pad 12) vs main wide card (pad 24) -> separate tiers -> 0 FP
      const asideVsMain = analyzeSpacingAndGeometry(
        [
          ...makePaddedCard('aside-c', 16, 80, 220, 140, { l: 12, r: 12, t: 12, b: 12 }, { inAsideContainer: true }),
          ...makePaddedCard('main-c', 280, 80, 360, 140, { l: 24, r: 24, t: 24, b: 24 }),
        ],
        DESKTOP_VP,
      );
      expect(asideVsMain.findings.filter((f) => f.rule === 'card-padding-inconsistent')).toHaveLength(0);

      // 2. Interactive card (with button) vs content-only card (with heading) -> separate tiers -> 0 FP
      const interVsContent = analyzeSpacingAndGeometry(
        [
          ...makePaddedCard('btn-c', 40, 80, 260, 120, { l: 12, r: 12, t: 12, b: 12 }),
          ...makePaddedCard('txt-c', 40, 220, 260, 120, { l: 20, r: 20, t: 20, b: 20 }, {}, { kind: 'heading', subKind: 'heading' }),
        ],
        DESKTOP_VP,
      );
      expect(interVsContent.findings.filter((f) => f.rule === 'card-padding-inconsistent')).toHaveLength(0);

      // 3. Flush top media card -> 0 vertical asymmetry; indented tree card -> 0 horizontal asymmetry
      const mediaAndTree = analyzeSpacingAndGeometry(
        [
          ...makePaddedCard('media-c', 40, 80, 260, 160, { l: 16, r: 16, t: 0, b: 20 }, { hasFlushTopMedia: true }),
          ...makePaddedCard('tree-c', 340, 80, 260, 160, { l: 28, r: 12, t: 16, b: 16 }, { role: 'tree' }),
        ],
        DESKTOP_VP,
      );
      expect(
        mediaAndTree.findings.filter(
          (f) => f.rule === 'card-padding-asymmetry' || f.rule === 'card-padding-vertical-asymmetry',
        ),
      ).toHaveLength(0);
    });
  });

  describe('Q4 Multi-Platform Native Adapter Pipelines (Android / iOS / macOS)', () => {
    it('detects card padding asymmetry & cross-card inconsistency via Android parseAndroidUiAutomatorXml', () => {
      const xml = wrapAndroidHierarchy(
        `<node index="0" text="" resource-id="com.demo:id/card_1" class="androidx.cardview.widget.CardView" package="com.demo" content-desc="" clickable="false" enabled="true" bounds="${androidBounds(16, 80, 358, 120)}">
           <node index="0" text="Action 1" resource-id="com.demo:id/b1" class="android.widget.Button" package="com.demo" content-desc="" clickable="true" enabled="true" bounds="${androidBounds(32, 96, 326, 88)}" />
         </node>
         <node index="1" text="" resource-id="com.demo:id/card_2" class="androidx.cardview.widget.CardView" package="com.demo" content-desc="" clickable="false" enabled="true" bounds="${androidBounds(16, 220, 358, 120)}">
           <node index="0" text="Action 2" resource-id="com.demo:id/b2" class="android.widget.Button" package="com.demo" content-desc="" clickable="true" enabled="true" bounds="${androidBounds(40, 232, 318, 92)}" />
         </node>`,
      );
      const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
      expect(parsed.atoms.filter((a) => a.kind === 'card')).toHaveLength(2);
      const res = analyzeSpacingAndGeometry(parsed.atoms, parsed.viewport, { platform: 'android', unit: 'dp' });
      // card_2: padLeft=24, padRight=16 -> +8 error; padTop=12, padBottom=16 -> -4 warn; cross-card left 24 vs 16 -> +8 error
      expectExactFinding(res.findings, {
        rule: 'card-padding-asymmetry',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 8,
      });
      expectExactFinding(res.findings, {
        rule: 'card-padding-vertical-asymmetry',
        axis: 'spacing',
        severity: 'warn',
        deltaPx: -4,
      });
      expectExactFinding(res.findings, {
        rule: 'card-padding-inconsistent',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 8,
      });
    });

    it('detects all 3 card padding rules via iOS parseIosAccessibilityTree', () => {
      const parsed = parseIosAccessibilityTree(
        wrapIosApp([
          {
            type: 'XCUIElementTypeGroup',
            name: 'card_1',
            frame: { x: 16, y: 100, width: 360, height: 120 },
            children: [
              { type: 'XCUIElementTypeButton', name: 'b1a', label: 'A', frame: { x: 32, y: 116, width: 140, height: 88 } },
              { type: 'XCUIElementTypeButton', name: 'b1b', label: 'B', frame: { x: 220, y: 116, width: 140, height: 88 } },
            ],
          },
          {
            type: 'XCUIElementTypeGroup',
            name: 'card_2',
            frame: { x: 16, y: 240, width: 360, height: 120 },
            children: [
              { type: 'XCUIElementTypeButton', name: 'b2a', label: 'C', frame: { x: 40, y: 252, width: 140, height: 88 } },
              { type: 'XCUIElementTypeButton', name: 'b2b', label: 'D', frame: { x: 220, y: 252, width: 140, height: 88 } },
            ],
          },
        ]),
      );
      expect(parsed.atoms.filter((a) => a.kind === 'card')).toHaveLength(2);
      const res = analyzeSpacingAndGeometry(parsed.atoms, parsed.viewport, { platform: 'ios', unit: 'pt' });
      expectExactFinding(res.findings, {
        rule: 'card-padding-asymmetry',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 8,
      });
      expectExactFinding(res.findings, {
        rule: 'card-padding-vertical-asymmetry',
        axis: 'spacing',
        severity: 'error',
        deltaPx: -8,
      });
      expectExactFinding(res.findings, {
        rule: 'card-padding-inconsistent',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 8,
      });
    });

    it('detects all 3 card padding rules via macOS extractMacOSAtoms', () => {
      const mac = extractMacOSAtoms(
        buildMacCaptureResponse([
          {
            id: 'card-1',
            role: 'AXGroup',
            roleCategory: 'card',
            identifier: 'card-1',
            frame: box(40, 80, 320, 120),
            children: [
              { id: 'b1', role: 'AXButton', roleCategory: 'button', title: 'Save', frame: box(56, 96, 288, 88) },
            ],
          },
          {
            id: 'card-2',
            role: 'AXGroup',
            roleCategory: 'card',
            identifier: 'card-2',
            frame: box(40, 220, 320, 120),
            children: [
              { id: 'b2', role: 'AXButton', roleCategory: 'button', title: 'Apply', frame: box(64, 230, 280, 88) },
            ],
          },
        ]),
      );
      expect(mac.atoms.filter((a) => a.kind === 'card')).toHaveLength(2);
      const res = analyzeSpacingAndGeometry(mac.atoms, { width: 1000, height: 700 }, { platform: 'macos', unit: 'pt' });
      expectExactFinding(res.findings, {
        rule: 'card-padding-asymmetry',
        subjectId: 'macos-card-2',
        anchorId: 'macos-card-2',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 8,
      });
      expectExactFinding(res.findings, {
        rule: 'card-padding-vertical-asymmetry',
        subjectId: 'macos-card-2',
        anchorId: 'macos-card-2',
        axis: 'spacing',
        severity: 'error',
        deltaPx: -12,
      });
      const crossHits = res.findings.filter((f) => f.rule === 'card-padding-inconsistent');
      expect(crossHits).toHaveLength(3);
      const leftCross = crossHits.find((f) => f.spacingMetrics?.direction === 'left');
      expect(leftCross).toMatchObject({ axis: 'spacing', severity: 'error', deltaPx: 8 });
      expect(leftCross?.subject.id).toBe('macos-card-2');
      expect(leftCross?.anchor.id).toBe('macos-card-1');
      const topCross = crossHits.find((f) => f.spacingMetrics?.direction === 'top');
      expect(topCross).toMatchObject({ axis: 'spacing', severity: 'error', deltaPx: -6 });
      const botCross = crossHits.find((f) => f.spacingMetrics?.direction === 'bottom');
      expect(botCross).toMatchObject({ axis: 'spacing', severity: 'error', deltaPx: 6 });
    });
  });
});
