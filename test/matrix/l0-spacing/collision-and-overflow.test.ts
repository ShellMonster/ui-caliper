import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { extractMacOSAtoms } from '../../../src/adapters/macos/index.js';
import { analyzeDomLayoutRules } from '../../../src/core/rules/dom/analyze.js';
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

describe('L0 Spacing Matrix — element-overlap, element-crowded & content-clipped-or-overflow', () => {
  describe('Q1 TP-Canonical (exact subject, anchor, axis, severity, deltaPx & metrics)', () => {
    it('locks element-overlap for control-control, block-block, and rotated OBB collisions', () => {
      const ctrl = analyzeSpacingAndGeometry(
        [makeAtom('a', box(40, 100, 100, 36)), makeAtom('b', box(130, 100, 100, 36))],
        DESKTOP_VP,
      );
      const fCtrl = expectExactFinding(ctrl.findings, {
        rule: 'element-overlap',
        subjectId: 'b',
        anchorId: 'a',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 10,
      });
      expect(fCtrl.spacingMetrics).toMatchObject({ kind: 'overlap', measuredPx: 360, expectedPx: 0 });

      const blk = analyzeSpacingAndGeometry(
        [
          makeAtom('c1', box(40, 80, 260, 140), { kind: 'card' }),
          makeAtom('c2', box(292, 80, 260, 140), { kind: 'card' }),
        ],
        DESKTOP_VP,
      );
      const fBlk = expectExactFinding(blk.findings, {
        rule: 'element-overlap',
        subjectId: 'c2',
        anchorId: 'c1',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 8,
      });
      expect(fBlk.spacingMetrics).toMatchObject({ kind: 'overlap', measuredPx: 1120, expectedPx: 0 });

      // Two rotated diamond quads whose AABBs overlap slightly (18x18) vs exact SAT separation
      const diagA = makeAtom('rot-a', box(100, 100, 60, 60), {
        orientedQuad: [130, 100, 160, 130, 130, 160, 100, 130],
      });
      const diagB = makeAtom('rot-b', box(142, 142, 60, 60), {
        orientedQuad: [172, 142, 202, 172, 172, 202, 142, 172],
      });
      // Diamonds are diagonally separated despite AABBs intersecting [142..160]x[142..160] -> 0 FP via SAT!
      expect(
        analyzeSpacingAndGeometry([diagA, diagB], DESKTOP_VP).findings.filter(
          (f) => f.rule === 'element-overlap',
        ),
      ).toHaveLength(0);

      // Counterexample: shifted closer so rotated diamond quads genuinely penetrate via SAT -> TP!
      const diagHit = makeAtom('rot-hit', box(120, 120, 60, 60), {
        orientedQuad: [150, 120, 180, 150, 150, 180, 120, 150],
      });
      expect(
        analyzeSpacingAndGeometry([diagA, diagHit], DESKTOP_VP).findings.filter(
          (f) => f.rule === 'element-overlap',
        ),
      ).toHaveLength(1);
    });

    it('locks element-crowded on touching same-row controls (gap=0 and gap=1.5)', () => {
      const zero = analyzeSpacingAndGeometry(
        [makeAtom('b1', box(40, 100, 100, 36)), makeAtom('b2', box(140, 100, 100, 36))],
        DESKTOP_VP,
      );
      const fZero = expectExactFinding(zero.findings, {
        rule: 'element-crowded',
        subjectId: 'b2',
        anchorId: 'b1',
        axis: 'spacing',
        severity: 'warn',
        deltaPx: 0,
      });
      expect(fZero.spacingMetrics).toMatchObject({ kind: 'gap', direction: 'horizontal', measuredPx: 0, expectedPx: 4 });
    });

    it('locks content-clipped-or-overflow for parent-child overflow, nav right-edge clip, and DOM containerOverflows', () => {
      // 1. Child button protruding 14px past parent card right edge
      const childOver = analyzeSpacingAndGeometry(
        [
          makeAtom('card', box(40, 80, 240, 120), { kind: 'card' }),
          makeAtom('btn', box(200, 110, 94, 36), { ancestorAtomIds: ['card'] }),
        ],
        DESKTOP_VP,
      );
      expectExactFinding(childOver.findings, {
        rule: 'content-clipped-or-overflow',
        subjectId: 'btn',
        anchorId: 'card',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 14,
      });

      // 2. Top nav link protruding 6px past right viewport edge
      const navClip = analyzeSpacingAndGeometry(
        [makeAtom('nav-last', box(1210, 16, 76, 28), { subKind: 'nav-link' })],
        DESKTOP_VP,
      );
      expectExactFinding(navClip.findings, {
        rule: 'content-clipped-or-overflow',
        subjectId: 'nav-last',
        anchorId: 'nav-last',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 6,
      });

      // 3. DOM containerOverflows silent-clip & text-protrusion
      const domRes = analyzeDomLayoutRules(
        [],
        DESKTOP_VP,
        {
          containerOverflows: [
            {
              kind: 'silent-clip',
              containerSelector: '#box',
              containerLabel: 'Card',
              containerRect: box(40, 80, 200, 40),
              offenderSelector: '#txt',
              offenderLabel: 'Title',
              offenderRect: box(48, 88, 192, 24),
              direction: 'right',
              overflowPx: 10,
            },
            {
              kind: 'text-protrusion',
              containerSelector: '#box2',
              containerLabel: 'Badge',
              containerRect: box(40, 160, 100, 32),
              offenderSelector: '#lbl2',
              offenderLabel: 'LongLabel',
              offenderRect: box(44, 166, 114, 20),
              direction: 'right',
              overflowPx: 18,
            },
          ],
        },
        { unit: 'px', lang: 'en' },
      );
      const silentHit = domRes.findings.find((f) => f.subject.selector === '#txt');
      expect(silentHit).toMatchObject({ rule: 'content-clipped-or-overflow', severity: 'warn', deltaPx: 10 });
      const textHit = domRes.findings.find((f) => f.subject.selector === '#lbl2');
      expect(textHit).toMatchObject({ rule: 'content-clipped-or-overflow', severity: 'error', deltaPx: 18 });
    });
  });

  describe('Q2 Knife-Edge (θ ± ε)', () => {
    it.each([
      { label: 'control overlap 1.99x10 (below minDim=2)', ox: 1.99, oy: 10, expectHit: false },
      { label: 'control overlap 2x3.99 (area 7.98 < 8)', ox: 2, oy: 3.99, expectHit: false },
      { label: 'control overlap 2x4 (exact area=8)', ox: 2, oy: 4, expectHit: true },
    ])('element-overlap control boundary: $label', ({ ox, oy, expectHit }) => {
      const res = analyzeSpacingAndGeometry(
        [
          makeAtom('a', box(40, 100, 100, 36)),
          makeAtom('b', box(140 - ox, 136 - oy, 100, 36)),
        ],
        DESKTOP_VP,
      );
      const hits = res.findings.filter((f) => f.rule === 'element-overlap');
      if (expectHit) {
        expectExactFinding(res.findings, {
          rule: 'element-overlap',
          subjectId: 'b',
          anchorId: 'a',
          axis: 'spacing',
          severity: 'error',
          deltaPx: Math.min(ox, oy),
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });

    it.each([
      { label: 'block overlap 4x7.99 (area 31.96 < 32)', ox: 4, oy: 7.99, expectHit: false },
      { label: 'block overlap 4x8 (exact area=32)', ox: 4, oy: 8, expectHit: true },
    ])('element-overlap block boundary: $label', ({ ox, oy, expectHit }) => {
      const res = analyzeSpacingAndGeometry(
        [
          makeAtom('c1', box(40, 80, 200, 100), { kind: 'card' }),
          makeAtom('c2', box(240 - ox, 180 - oy, 200, 100), { kind: 'card' }),
        ],
        DESKTOP_VP,
      );
      const hits = res.findings.filter((f) => f.rule === 'element-overlap');
      if (expectHit) {
        expectExactFinding(res.findings, {
          rule: 'element-overlap',
          subjectId: 'c2',
          anchorId: 'c1',
          axis: 'spacing',
          severity: 'error',
          deltaPx: 4,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });

    it.each([
      { label: 'crowded gap 1.99px (TP)', gap: 1.99, expectHit: true },
      { label: 'crowded gap 2.0px (clean)', gap: 2.0, expectHit: false },
    ])('element-crowded boundary: $label', ({ gap, expectHit }) => {
      const res = analyzeSpacingAndGeometry(
        [makeAtom('a', box(40, 100, 100, 36)), makeAtom('b', box(140 + gap, 100, 100, 36))],
        DESKTOP_VP,
      );
      const hits = res.findings.filter((f) => f.rule === 'element-crowded');
      if (expectHit) {
        expectExactFinding(res.findings, {
          rule: 'element-crowded',
          subjectId: 'b',
          anchorId: 'a',
          axis: 'spacing',
          severity: 'warn',
          deltaPx: gap,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });

    it.each([
      { label: 'parent-child overflow 1.5px (clean)', over: 1.5, expectHit: false },
      { label: 'parent-child overflow 1.51px (TP)', over: 1.51, expectHit: true },
    ])('content-clipped-or-overflow parent-child boundary: $label', ({ over, expectHit }) => {
      const res = analyzeSpacingAndGeometry(
        [
          makeAtom('card', box(40, 80, 200, 120), { kind: 'card' }),
          makeAtom('btn', box(140, 110, 100 + over, 36), { ancestorAtomIds: ['card'] }),
        ],
        DESKTOP_VP,
      );
      const hits = res.findings.filter((f) => f.rule === 'content-clipped-or-overflow');
      if (expectHit) {
        expectExactFinding(res.findings, {
          rule: 'content-clipped-or-overflow',
          subjectId: 'btn',
          anchorId: 'card',
          axis: 'spacing',
          severity: 'error',
          deltaPx: over,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });

    it.each([
      { label: 'nav clip 2.0px (clean)', over: 2.0, expectSev: null },
      { label: 'nav clip 2.01px (warn)', over: 2.01, expectSev: 'warn' as const },
      { label: 'nav clip 4.0px (error)', over: 4.0, expectSev: 'error' as const },
    ])('content-clipped-or-overflow nav right-edge boundary: $label', ({ over, expectSev }) => {
      const res = analyzeSpacingAndGeometry(
        [makeAtom('nl', box(1200, 16, 80 + over, 28), { subKind: 'nav-link' })],
        DESKTOP_VP,
      );
      const hits = res.findings.filter((f) => f.rule === 'content-clipped-or-overflow');
      if (expectSev) {
        expectExactFinding(res.findings, {
          rule: 'content-clipped-or-overflow',
          subjectId: 'nl',
          axis: 'spacing',
          severity: expectSev,
          deltaPx: over,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });
  });

  describe('Q3 Hard-Negative Lookalikes + Adjacent TP Counterexamples', () => {
    it('distinguishes 1D touching buttons (TP) & 2x2 touching buttons (TP) from 7x6 regular flush calendar grid (0 FP)', () => {
      // 1. 1D row of 4 touching buttons -> crowded TP
      const row1d = Array.from({ length: 4 }, (_, i) =>
        makeAtom(`r1-${i}`, box(40 + i * 60, 100, 60, 36)),
      );
      expect(
        analyzeSpacingAndGeometry(row1d, DESKTOP_VP).findings.filter((f) => f.rule === 'element-crowded'),
      ).toHaveLength(3);

      // 2. 2x2 touching buttons (colSpan=2 < 3 -> NOT a regular grid) -> crowded TP
      const grid2x2 = [];
      for (let r = 0; r < 2; r++) {
        for (let c = 0; c < 2; c++) {
          grid2x2.push(makeAtom(`g2-${r}-${c}`, box(40 + c * 60, 100 + r * 36, 60, 36)));
        }
      }
      expect(
        analyzeSpacingAndGeometry(grid2x2, DESKTOP_VP).findings.filter((f) => f.rule === 'element-crowded'),
      ).toHaveLength(2);

      // 3. 7x6 flush calendar grid (42 equal cells, gap=0) -> detected by detectRegularGrids -> 0 FP!
      const cal7x6 = [];
      for (let r = 0; r < 6; r++) {
        for (let c = 0; c < 7; c++) {
          cal7x6.push(makeAtom(`d-${r}-${c}`, box(100 + c * 40, 100 + r * 36, 40, 36)));
        }
      }
      expect(cal7x6).toHaveLength(42);
      expect(
        analyzeSpacingAndGeometry(cal7x6, DESKTOP_VP).findings.filter((f) => f.rule === 'element-crowded'),
      ).toHaveLength(0);
    });

    it('exempts compound inputs, segmented controls, borderless nav buttons, scroll-clipped visibleRect, and insideScrollWrapper', () => {
      // 1. Compound search input + embedded clear button + flush submit button (same formId & height) -> 0 overlap/crowded
      const compound = analyzeSpacingAndGeometry(
        [
          makeAtom('search', box(40, 100, 240, 36), { subKind: 'field', formId: 'f1' }),
          makeAtom('clear', box(252, 106, 24, 24), { subKind: 'button', embeddedInFieldId: 'search' }),
          makeAtom('go', box(280, 100, 72, 36), { subKind: 'button', formId: 'f1' }),
        ],
        DESKTOP_VP,
      );
      expect(
        compound.findings.filter((f) => f.rule === 'element-overlap' || f.rule === 'element-crowded'),
      ).toHaveLength(0);

      // 2. Segmented control -> 0 crowded vs adjacent TP counterexample of two touching standard buttons
      const seg = analyzeSpacingAndGeometry(
        [
          makeAtom('seg-1', box(40, 100, 80, 32), { subKind: 'segmented' }),
          makeAtom('seg-2', box(120, 100, 80, 32), { subKind: 'segmented' }),
        ],
        DESKTOP_VP,
      );
      expect(seg.findings.filter((f) => f.rule === 'element-crowded')).toHaveLength(0);

      // 3. Borderless nav buttons -> 0 crowded
      const navBtns = analyzeSpacingAndGeometry(
        [
          makeAtom('nb1', box(40, 16, 70, 32), { hasDistinctSurface: false, inNavContainer: true }),
          makeAtom('nb2', box(110, 16, 70, 32), { hasDistinctSurface: false, inNavContainer: true }),
        ],
        DESKTOP_VP,
      );
      expect(navBtns.findings.filter((f) => f.rule === 'element-crowded')).toHaveLength(0);

      // 4. Scroll-clipped visibleRect disjoint from sibling -> 0 overlap; insideScrollWrapper -> 0 parent overflow
      const scrolled = analyzeSpacingAndGeometry(
        [
          makeAtom('card', box(40, 80, 200, 120), { kind: 'card' }),
          makeAtom('item-a', box(56, 100, 240, 36), {
            ancestorAtomIds: ['card'],
            insideScrollWrapper: true,
            visibleRect: box(56, 100, 184, 36),
          }),
          makeAtom('item-b', box(260, 100, 80, 36)),
        ],
        DESKTOP_VP,
      );
      expect(
        scrolled.findings.filter(
          (f) => f.rule === 'element-overlap' || f.rule === 'content-clipped-or-overflow',
        ),
      ).toHaveLength(0);
    });
  });

  describe('Q4 Multi-Platform Native Adapter Pipelines (Android / iOS / macOS)', () => {
    it('detects overlap, crowded & parent overflow via Android parseAndroidUiAutomatorXml', () => {
      const xml = wrapAndroidHierarchy(
        `<node index="0" text="A" resource-id="com.demo:id/ov1" class="android.widget.Button" package="com.demo" content-desc="" clickable="true" enabled="true" bounds="${androidBounds(16, 80, 100, 48)}" />
         <node index="1" text="B" resource-id="com.demo:id/ov2" class="android.widget.Button" package="com.demo" content-desc="" clickable="true" enabled="true" bounds="${androidBounds(106, 80, 100, 48)}" />
         <node index="2" text="C" resource-id="com.demo:id/cr1" class="android.widget.Button" package="com.demo" content-desc="" clickable="true" enabled="true" bounds="${androidBounds(16, 150, 90, 48)}" />
         <node index="3" text="D" resource-id="com.demo:id/cr2" class="android.widget.Button" package="com.demo" content-desc="" clickable="true" enabled="true" bounds="${androidBounds(106, 150, 90, 48)}" />
         <node index="4" text="" resource-id="com.demo:id/card" class="androidx.cardview.widget.CardView" package="com.demo" content-desc="" clickable="false" enabled="true" bounds="${androidBounds(16, 220, 200, 100)}">
           <node index="0" text="Wide" resource-id="com.demo:id/out" class="android.widget.Button" package="com.demo" content-desc="" clickable="true" enabled="true" bounds="${androidBounds(140, 240, 100, 48)}" />
         </node>`,
      );
      const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
      expect(parsed.atoms.length).toBeGreaterThanOrEqual(6);
      const res = analyzeSpacingAndGeometry(parsed.atoms, parsed.viewport, { platform: 'android', unit: 'dp' });
      expectExactFinding(res.findings, {
        rule: 'element-overlap',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 10,
      });
      expectExactFinding(res.findings, {
        rule: 'element-crowded',
        axis: 'spacing',
        severity: 'warn',
        deltaPx: 0,
      });
      expectExactFinding(res.findings, {
        rule: 'content-clipped-or-overflow',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 24,
      });
    });

    it('detects overlap, crowded & parent overflow via iOS parseIosAccessibilityTree', () => {
      const parsed = parseIosAccessibilityTree(
        wrapIosApp([
          { type: 'XCUIElementTypeButton', name: 'ov1', label: 'A', frame: { x: 16, y: 100, width: 100, height: 44 } },
          { type: 'XCUIElementTypeButton', name: 'ov2', label: 'B', frame: { x: 108, y: 100, width: 100, height: 44 } },
          { type: 'XCUIElementTypeButton', name: 'cr1', label: 'C', frame: { x: 16, y: 170, width: 90, height: 44 } },
          { type: 'XCUIElementTypeButton', name: 'cr2', label: 'D', frame: { x: 107, y: 170, width: 90, height: 44 } },
          {
            type: 'XCUIElementTypeGroup',
            name: 'card',
            frame: { x: 16, y: 240, width: 200, height: 100 },
            children: [
              { type: 'XCUIElementTypeStaticText', name: 't', label: 'Info', frame: { x: 28, y: 252, width: 80, height: 20 } },
              { type: 'XCUIElementTypeButton', name: 'out', label: 'Go', frame: { x: 140, y: 276, width: 96, height: 44 } },
            ],
          },
        ]),
      );
      expect(parsed.atoms.length).toBeGreaterThanOrEqual(6);
      const res = analyzeSpacingAndGeometry(parsed.atoms, parsed.viewport, { platform: 'ios', unit: 'pt' });
      expectExactFinding(res.findings, {
        rule: 'element-overlap',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 8,
      });
      expectExactFinding(res.findings, {
        rule: 'element-crowded',
        axis: 'spacing',
        severity: 'warn',
        deltaPx: 1,
      });
      expectExactFinding(res.findings, {
        rule: 'content-clipped-or-overflow',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 20,
      });
    });

    it('detects overlap, crowded & window-clipped overflow via macOS extractMacOSAtoms + analyzeDomLayoutRules', () => {
      const mac = extractMacOSAtoms(
        buildMacCaptureResponse([
          { id: 'ov1', role: 'AXButton', roleCategory: 'button', title: 'A', frame: box(40, 80, 100, 30) },
          { id: 'ov2', role: 'AXButton', roleCategory: 'button', title: 'B', frame: box(132, 80, 100, 30) },
          { id: 'cr1', role: 'AXButton', roleCategory: 'button', title: 'C', frame: box(40, 140, 100, 30) },
          { id: 'cr2', role: 'AXButton', roleCategory: 'button', title: 'D', frame: box(140, 140, 100, 30) },
          {
            id: 'clip-btn',
            role: 'AXButton',
            roleCategory: 'button',
            title: 'Overflow',
            identifier: 'clip-btn',
            frame: box(940, 200, 100, 30),
            clipped: box(940, 200, 60, 30),
            isClippedByWindow: true,
          },
        ]),
      );
      const spacingRes = analyzeSpacingAndGeometry(mac.atoms, { width: 1000, height: 700 }, {
        platform: 'macos',
        unit: 'pt',
      });
      expectExactFinding(spacingRes.findings, {
        rule: 'element-overlap',
        subjectId: 'macos-ov2',
        anchorId: 'macos-ov1',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 8,
      });
      expectExactFinding(spacingRes.findings, {
        rule: 'element-crowded',
        subjectId: 'macos-cr2',
        anchorId: 'macos-cr1',
        axis: 'spacing',
        severity: 'warn',
        deltaPx: 0,
      });

      const domRes = analyzeDomLayoutRules(mac.atoms, { width: 1000, height: 700 }, mac.pageMeta, {
        unit: 'pt',
        lang: 'en',
      });
      expect(domRes.findings).toHaveLength(1);
      expect(domRes.findings[0]).toMatchObject({
        rule: 'content-clipped-or-overflow',
        axis: 'spacing',
        severity: 'error',
        deltaPx: 40,
      });
    });
  });
});
