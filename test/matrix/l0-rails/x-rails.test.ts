import { describe, expect, it } from 'vitest';
import { parseAndroidUiAutomatorXml } from '../../../src/adapters/android/extract.js';
import { parseIosAccessibilityTree } from '../../../src/adapters/ios/extract.js';
import { extractMacOSAtoms } from '../../../src/adapters/macos/index.js';
import { analyzeRailGrid } from '../../../src/core/rails/analyze.js';
import {
  androidBounds,
  box,
  buildMacCaptureResponse,
  DESKTOP_VP,
  expectExactFinding,
  makeAtom,
  wrapAndroidHierarchy,
  wrapIosApp,
} from './_fixtures.js';

function makeFieldColumn(lefts: readonly number[], widths: readonly number[] = [240, 240, 240]) {
  return lefts.map((l, i) =>
    makeAtom(`fld-${i}`, box(l, 80 + i * 56, widths[i] ?? 240, 36), {
      kind: 'control',
      subKind: 'field',
      tag: 'input',
    }),
  );
}

describe('L0 Rails Matrix — x-rail-left-drift & x-rail-right-drift', () => {
  describe('Q1 TP-Canonical (exact subject, anchor, axis, severity, signed deltaPx, decisions)', () => {
    it('locks same-region x-rail-left-drift (+4px right and -4px left) and decision metadata', () => {
      const pos = analyzeRailGrid(makeFieldColumn([100, 100, 104], [240, 240, 236]), DESKTOP_VP);
      expectExactFinding(pos.findings, {
        rule: 'x-rail-left-drift',
        subjectId: 'fld-2',
        anchorId: 'fld-0',
        axis: 'x',
        severity: 'error',
        deltaPx: 4,
        crossRegion: false,
        railIdPrefix: 'XL-',
      });
      const d = pos.decisions.find((x) => x.atomId === 'fld-2')!;
      expect(d.edges.left).toMatchObject({ status: 'off_rail', deltaPx: 4 });
      expect(d.edges.right).toMatchObject({ status: 'aligned' });

      const neg = analyzeRailGrid(makeFieldColumn([100, 100, 96], [240, 240, 244]), DESKTOP_VP);
      expectExactFinding(neg.findings, {
        rule: 'x-rail-left-drift',
        subjectId: 'fld-2',
        anchorId: 'fld-0',
        axis: 'x',
        severity: 'error',
        deltaPx: -4,
        crossRegion: false,
        railIdPrefix: 'XL-',
      });
    });

    it('locks same-region x-rail-right-drift (+4px right and -5px left)', () => {
      const pos = analyzeRailGrid(makeFieldColumn([100, 100, 100], [240, 240, 244]), DESKTOP_VP);
      expectExactFinding(pos.findings, {
        rule: 'x-rail-right-drift',
        subjectId: 'fld-2',
        anchorId: 'fld-0',
        axis: 'x',
        severity: 'error',
        deltaPx: 4,
        crossRegion: false,
        railIdPrefix: 'XR-',
      });
      const d = pos.decisions.find((x) => x.atomId === 'fld-2')!;
      expect(d.edges.right).toMatchObject({ status: 'off_rail' });
      expect(d.edges.left).toMatchObject({ status: 'aligned' });

      const neg = analyzeRailGrid(makeFieldColumn([100, 100, 100], [240, 240, 235]), DESKTOP_VP);
      expectExactFinding(neg.findings, {
        rule: 'x-rail-right-drift',
        subjectId: 'fld-2',
        anchorId: 'fld-0',
        axis: 'x',
        severity: 'error',
        deltaPx: -5,
        crossRegion: false,
        railIdPrefix: 'XR-',
      });
    });

    it('locks cross-region multi-region consensus anchor (2+ regions, <= 8px)', () => {
      const atoms = [
        makeAtom('f-r1', box(100, 60, 240, 36), { subKind: 'field', regionId: 'sec-1' }),
        makeAtom('f-r2', box(100, 140, 240, 36), { subKind: 'field', regionId: 'sec-2' }),
        makeAtom('f-r3', box(106, 220, 234, 36), { subKind: 'field', regionId: 'sec-3' }),
      ];
      const res = analyzeRailGrid(atoms, DESKTOP_VP);
      expectExactFinding(res.findings, {
        rule: 'x-rail-left-drift',
        subjectId: 'f-r3',
        axis: 'x',
        severity: 'error',
        deltaPx: 6,
        crossRegion: true,
        railIdPrefix: 'XL-',
      });
    });
  });

  describe('Q2 Knife-Edge (θ ± ε)', () => {
    it.each([
      { label: 'default maxDiameter 3.0px (merges into same rail)', dx: 3.0, tol: undefined, expectHit: false },
      { label: 'default maxDiameter 3.01px (splits into off_rail)', dx: 3.01, tol: undefined, expectHit: true },
      { label: 'nearMissMinPx 1.99px with tol=0.75 (below 2)', dx: 1.99, tol: 0.75, expectHit: false },
      { label: 'nearMissMinPx 2.0px with tol=0.75 (exact lower threshold)', dx: 2.0, tol: 0.75, expectHit: true },
      { label: 'left 10.0px (exact xCaptureRadiusPx=10)', dx: 10.0, tol: undefined, expectHit: true },
      { label: 'left 10.01px (beyond xCaptureRadiusPx=10)', dx: 10.01, tol: undefined, expectHit: false },
    ])('same-region x-rail-left-drift boundary: $label', ({ dx, tol, expectHit }) => {
      const atoms = makeFieldColumn([100, 100, 100 + dx], [240, 240, 240 - dx]);
      const res = analyzeRailGrid(atoms, DESKTOP_VP, tol !== undefined ? { alignTolerancePx: tol } : {});
      const hits = res.findings.filter((f) => f.rule === 'x-rail-left-drift');
      if (expectHit) {
        expectExactFinding(res.findings, {
          rule: 'x-rail-left-drift',
          subjectId: 'fld-2',
          axis: 'x',
          severity: 'error',
          deltaPx: dx,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });

    it.each([
      { label: 'default maxDiameter 3.0px (merges into same rail)', dw: 3.0, tol: undefined, expectHit: false },
      { label: 'default maxDiameter 3.01px (splits into off_rail)', dw: 3.01, tol: undefined, expectHit: true },
      { label: 'nearMissMinPx 1.99px with tol=0.75 (below 2)', dw: 1.99, tol: 0.75, expectHit: false },
      { label: 'nearMissMinPx 2.0px with tol=0.75 (exact lower threshold)', dw: 2.0, tol: 0.75, expectHit: true },
      { label: 'right 10.0px (exact xCaptureRadiusPx)', dw: 10.0, tol: undefined, expectHit: true },
      { label: 'right 10.01px (beyond xCaptureRadiusPx)', dw: 10.01, tol: undefined, expectHit: false },
    ])('same-region x-rail-right-drift boundary: $label', ({ dw, tol, expectHit }) => {
      const atoms = makeFieldColumn([100, 100, 100], [240, 240, 240 + dw]);
      const res = analyzeRailGrid(atoms, DESKTOP_VP, tol !== undefined ? { alignTolerancePx: tol } : {});
      const hits = res.findings.filter((f) => f.rule === 'x-rail-right-drift');
      if (expectHit) {
        expectExactFinding(res.findings, {
          rule: 'x-rail-right-drift',
          subjectId: 'fld-2',
          axis: 'x',
          severity: 'error',
          deltaPx: dw,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });

    it.each([
      { label: 'cross-region 8.0px (exact crossRegionXCaptureRadiusPx)', dx: 8.0, expectHit: true },
      { label: 'cross-region 8.01px (beyond crossRegionXCaptureRadiusPx)', dx: 8.01, expectHit: false },
    ])('cross-region x-rail capture boundary: $label', ({ dx, expectHit }) => {
      const atoms = [
        makeAtom('c1', box(100, 60, 240, 36), { subKind: 'field', regionId: 'r1' }),
        makeAtom('c2', box(100, 140, 240, 36), { subKind: 'field', regionId: 'r2' }),
        makeAtom('c3', box(100 + dx, 220, 240 - dx, 36), { subKind: 'field', regionId: 'r3' }),
      ];
      const res = analyzeRailGrid(atoms, DESKTOP_VP);
      const hits = res.findings.filter((f) => f.rule === 'x-rail-left-drift');
      if (expectHit) {
        expectExactFinding(res.findings, {
          rule: 'x-rail-left-drift',
          subjectId: 'c3',
          axis: 'x',
          severity: 'error',
          deltaPx: dx,
          crossRegion: true,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });

    it('enforces maxVerticalLinkGapPx (420 TP vs 421 0 FP) and cross-subKind 64px vertical cap', () => {
      const withinGap = analyzeRailGrid(
        [
          makeAtom('top-f', box(100, 40, 240, 36), { subKind: 'field' }),
          makeAtom('bot-f', box(104, 496, 236, 36), { subKind: 'field' }), // gapY = 496 - 76 = 420
        ],
        DESKTOP_VP,
      );
      expectExactFinding(withinGap.findings, {
        rule: 'x-rail-left-drift',
        subjectId: 'bot-f',
        anchorId: 'top-f',
        axis: 'x',
        severity: 'error',
        deltaPx: 4,
      });

      const beyondGap = analyzeRailGrid(
        [
          makeAtom('top-f', box(100, 40, 240, 36), { subKind: 'field' }),
          makeAtom('bot-f', box(104, 497, 236, 36), { subKind: 'field' }), // gapY = 421
        ],
        DESKTOP_VP,
      );
      expect(beyondGap.findings.filter((f) => f.rule === 'x-rail-left-drift')).toHaveLength(0);

      // Cross-subKind (field vs button) links at gapY=64, skips at gapY=65
      const cross64 = analyzeRailGrid(
        [
          makeAtom('f1', box(100, 40, 240, 36), { subKind: 'field' }),
          makeAtom('b1', box(104, 140, 236, 36), { subKind: 'button' }), // gapY = 64
        ],
        DESKTOP_VP,
      );
      expectExactFinding(cross64.findings, {
        rule: 'x-rail-left-drift',
        subjectId: 'b1',
        anchorId: 'f1',
        axis: 'x',
        severity: 'error',
        deltaPx: 4,
      });

      const cross65 = analyzeRailGrid(
        [
          makeAtom('f1', box(100, 40, 240, 36), { subKind: 'field' }),
          makeAtom('b1', box(104, 141, 236, 36), { subKind: 'button' }), // gapY = 65
        ],
        DESKTOP_VP,
      );
      expect(cross65.findings.filter((f) => f.rule === 'x-rail-left-drift')).toHaveLength(0);
    });
  });

  describe('Q3 Hard-Negative Lookalikes + Adjacent TP Counterexamples', () => {
    it('exempts right-anchored variable-width buttons from left drift while catching right-edge drift', () => {
      const rightLocked = analyzeRailGrid(
        [
          makeAtom('rb1', box(420, 60, 100, 34), { subKind: 'button', text: 'Save', isRightAlignedText: true }),
          makeAtom('rb2', box(428, 110, 92, 34), { subKind: 'button', text: 'Edit', isRightAlignedText: true }),
        ],
        DESKTOP_VP,
      );
      expect(rightLocked.metrics.totalAtoms).toBe(2);
      expect(
        rightLocked.findings.filter(
          (f) => f.rule === 'x-rail-left-drift' || f.rule === 'x-rail-right-drift',
        ),
      ).toHaveLength(0);

      // Adjacent TP counterexample: right edge drifts +4px (524 vs 520)
      const rightDrifted = analyzeRailGrid(
        [
          makeAtom('rb1', box(420, 60, 100, 34), { subKind: 'button', text: 'Save', isRightAlignedText: true }),
          makeAtom('rb2', box(424, 110, 100, 34), { subKind: 'button', text: 'Edit', isRightAlignedText: true }),
        ],
        DESKTOP_VP,
      );
      expectExactFinding(rightDrifted.findings, {
        rule: 'x-rail-right-drift',
        subjectId: 'rb2',
        anchorId: 'rb1',
        axis: 'x',
        severity: 'error',
        deltaPx: 4,
      });
    });

    it('exempts external button near 2D grid internal column tracks while catching drift off outer grid silhouette', () => {
      // 4x3 button grid: originX=100, cellW=60, gap=8 -> cols at 100, 168, 236, 304; outer bounds [100..364]
      const gridCells = [];
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 4; c++) {
          gridCells.push(
            makeAtom(`g-${r}-${c}`, box(100 + c * 68, 100 + r * 44, 60, 36), {
              subKind: 'button',
              text: `${r * 4 + c + 1}`,
            }),
          );
        }
      }
      // Button below grid aligned near internal column 1 (x=168 -> at 172, +4px off internal track)
      const internalTrack = analyzeRailGrid(
        [...gridCells, makeAtom('ext-inner', box(172, 260, 60, 36), { subKind: 'button', text: 'Reset' })],
        DESKTOP_VP,
      );
      expect(internalTrack.metrics.totalAtoms).toBe(13);
      expect(internalTrack.findings.filter((f) => f.rule === 'x-rail-left-drift')).toHaveLength(0);

      // Adjacent TP counterexample: button below grid drifting +4px off OUTER left silhouette (x=104 vs 100)
      const outerEdgeDrift = analyzeRailGrid(
        [...gridCells, makeAtom('ext-outer', box(104, 260, 60, 36), { subKind: 'button', text: 'Reset' })],
        DESKTOP_VP,
      );
      expectExactFinding(outerEdgeDrift.findings, {
        rule: 'x-rail-left-drift',
        subjectId: 'ext-outer',
        axis: 'x',
        severity: 'error',
        deltaPx: 4,
      });
    });

    it('exempts centered table pills, left-aligned auto-width buttons, single-region cross-region coincidence, and nav-links', () => {
      // 1. Centered variable-width pills (midX = 200) -> 0 left/right drift
      const centeredPills = analyzeRailGrid(
        [
          makeAtom('p1', box(160, 80, 80, 26), { subKind: 'pill', text: 'Active' }),
          makeAtom('p2', box(164, 120, 72, 26), { subKind: 'pill', text: 'Draft' }),
        ],
        DESKTOP_VP,
      );
      expect(centeredPills.metrics.totalAtoms).toBe(2);
      expect(
        centeredPills.findings.filter(
          (f) => f.rule === 'x-rail-left-drift' || f.rule === 'x-rail-right-drift',
        ),
      ).toHaveLength(0);

      // 2. Left-aligned stacked auto-width buttons with distinct labels -> 0 right drift
      const autoWidthBtns = analyzeRailGrid(
        [
          makeAtom('b1', box(80, 80, 120, 36), { subKind: 'button', text: 'Continue' }),
          makeAtom('b2', box(80, 132, 126, 36), { subKind: 'button', text: 'Download' }),
        ],
        DESKTOP_VP,
      );
      expect(autoWidthBtns.metrics.totalAtoms).toBe(2);
      expect(autoWidthBtns.findings.filter((f) => f.rule === 'x-rail-right-drift')).toHaveLength(0);

      // 3. Cross-region 1-vs-1 coincidence (no multi-region consensus anchor) -> 0 FP
      const singleCross = analyzeRailGrid(
        [
          makeAtom('x1', box(100, 60, 240, 36), { subKind: 'field', regionId: 'r1' }),
          makeAtom('x2', box(104, 140, 240, 36), { subKind: 'field', regionId: 'r2' }),
        ],
        DESKTOP_VP,
      );
      expect(singleCross.metrics.totalAtoms).toBe(2);
      expect(singleCross.findings.filter((f) => f.rule === 'x-rail-left-drift')).toHaveLength(0);

      // 4. Borderless nav-links -> 0 X-rail drift
      const navLinks = analyzeRailGrid(
        [
          makeAtom('n1', box(40, 60, 90, 24), { subKind: 'nav-link' }),
          makeAtom('n2', box(44, 100, 90, 24), { subKind: 'nav-link' }),
        ],
        DESKTOP_VP,
      );
      expect(navLinks.metrics.totalAtoms).toBe(2);
      expect(navLinks.findings.filter((f) => f.rule === 'x-rail-left-drift')).toHaveLength(0);
    });
  });

  describe('Q4 Multi-Platform Native Adapter Pipelines (Android / iOS / macOS)', () => {
    it('detects left & right drift via Android parseAndroidUiAutomatorXml', () => {
      const xml = wrapAndroidHierarchy(
        `<node index="0" text="Name" resource-id="com.demo:id/f1" class="android.widget.EditText" package="com.demo" content-desc="" clickable="true" enabled="true" bounds="${androidBounds(24, 100, 300, 48)}" />
         <node index="1" text="Email" resource-id="com.demo:id/f2" class="android.widget.EditText" package="com.demo" content-desc="" clickable="true" enabled="true" bounds="${androidBounds(24, 168, 300, 48)}" />
         <node index="2" text="Phone" resource-id="com.demo:id/f3" class="android.widget.EditText" package="com.demo" content-desc="" clickable="true" enabled="true" bounds="${androidBounds(28, 236, 302, 48)}" />`,
      );
      const parsed = parseAndroidUiAutomatorXml(xml, { density: 3 });
      expect(parsed.atoms.filter((a) => a.subKind === 'field')).toHaveLength(3);
      const res = analyzeRailGrid(parsed.atoms, parsed.viewport);
      expectExactFinding(res.findings, {
        rule: 'x-rail-left-drift',
        axis: 'x',
        severity: 'error',
        deltaPx: 4,
      });
      expectExactFinding(res.findings, {
        rule: 'x-rail-right-drift',
        axis: 'x',
        severity: 'error',
        deltaPx: 6,
      });
    });

    it('detects left & right drift via iOS parseIosAccessibilityTree', () => {
      const parsed = parseIosAccessibilityTree(
        wrapIosApp([
          { type: 'XCUIElementTypeTextField', name: 'f1', label: 'Name', frame: { x: 24, y: 100, width: 300, height: 44 } },
          { type: 'XCUIElementTypeTextField', name: 'f2', label: 'Email', frame: { x: 24, y: 164, width: 300, height: 44 } },
          { type: 'XCUIElementTypeTextField', name: 'f3', label: 'City', frame: { x: 29, y: 228, width: 300, height: 44 } },
        ]),
      );
      expect(parsed.atoms.filter((a) => a.subKind === 'field')).toHaveLength(3);
      const res = analyzeRailGrid(parsed.atoms, parsed.viewport);
      expectExactFinding(res.findings, {
        rule: 'x-rail-left-drift',
        axis: 'x',
        severity: 'error',
        deltaPx: 5,
      });
      expectExactFinding(res.findings, {
        rule: 'x-rail-right-drift',
        axis: 'x',
        severity: 'error',
        deltaPx: 5,
      });
    });

    it('detects left & right drift via macOS extractMacOSAtoms', () => {
      const mac = extractMacOSAtoms(
        buildMacCaptureResponse([
          { id: 'tf-1', role: 'AXTextField', roleCategory: 'field', identifier: 'f1', frame: box(48, 90, 260, 28) },
          { id: 'tf-2', role: 'AXTextField', roleCategory: 'field', identifier: 'f2', frame: box(48, 134, 260, 28) },
          { id: 'tf-3', role: 'AXTextField', roleCategory: 'field', identifier: 'f3', frame: box(52, 178, 252, 28) },
        ]),
      );
      expect(mac.atoms.filter((a) => a.subKind === 'field')).toHaveLength(3);
      const res = analyzeRailGrid(mac.atoms, { width: 1000, height: 700 });
      expectExactFinding(res.findings, {
        rule: 'x-rail-left-drift',
        subjectId: 'macos-tf-3',
        axis: 'x',
        severity: 'error',
        deltaPx: 4,
      });
      expectExactFinding(res.findings, {
        rule: 'x-rail-right-drift',
        subjectId: 'macos-tf-3',
        axis: 'x',
        severity: 'error',
        deltaPx: -4,
      });
    });
  });
});
