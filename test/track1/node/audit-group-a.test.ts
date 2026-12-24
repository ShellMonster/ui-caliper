import { describe, expect, it } from 'vitest';
import { analyzeCrossViewConsistency } from '../../../src/core/advisories/consistency.js';
import type { CrossViewObservation } from '../../../src/core/advisories/types.js';
import { evaluateFocusProbePixels } from '../../../src/core/dynamic/focus.js';
import { analyzeGridUnexpectedHoles } from '../../../src/core/dynamic/grid.js';
import {
  analyzeOverlayScrollLockShift,
  type LockShiftSnapshot,
} from '../../../src/core/dynamic/lock-shift.js';
import { evaluateActionTextWitness } from '../../../src/core/optical/v2/action-text.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import { createPixelImage, type PixelImage } from '../../../src/core/png-codec.js';
import { analyzeRailGrid } from '../../../src/core/rails/analyze.js';
import { evaluateEmptyChartCanvas } from '../../../src/core/rules/coverage/empty-chart-canvas.js';
import {
  evaluateGluedDoubleVButtons,
  type GluedButtonItem,
} from '../../../src/core/rules/coverage/glued-buttons.js';
import { analyzeSpacingAndGeometry } from '../../../src/core/rules/spacing/analyze.js';
import { buildBoundedSpatialIndex } from '../../../src/core/spatial-index.js';
import {
  runForeignNearestBounded,
  type ForeignSpatialIndexLike,
} from '../../../src/core/spatial-traversal.js';
import { parseDtcgTokens } from '../../../src/core/tokens/v2/dtcg.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { ProbeVerdict } from '../../../src/core/types/l0/extensions.js';
import type { Witness } from '../../../src/core/types/paint.js';
import {
  deepFreeze,
  makeBoxRect,
  makeFrozenAtom,
  makeFrozenPageContext,
  makeFrozenPaintRef,
} from '../../support/step-b-fixtures.js';

function fillRect(
  img: PixelImage,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgba: readonly [number, number, number, number],
): void {
  const xEnd = Math.min(img.width, x0 + w);
  const yEnd = Math.min(img.height, y0 + h);
  for (let y = Math.max(0, y0); y < yEnd; y++) {
    for (let x = Math.max(0, x0); x < xEnd; x++) {
      const idx = (y * img.width + x) * 4;
      img.data[idx] = rgba[0];
      img.data[idx + 1] = rgba[1];
      img.data[idx + 2] = rgba[2];
      img.data[idx + 3] = rgba[3];
    }
  }
}

