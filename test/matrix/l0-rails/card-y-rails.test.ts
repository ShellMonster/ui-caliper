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

function makeCardPair(
  leftTop: number,
  leftHeight: number,
  rightTop: number,
  rightHeight: number,
  extraLeft: Record<string, unknown> = {},
  extraRight: Record<string, unknown> = {},
) {
  return [
    makeAtom('card-L', box(40, leftTop, 260, leftHeight), { kind: 'card', ...extraLeft }),
    makeAtom('card-R', box(320, rightTop, 260, rightHeight), { kind: 'card', ...extraRight }),
  ];
}

describe('L0 Rails Matrix — y-rail-card-top-drift & y-rail-card-bottom-drift', () => {
  describe('Q1 TP-Canonical (exact subject, anchor, axis, severity, signed deltaPx)', () => {
    it('locks top-edge positive and negative drift contracts', () => {
      const pos = analyzeRailGrid(makeCardPair(100, 180, 104, 176), DESKTOP_VP);
      expectExactFinding(pos.findings, {
        rule: 'y-rail-card-top-drift',
        subjectId: 'card-R',
        anchorId: 'card-L',
        axis: 'y',
        severity: 'error',
        deltaPx: 4,
        railIdPrefix: 'YT-',
      });
      expect(pos.findings.filter((f) => f.rule === 'y-rail-card-bottom-drift')).toHaveLength(0);

      const neg = analyzeRailGrid(makeCardPair(104, 176, 100, 180), DESKTOP_VP);
      expectExactFinding(neg.findings, {
        rule: 'y-rail-card-top-drift',
        subjectId: 'card-R',
        anchorId: 'card-L',
        axis: 'y',
        severity: 'error',
        deltaPx: -4,
        railIdPrefix: 'YT-',
      });
      expect(neg.findings.filter((f) => f.rule === 'y-rail-card-bottom-drift')).toHaveLength(0);
    });

    it('locks bottom-edge positive and negative drift contracts', () => {
      const pos = analyzeRailGrid(makeCardPair(100, 180, 100, 185), DESKTOP_VP);
      expectExactFinding(pos.findings, {
        rule: 'y-rail-card-bottom-drift',
        subjectId: 'card-R',
        anchorId: 'card-L',
        axis: 'y',
        severity: 'warn',
        deltaPx: 5,
        railIdPrefix: 'YB-',
      });
      expect(pos.findings.filter((f) => f.rule === 'y-rail-card-top-drift')).toHaveLength(0);

      const neg = analyzeRailGrid(makeCardPair(100, 185, 100, 180), DESKTOP_VP);
      expectExactFinding(neg.findings, {
        rule: 'y-rail-card-bottom-drift',
        subjectId: 'card-R',
        anchorId: 'card-L',
        axis: 'y',
        severity: 'warn',
        deltaPx: -5,
        railIdPrefix: 'YB-',
      });
      expect(neg.findings.filter((f) => f.rule === 'y-rail-card-top-drift')).toHaveLength(0);
    });

    it('emits BOTH top-drift (error) and bottom-drift (warn) when a same-height card shifts +4px vertically', () => {
      const res = analyzeRailGrid(makeCardPair(100, 180, 104, 180), DESKTOP_VP);
      expectExactFinding(res.findings, {
        rule: 'y-rail-card-top-drift',
        subjectId: 'card-R',
        anchorId: 'card-L',
        axis: 'y',
        severity: 'error',
        deltaPx: 4,
        railIdPrefix: 'YT-',
      });
      expectExactFinding(res.findings, {
        rule: 'y-rail-card-bottom-drift',
        subjectId: 'card-R',
        anchorId: 'card-L',
        axis: 'y',
        severity: 'warn',
        deltaPx: 4,
        railIdPrefix: 'YB-',
      });
    });
  });

  describe('Q2 Knife-Edge (θ ± ε)', () => {
    it.each([
      { label: 'top 1.99px (below nearMissMinPx=2)', dy: 1.99, expectHit: false },
      { label: 'top 2.0px (exact lower threshold)', dy: 2.0, expectHit: true },
      { label: 'top 16.0px (exact upper cap)', dy: 16.0, expectHit: true },
      { label: 'top 16.01px (beyond upper cap)', dy: 16.01, expectHit: false },
    ])('y-rail-card-top-drift boundary: $label', ({ dy, expectHit }) => {
      const atoms = makeCardPair(100, 200, 100 + dy, 200 - dy);
      const res = analyzeRailGrid(atoms, DESKTOP_VP);
      const hits = res.findings.filter((f) => f.rule === 'y-rail-card-top-drift');
      if (expectHit) {
        expectExactFinding(res.findings, {
          rule: 'y-rail-card-top-drift',
          subjectId: 'card-R',
          anchorId: 'card-L',
          axis: 'y',
          severity: 'error',
          deltaPx: dy,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });

    it.each([
      { label: 'bottom 1.99px (below nearMissMinPx=2)', dh: 1.99, expectHit: false },
      { label: 'bottom 2.0px (exact lower threshold)', dh: 2.0, expectHit: true },
      { label: 'bottom 14.0px (exact yCaptureRadiusPx=14)', dh: 14.0, expectHit: true },
      { label: 'bottom 14.01px (beyond yCaptureRadiusPx=14)', dh: 14.01, expectHit: false },
    ])('y-rail-card-bottom-drift boundary: $label', ({ dh, expectHit }) => {
      const atoms = makeCardPair(100, 200, 100, 200 + dh);
      const res = analyzeRailGrid(atoms, DESKTOP_VP);
      const hits = res.findings.filter((f) => f.rule === 'y-rail-card-bottom-drift');
      if (expectHit) {
        expectExactFinding(res.findings, {
          rule: 'y-rail-card-bottom-drift',
          subjectId: 'card-R',
          anchorId: 'card-L',
          axis: 'y',
          severity: 'warn',
          deltaPx: dh,
        });
      } else {
        expect(hits).toHaveLength(0);
      }
    });
  });

  describe('Q3 Hard-Negative Lookalikes + Adjacent TP Counterexamples', () => {
    it('exempts adaptive-height masonry cards (top aligned, bottom differs by 44px > 14px) while catching 10px bottom drift', () => {
      const masonry = analyzeRailGrid(makeCardPair(100, 180, 100, 224), DESKTOP_VP);
      expect(masonry.metrics.totalAtoms).toBe(2);
      expect(
        masonry.findings.filter(
          (f) => f.rule === 'y-rail-card-top-drift' || f.rule === 'y-rail-card-bottom-drift',
        ),
      ).toHaveLength(0);

      const nearMiss = analyzeRailGrid(makeCardPair(100, 180, 100, 190), DESKTOP_VP);
      expectExactFinding(nearMiss.findings, {
        rule: 'y-rail-card-bottom-drift',
        subjectId: 'card-R',
        anchorId: 'card-L',
        axis: 'y',
        severity: 'warn',
        deltaPx: 10,
      });
    });

    it('exempts staggered stepped cards with < 45% vertical overlap (vs >= 45% TP), parent-child nested cards, separate regions, and vertically stacked cards', () => {
      // 1. Staggered compact cards: topDiff=15 <= 16 & vOverlap=11 < 0.45*26=11.7 -> blocked ONLY by <45% overlap guard
      const staggered = analyzeRailGrid(makeCardPair(100, 26, 115, 26), DESKTOP_VP);
      expect(staggered.metrics.totalAtoms).toBe(2);
      expect(
        staggered.findings.filter(
          (f) => f.rule === 'y-rail-card-top-drift' || f.rule === 'y-rail-card-bottom-drift',
        ),
      ).toHaveLength(0);
      // Adjacent TP counterexample: 1px more overlap (vOverlap=12 >= 11.7) -> fires BOTH top & bottom drift
      const overlapped = analyzeRailGrid(makeCardPair(100, 26, 114, 26), DESKTOP_VP);
      expectExactFinding(overlapped.findings, {
        rule: 'y-rail-card-top-drift',
        subjectId: 'card-R',
        anchorId: 'card-L',
        axis: 'y',
        severity: 'error',
        deltaPx: 14,
      });
      expectExactFinding(overlapped.findings, {
        rule: 'y-rail-card-bottom-drift',
        subjectId: 'card-R',
        anchorId: 'card-L',
        axis: 'y',
        severity: 'warn',
        deltaPx: 14,
      });

      // 2. Parent-child nested card (ancestor-related)
      const nested = analyzeRailGrid(
        [
          makeAtom('outer-card', box(40, 100, 500, 240), { kind: 'card' }),
          makeAtom('inner-card', box(56, 106, 200, 228), {
            kind: 'card',
            ancestorAtomIds: ['outer-card'],
          }),
        ],
        DESKTOP_VP,
      );
      expect(nested.metrics.totalAtoms).toBe(2);
      expect(
        nested.findings.filter(
          (f) => f.rule === 'y-rail-card-top-drift' || f.rule === 'y-rail-card-bottom-drift',
        ),
      ).toHaveLength(0);

      // 3. Separate regions & separate fixed overlay groups
      const diffRegion = analyzeRailGrid(
        makeCardPair(100, 180, 105, 180, { regionId: 'sidebar' }, { regionId: 'main' }),
        DESKTOP_VP,
      );
      expect(diffRegion.metrics.totalAtoms).toBe(2);
      expect(
        diffRegion.findings.filter(
          (f) => f.rule === 'y-rail-card-top-drift' || f.rule === 'y-rail-card-bottom-drift',
        ),
      ).toHaveLength(0);

      // 4. Vertically stacked cards in same column (gapX < -2)
      const stacked = analyzeRailGrid(
        [
          makeAtom('card-top', box(40, 80, 260, 140), { kind: 'card' }),
          makeAtom('card-bot', box(40, 236, 260, 140), { kind: 'card' }),
        ],
        DESKTOP_VP,
      );
      expect(stacked.metrics.totalAtoms).toBe(2);
      expect(
        stacked.findings.filter(
          (f) => f.rule === 'y-rail-card-top-drift' || f.rule === 'y-rail-card-bottom-drift',
        ),
      ).toHaveLength(0);
    });
  });

  describe('Q4 Multi-Platform Native Adapter Pipelines (Android / iOS / macOS)', () => {
    it('parses Android CardView geometry via parseAndroidUiAutomatorXml (preserving per-card region isolation) and catches dp drift when sharing a parent region', () => {
      const makeXml = (rightTopDp: number, rightHeightDp: number) =>
        wrapAndroidHierarchy(
          `<node index="0" text="" resource-id="com.demo:id/card_left" class="androidx.cardview.widget.CardView" package="com.demo" content-desc="" clickable="false" enabled="true" bounds="${androidBounds(16, 120, 170, 160)}">
            <node index="0" text="Left" resource-id="com.demo:id/btn_l" class="android.widget.Button" package="com.demo" content-desc="" clickable="true" enabled="true" bounds="${androidBounds(32, 140, 120, 48)}" />
          </node>
          <node index="1" text="" resource-id="com.demo:id/card_right" class="androidx.cardview.widget.CardView" package="com.demo" content-desc="" clickable="false" enabled="true" bounds="${androidBounds(202, rightTopDp, 170, rightHeightDp)}">
            <node index="0" text="Right" resource-id="com.demo:id/btn_r" class="android.widget.Button" package="com.demo" content-desc="" clickable="true" enabled="true" bounds="${androidBounds(218, rightTopDp + 20, 120, 48)}" />
          </node>`,
        );

      const bad = parseAndroidUiAutomatorXml(makeXml(125, 160), { density: 3 });
      const badCards = bad.atoms.filter((a) => a.kind === 'card');
      expect(badCards).toHaveLength(2);
      expect(badCards[0].rect.top).toBe(120);
      expect(badCards[1].rect.top).toBe(125);
      // Note: Android adapter assigns each CardView its own regionId via isRegionContainerClass,
      // isolating sibling CardViews across Y-rail shards until they share a parent region.
      expect(badCards[0].regionId).not.toBe(badCards[1].regionId);
      const sharedRegionBad = bad.atoms.map((a) =>
        a.kind === 'card' ? { ...a, regionId: 'android-grid' } : a,
      );
      const badRes = analyzeRailGrid(sharedRegionBad, bad.viewport);
      expectExactFinding(badRes.findings, {
        rule: 'y-rail-card-top-drift',
        axis: 'y',
        severity: 'error',
        deltaPx: 5,
      });
      expectExactFinding(badRes.findings, {
        rule: 'y-rail-card-bottom-drift',
        axis: 'y',
        severity: 'warn',
        deltaPx: 5,
      });

      const clean = parseAndroidUiAutomatorXml(makeXml(120, 160), { density: 3 });
      expect(clean.atoms.filter((a) => a.kind === 'card')).toHaveLength(2);
      const sharedRegionClean = clean.atoms.map((a) =>
        a.kind === 'card' ? { ...a, regionId: 'android-grid' } : a,
      );
      const cleanRes = analyzeRailGrid(sharedRegionClean, clean.viewport);
      expect(
        cleanRes.findings.filter(
          (f) => f.rule === 'y-rail-card-top-drift' || f.rule === 'y-rail-card-bottom-drift',
        ),
      ).toHaveLength(0);
    });

    it('detects card top & bottom drift via iOS parseIosAccessibilityTree and stays 0 FP when aligned', () => {
      const buildTree = (rightTop: number, rightHeight: number) =>
        wrapIosApp([
          {
            type: 'XCUIElementTypeGroup',
            name: 'card_left',
            frame: { x: 16, y: 120, width: 170, height: 150 },
            children: [
              { type: 'XCUIElementTypeButton', name: 'btn_l1', label: 'A', frame: { x: 32, y: 140, width: 100, height: 44 } },
              { type: 'XCUIElementTypeButton', name: 'btn_l2', label: 'B', frame: { x: 32, y: 200, width: 100, height: 44 } },
            ],
          },
          {
            type: 'XCUIElementTypeGroup',
            name: 'card_right',
            frame: { x: 204, y: rightTop, width: 170, height: rightHeight },
            children: [
              { type: 'XCUIElementTypeButton', name: 'btn_r1', label: 'C', frame: { x: 220, y: rightTop + 20, width: 100, height: 44 } },
              { type: 'XCUIElementTypeButton', name: 'btn_r2', label: 'D', frame: { x: 220, y: rightTop + 80, width: 100, height: 44 } },
            ],
          },
        ]);

      const bad = parseIosAccessibilityTree(buildTree(124, 152));
      expect(bad.atoms.filter((a) => a.kind === 'card')).toHaveLength(2);
      const badRes = analyzeRailGrid(bad.atoms, bad.viewport);
      expectExactFinding(badRes.findings, {
        rule: 'y-rail-card-top-drift',
        axis: 'y',
        severity: 'error',
        deltaPx: 4,
      });
      expectExactFinding(badRes.findings, {
        rule: 'y-rail-card-bottom-drift',
        axis: 'y',
        severity: 'warn',
        deltaPx: 6,
      });

      const clean = parseIosAccessibilityTree(buildTree(120, 150));
      expect(clean.atoms.filter((a) => a.kind === 'card')).toHaveLength(2);
      const cleanRes = analyzeRailGrid(clean.atoms, clean.viewport);
      expect(
        cleanRes.findings.filter(
          (f) => f.rule === 'y-rail-card-top-drift' || f.rule === 'y-rail-card-bottom-drift',
        ),
      ).toHaveLength(0);
    });

    it('detects card top & bottom drift via macOS extractMacOSAtoms and stays 0 FP when aligned', () => {
      const buildMac = (rightTop: number, rightHeight: number) =>
        buildMacCaptureResponse([
          {
            id: 'card-1',
            role: 'AXGroup',
            roleCategory: 'card',
            identifier: 'card-left',
            frame: box(40, 100, 320, 200),
          },
          {
            id: 'card-2',
            role: 'AXGroup',
            roleCategory: 'card',
            identifier: 'card-right',
            frame: box(384, rightTop, 320, rightHeight),
          },
        ]);

      const badMac = extractMacOSAtoms(buildMac(106, 200));
      expect(badMac.atoms.filter((a) => a.kind === 'card')).toHaveLength(2);
      const badRes = analyzeRailGrid(badMac.atoms, { width: 1000, height: 700 });
      expectExactFinding(badRes.findings, {
        rule: 'y-rail-card-top-drift',
        subjectId: 'macos-card-2',
        anchorId: 'macos-card-1',
        axis: 'y',
        severity: 'error',
        deltaPx: 6,
      });
      expectExactFinding(badRes.findings, {
        rule: 'y-rail-card-bottom-drift',
        subjectId: 'macos-card-2',
        anchorId: 'macos-card-1',
        axis: 'y',
        severity: 'warn',
        deltaPx: 6,
      });

      const cleanMac = extractMacOSAtoms(buildMac(100, 200));
      expect(cleanMac.atoms.filter((a) => a.kind === 'card')).toHaveLength(2);
      const cleanRes = analyzeRailGrid(cleanMac.atoms, { width: 1000, height: 700 });
      expect(
        cleanRes.findings.filter(
          (f) => f.rule === 'y-rail-card-top-drift' || f.rule === 'y-rail-card-bottom-drift',
        ),
      ).toHaveLength(0);
    });
  });
});