describe('Audit Group A — Core Algorithms, Geometry, Optical, Stats & Complexity (Items 1-14)', () => {
  it('#1: evaluates bordered wide danger button with action-button wording without dropping >360px CTAs', () => {
    const img = createPixelImage(500, 100, [255, 255, 255, 255]);
    const rect = makeBoxRect(20, 20, 400, 34);
    for (let x = 140; x < 260; x += 4) fillRect(img, x, 28, 2, 16, [0xff, 0x4d, 0x4f, 255]);
    const witness = deepFreeze({
      kind: 'action' as const,
      subject: makeFrozenPaintRef('W-danger', rect, { selector: '#delete-acct', label: 'Delete account' }),
      frameId: 'frame:0',
      lines: [makeBoxRect(138, 26, 124, 20)],
      size: 14,
      weight: 400,
      wall: true,
      enabled: true,
    });
    const res = evaluateActionTextWitness(witness, img, 1, { lang: 'zh' });
    expect(res.verdict.state).toBe('failed');
    expect(res.finding?.message).toContain('操作按钮对比度不足');
    expect(res.finding?.message).not.toContain('无边框');
  });

  it('#2: glued-buttons terminates cleanly at top=2^58 and detects tall 60x400 double-V buttons', () => {
    const r6 = { tl: 6, tr: 6, br: 6, bl: 6 };
    const extremeTop = 2 ** 58;
    const extremeOut = evaluateGluedDoubleVButtons([
      {
        scope: 'doc:0',
        selector: '#ext-a',
        parentSelector: '.row',
        rect: makeBoxRect(0, extremeTop, 60, 128),
        radii: r6,
        hasDistinctSurface: true,
      },
      {
        scope: 'doc:0',
        selector: '#ext-b',
        parentSelector: '.row',
        rect: makeBoxRect(60, extremeTop, 60, 128),
        radii: r6,
        hasDistinctSurface: true,
      },
    ]);
    expect(extremeOut).toBeDefined();

    const tallOut = evaluateGluedDoubleVButtons([
      {
        scope: 'doc:0',
        selector: '#tall-a',
        parentSelector: '.row',
        rect: makeBoxRect(0, 0, 60, 400),
        radii: r6,
        hasDistinctSurface: true,
      },
      {
        scope: 'doc:0',
        selector: '#tall-b',
        parentSelector: '.row',
        rect: makeBoxRect(60, 0, 60, 400),
        radii: r6,
        hasDistinctSurface: true,
      },
    ]);
    expect(tallOut.candidates).toHaveLength(1);
    expect(tallOut.candidates[0]?.anchor.selector).toBe('#tall-a');
    expect(tallOut.candidates[0]?.subject.selector).toBe('#tall-b');
  });

  it('#3: card-padding runs sub-quadratic on 2,000 same-frame cards AND catches left=8 vs right=32 asymmetry', () => {
    const cards: VisualAtom[] = Array.from({ length: 2000 }, (_, i) => ({
      id: `C-${i}`,
      kind: 'card',
      subKind: 'card',
      tag: 'div',
      label: `card ${i}`,
      selector: `#c-${i}`,
      regionId: 'main',
      ancestorAtomIds: [],
      hasDistinctSurface: true,
      rect: makeBoxRect(0, 0, 200, 100),
      contentBounds: { left: 16, top: 16, right: 184, bottom: 84 },
    }));
    const t0 = performance.now();
    const res = analyzeSpacingAndGeometry(cards, { width: 1280, height: 800 });
    expect(performance.now() - t0).toBeLessThan(200);
    expect(res.findings.filter((f) => f.rule === 'card-padding-asymmetry')).toHaveLength(0);

    const asymCard: VisualAtom = {
      id: 'C-asym',
      kind: 'card',
      subKind: 'card',
      tag: 'div',
      label: 'card asym',
      selector: '#asym',
      regionId: 'main',
      ancestorAtomIds: [],
      hasDistinctSurface: true,
      rect: makeBoxRect(20, 20, 300, 120),
      contentBounds: { left: 28, top: 36, right: 288, bottom: 104 }, // left=8, right=32 (diff=24)
    };
    const asymRes = analyzeSpacingAndGeometry([asymCard], { width: 1280, height: 800 });
    expect(asymRes.findings.some((f) => f.rule === 'card-padding-asymmetry')).toBe(true);
  });

  it('#4: x-rails flow run grouping stays bounded O(N) on 5,000 dense subpixel vertical buttons', () => {
    const atoms: VisualAtom[] = Array.from({ length: 5000 }, (_, i) => ({
      id: `B-${i}`,
      kind: 'control',
      subKind: 'button',
      tag: 'button',
      label: `b${i}`,
      selector: `#b-${i}`,
      regionId: 'main',
      ancestorAtomIds: [],
      rect: makeBoxRect(20, i * 0.005, 80, 0.005),
    }));
    const t0 = performance.now();
    analyzeRailGrid(atoms, { width: 1280, height: 800 });
    expect(performance.now() - t0).toBeLessThan(250);
  });

  it('#5: standards preserves unrounded fontSize precision (8.0041 vs 8.004), emits specSkips on 65-sibling/513-button caps & workspaceFacts.truncated', () => {
    const preciseAtom = makeFrozenAtom('A-1', makeBoxRect(20, 20, 100, 32), { fontSizePx: 8.0041 });
    const preciseRes = analyzeAtomsAndOptical({
      atoms: [preciseAtom],
      viewport: { width: 1280, height: 800 },
      analyzerOptions: {
        layoutSpec: {
          version: 2,
          rules: [],
          designTokens: [
            {
              id: 'fs-strict',
              platform: 'web',
              scope: 'page',
              unit: 'px',
              tolerance: 0,
              values: { fontSize: [8.004] },
            },
          ],
        },
      },
    });
    expect(preciseRes.specViolations).toHaveLength(1);
    expect(preciseRes.specViolations?.[0]).toMatchObject({
      measured: 8.0041,
      nearest: 8.004,
      delta: 0.0001,
    });

    // 65 siblings under one parent -> emits candidates-truncated specSkip instead of silently dropping #65
    const siblings65 = Array.from({ length: 65 }, (_, i) =>
      makeFrozenAtom(`S-${i}`, makeBoxRect(i * 18 + (i === 64 ? 2 : 0), 20, 10, 24), {
        directParentId: 'P-1',
      }),
    );
    const sibRes = analyzeAtomsAndOptical({
      atoms: siblings65,
      viewport: { width: 1600, height: 800 },
      analyzerOptions: {
        layoutSpec: {
          version: 2,
          rules: [],
          designTokens: [
            {
              id: 'sp-8',
              platform: 'web',
              scope: 'page',
              unit: 'px',
              tolerance: 0,
              values: { spacing: [8] },
            },
          ],
        },
      },
    });
    expect(sibRes.specSkips?.some((s) => s.ruleId === 'sp-8' && s.skipReason.includes('candidates-truncated'))).toBe(true);

    // 513 buttons (1026 samples > 1024) -> emits specSkip
    const btns513 = Array.from({ length: 513 }, (_, i) =>
      makeFrozenAtom(`BTN-${i}`, makeBoxRect((i % 20) * 60, Math.floor(i / 20) * 40, 50, 32), {
        fontSizePx: i === 512 ? 18 : 14,
      }),
    );
    const btnRes = analyzeAtomsAndOptical({
      atoms: btns513,
      viewport: { width: 1440, height: 1200 },
      analyzerOptions: {
        layoutSpec: {
          version: 2,
          rules: [],
          designTokens: [
            {
              id: 'fs-14',
              platform: 'web',
              scope: 'page',
              unit: 'px',
              tolerance: 0,
              values: { fontSize: [14] },
            },
          ],
        },
      },
    });
    expect(btnRes.specSkips?.some((s) => s.ruleId === 'fs-14' && s.skipReason.includes('candidates-truncated'))).toBe(true);

    // workspaceFacts.truncated === true -> emits candidates-truncated skip instead of drawer violation
    const truncWsRes = analyzeAtomsAndOptical({
      atoms: [preciseAtom],
      viewport: { width: 1280, height: 800 },
      workspaceFacts: {
        hasDockedPrimarySidebar: false,
        measuredTableRowCount: 0,
        formControlRatio: 0,
        heroEvidenceScore: 0,
        totalInteractiveCount: 2,
        peerFilterGroups: [],
        kpiGrids: [],
        desktopPrimaryNavEllipsis: [],
        actionBars: [
          {
            containerId: '#d',
            containerKind: 'drawer',
            archetype: 'drawer-form',
            direction: 'ltr',
            physicalSlot: 'footer-left',
            logicalSlot: 'footer-start',
            primaryPhysicalSide: 'right',
            primaryLogicalSide: 'end',
            gapPx: 8,
            buttonCount: 2,
            atomIds: ['#c', '#s'],
          },
        ],
        formLabelGroups: [],
        truncated: true,
        nodesVisited: 3000,
      },
      analyzerOptions: {
        layoutSpec: {
          version: 2,
          rules: [],
          designTokens: [],
          conventions: { drawerActions: { slot: 'any-footer-end' } },
        },
      },
    });
    expect(truncWsRes.specViolations).toEqual([]);
    expect(
      truncWsRes.specSkips?.some((s) => s.skipReason.includes('candidates-truncated')),
    ).toBe(true);
  });

  it('#6: propagates coverage candidate truncation (129->128) and neighbor-probe-budget-exhausted skips', () => {
    const breakWitnesses: Witness[] = Array.from({ length: 128 }, (_, i) => ({
      kind: 'break',
      frameId: 'frame:0',
      subject: makeFrozenPaintRef(`W-brk-${i}`, makeBoxRect(10, 10 + i * 2, 60, 28), {
        selector: `#brk-${i}`,
      }),
      token: 'date',
      length: 10,
      offset: 7,
      lines: [makeBoxRect(10, 10 + i * 2, 48, 14), makeBoxRect(10, 24 + i * 2, 16, 14)],
    }));
    const r6 = { tl: 6, tr: 6, br: 6, bl: 6 };
    const buttons: GluedButtonItem[] = [
      { scope: 'doc:0', id: 'g-1', selector: '#g1', parentSelector: '.r', rect: makeBoxRect(10, 500, 60, 32), radii: r6, hasDistinctSurface: true },
      { scope: 'doc:0', id: 'g-2', selector: '#g2', parentSelector: '.r', rect: makeBoxRect(70, 500, 60, 32), radii: r6, hasDistinctSurface: true },
      // 25 disqualifying neighbors at gap=0 to exhaust MAX_NEIGHBOR_PROBES on #left-ex
      { scope: 'doc:0', id: 'left-ex', selector: '#left-ex', parentSelector: '.r', rect: makeBoxRect(200, 500, 60, 32), radii: r6, hasDistinctSurface: true },
      ...Array.from({ length: 25 }, (_, i) => ({
        scope: 'doc:0',
        selector: `#disq-${i}`,
        parentSelector: '.r',
        rect: makeBoxRect(260, 500, 60, 50), // height diff 18 > 6
        radii: r6,
        hasDistinctSurface: true,
      })),
    ];
    const probeVerdictsOut: ProbeVerdict[] = [];
    const out = analyzeAtomsAndOptical({
      atoms: [],
      viewport: { width: 1280, height: 800 },
      extendedChecks: true,
      extendedContext: makeFrozenPageContext({
        witnesses: { state: 'measured', data: breakWitnesses, truncated: false },
      }),
      buttonCorners: buttons,
      probeVerdictsOut,
    });
    expect(out.coverage?.geometry.truncated).toBe(true);
    expect(out.perf.truncation?.findings).toBeDefined();
    expect(probeVerdictsOut.some((v) => v.reason === 'neighbor-probe-budget-exhausted')).toBe(true);
  });

  it('#7: NaN shared spatial budget never bypasses caps, and foreign nearest deducts 1 node visit', () => {
    const idx = buildBoundedSpatialIndex(
      Array.from({ length: 100 }, (_, i) => ({
        minX: i * 10,
        minY: 0,
        maxX: i * 10 + 8,
        maxY: 20,
        orderKey: i,
        value: i,
      })),
    );
    const nanBudget = {
      nodesRemaining: Number.NaN,
      entriesRemaining: Number.NaN,
      predicateCallsRemaining: Number.NaN,
    };
    const res = idx.queryBounded(0, 0, 2000, 100, { maxResults: 1, budget: nanBudget });
    expect(res.complete).toBe(false);
    expect(res.items).toHaveLength(0);

    const foreignSingle: ForeignSpatialIndexLike<number> = {
      size: 1,
      queryRectWithStats: () => ({ values: [1], truncated: false, examined: 1, predicateCalls: 1, nodesVisited: 1 }),
      queryNearestInDirection: () => ({ item: 1, gap: 4 }),
    };
    const oneNodeBudget = { nodesRemaining: 1, entriesRemaining: 10, predicateCallsRemaining: 10 };
    const first = runForeignNearestBounded(foreignSingle, makeBoxRect(0, 0, 10, 10), 'right', () => true, {
      budget: oneNodeBudget,
    });
    expect(first.complete).toBe(true);
    expect(first.nodesVisited).toBe(1);
    const second = runForeignNearestBounded(foreignSingle, makeBoxRect(0, 0, 10, 10), 'right', () => true, {
      budget: oneNodeBudget,
    });
    expect(second.complete).toBe(false);
    expect(second.reason).toBe('max-nodes');
  });

  it('#8: caps L1 v2 guidelines at 20 items with truncated=4 and strips stale skipReason when measured', () => {
    const img = createPixelImage(1200, 400, [255, 255, 255, 255]);
    const atoms: VisualAtom[] = Array.from({ length: 24 }, (_, i) => {
      const col = i % 6;
      const row = Math.floor(i / 6);
      const x = 20 + col * 180;
      const y = 20 + row * 70;
      fillRect(img, x, y, 140, 36, [225, 225, 225, 255]);
      for (let gx = x + 18; gx < x + 122; gx += 6) fillRect(img, gx, y + 10, 3, 16, [160, 160, 160, 255]);
      return makeFrozenAtom(`T-${i}`, makeBoxRect(x, y, 140, 36), {
        kind: 'control',
        subKind: 'button',
        controlTag: 'button',
        hasDistinctSurface: true,
        fontSizePx: 14,
        label: `Item ${i}`,
      });
    });
    const out = analyzeAtomsAndOptical({
      atoms,
      viewport: { width: 1200, height: 400 },
      decodedScreenshot: img,
      scaleFactor: 1,
      opticalV2: true,
      analyzerOptions: { guidelines: 'web-wcag' },
      webTargetsTruncated: true, // forces v1 guidelines to start skipped with skipReason
    });
    expect(out.guidelines?.state).toBe('measured');
    expect('skipReason' in (out.guidelines ?? {})).toBe(false);
    expect(out.guidelines?.items.length).toBe(20);
    expect(out.guidelines?.coverage.truncated).toBeGreaterThanOrEqual(4);
  });

  it('#9: overlay-scroll-lock-shift is order-independent for conflicting duplicate open landmark positions', () => {
    const baseSnap = (lmA: LockShiftSnapshot['landmarks']): LockShiftSnapshot => ({
      url: 'https://example.test/',
      innerWidth: 1280,
      innerHeight: 800,
      clientWidth: 1264,
      scrollbarWidthPx: 16,
      scrollX: 0,
      scrollY: 0,
      direction: 'ltr',
      rootScrollbarGutter: 'auto',
      rootOverflowY: 'auto',
      bodyOverflowY: 'auto',
      landmarks: lmA,
    });
    const before = baseSnap([
      { selector: '#a', role: 'banner', tag: 'header', position: 'static', rect: makeBoxRect(0, 0, 720, 60) },
      { selector: '#b', role: 'main', tag: 'main', position: 'static', rect: makeBoxRect(0, 80, 720, 400) },
    ]);
    const openEntries = [
      { selector: '#a', role: 'banner', tag: 'header', position: 'static', rect: makeBoxRect(8.01, 0, 720, 60) },
      { selector: '#a', role: 'banner', tag: 'header', position: 'static', rect: makeBoxRect(8, 0, 720, 60) },
      { selector: '#a', role: 'banner', tag: 'header', position: 'static', rect: makeBoxRect(8.02, 0, 720, 60) },
      { selector: '#b', role: 'main', tag: 'main', position: 'static', rect: makeBoxRect(8, 80, 720, 400) },
    ];
    const openFwd: LockShiftSnapshot = { ...before, scrollbarWidthPx: 0, bodyOverflowY: 'hidden', landmarks: openEntries };
    const openRev: LockShiftSnapshot = { ...openFwd, landmarks: [...openEntries].reverse() };

    const fwd = analyzeOverlayScrollLockShift(before, openFwd, before, 'en');
    const rev = analyzeOverlayScrollLockShift(before, openRev, before, 'en');
    expect(fwd.detected).toBe(false);
    expect(rev.detected).toBe(false);
    expect(fwd.detected).toBe(rev.detected);
  });

  it('#10: staggered brick-layout rows emit 0 grid-unexpected-hole comparisons', () => {
    const brickCards: VisualAtom[] = [
      ...[0, 120, 240].map((x, i) =>
        makeFrozenAtom(`R0-${i}`, makeBoxRect(x, 0, 100, 48), { kind: 'card', directParentId: 'P' }),
      ),
      ...[60, 180, 300].map((x, i) =>
        makeFrozenAtom(`R1-${i}`, makeBoxRect(x, 60, 100, 48), { kind: 'card', directParentId: 'P' }),
      ),
    ];
    expect(analyzeGridUnexpectedHoles(brickCards, 'en')).toEqual([]);
  });

  it('#11: focus probe passes SC 2.4.13 when high-contrast outer ring covers >=2x perimeter despite interior tint, and does not call 99% occlusion complete', () => {
    const before = createPixelImage(140, 80, [255, 255, 255, 255]);
    const focused = createPixelImage(140, 80, [255, 255, 255, 255]);
    // Target is 100x40 at (20,20..120,60), requiredArea = 4*(100+40) = 560
    // Outer 2px black ring: (18,18..122,62) minus (20,20..120,60) = 104*44 - 100*40 = 576px >= 560px!
    fillRect(focused, 18, 18, 104, 44, [0, 0, 0, 255]);
    // Interior subtle #ddd tint (contrast ~1.37:1, lowers overall median contrast!)
    fillRect(focused, 20, 20, 100, 40, [0xdd, 0xdd, 0xdd, 255]);

    const res = evaluateFocusProbePixels(
      {
        selector: '#ring-plus-tint',
        targetRect: makeBoxRect(20, 20, 100, 40),
        captureClip: makeBoxRect(0, 0, 140, 80),
        occlusionMasks: [makeBoxRect(20, 20, 99, 40)], // 99% occluded, NOT 100%!
        scaleFactor: 1,
        lang: 'en',
      },
      { before, focused, after: before },
    );
    expect(res.highContrastAreaCssPx2).toBeGreaterThanOrEqual(560);
    expect(res.referenceItems.some((r) => r.id === 'focus-appearance')).toBe(false);
    expect(res.referenceItems.some((r) => r.id === 'focus-not-obscured')).toBe(false);
  });

  it('#12: cross-view consistency avoids pipe-delimiter key collisions between (a|b, c) and (a, b|c)', () => {
    const obs: CrossViewObservation[] = [];
    for (let i = 0; i < 8; i++) {
      obs.push({
        viewId: `v-${i}`,
        pageKey: `p-${i}`,
        surfaceKey: `s-${i}`,
        templateKey: `T-${i}`,
        platform: 'web',
        viewportWidth: 1440,
        direction: 'ltr',
        archetype: 'modal-form',
        logicalSlot: 'footer-end',
        primaryLogicalSide: 'end',
        complete: true,
      });
    }
    obs.push(
      {
        viewId: 'v-a',
        pageKey: 'a|b',
        surfaceKey: 'c',
        templateKey: 'T-a',
        platform: 'web',
        viewportWidth: 1440,
        direction: 'ltr',
        archetype: 'modal-form',
        logicalSlot: 'footer-end',
        primaryLogicalSide: 'end',
        complete: true,
      },
      {
        viewId: 'v-b',
        pageKey: 'a',
        surfaceKey: 'b|c',
        templateKey: 'T-b',
        platform: 'web',
        viewportWidth: 1440,
        direction: 'ltr',
        archetype: 'modal-form',
        logicalSlot: 'footer-end',
        primaryLogicalSide: 'end',
        complete: true,
      },
    );
    const out = analyzeCrossViewConsistency(obs);
    const slotBucket = out.buckets.find((b) => b.trait === 'slot');
    expect(slotBucket?.canonicalInstanceCount).toBe(10);
    expect(slotBucket?.templateCount).toBe(10);
    expect(slotBucket?.status).toBe('consistent');
  });

  it('#13: DTCG RFC 6901 §6 percent-decodes URI fragment JSON Pointer (#/a%20b -> "a b", not "a%20b")', () => {
    const parsed = parseDtcgTokens({
      'a b': { $type: 'dimension', $value: { value: 8, unit: 'px' } },
      'a%20b': { $type: 'dimension', $value: { value: 17, unit: 'px' } },
      refSpace: { $type: 'dimension', $ref: '#/a%20b/$value' },
      refLiteralPct: { $type: 'dimension', $ref: '#/a%2520b/$value' },
    });
    expect(parsed.tokens.refSpace).toMatchObject({ value: 8, unit: 'px' });
    expect(parsed.tokens.refLiteralPct).toMatchObject({ value: 17, unit: 'px' });
  });

  it('#14: empty-chart-canvas computes 2D union area of duplicate exclusion rects (15%+15% stays 15%, not 30%)', () => {
    const img = createPixelImage(400, 200, [255, 255, 255, 255]);
    const plot = makeBoxRect(0, 0, 200, 100);
    const dupEx = makeBoxRect(0, 0, 30, 100); // 15% of plot area
    const out = evaluateEmptyChartCanvas(
      [
        {
          kind: 'plot',
          frameId: 'frame:0',
          subject: makeFrozenPaintRef('W-chart', plot, { selector: '#chart' }),
          plot,
          exclude: [dupEx, dupEx],
          ticks: 4,
          legend: true,
          axis: 'explicit',
          empty: 'no',
        },
      ],
      img,
      1,
      'px',
    );
    expect(out.candidates).toHaveLength(1);
    expect(out.skips).toEqual([]);
  });
});
