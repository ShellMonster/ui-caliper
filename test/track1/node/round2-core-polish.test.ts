import { describe, expect, it } from 'vitest';
import { makeBoxRect } from '../../../src/core/geometry.js';
import { runOpticalV2 } from '../../../src/core/optical/v2/run.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import type { PixelImage } from '../../../src/core/png-codec.js';
import { evaluateGluedDoubleVButtons, type GluedButtonItem } from '../../../src/core/rules/coverage/glued-buttons.js';
import { analyzeSpacingAndGeometry } from '../../../src/core/rules/spacing/analyze.js';
import { parseDtcgTokens } from '../../../src/core/tokens/v2/dtcg.js';
import { matchTokenValue } from '../../../src/core/tokens/v2/nearest.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { ExtractedPageContext } from '../../../src/core/types/observation.js';
import type { Witness } from '../../../src/core/types/paint.js';

function makeBtnAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  extra: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: id,
    selector: `#${id}`,
    rect: makeBoxRect(left, top, left + width, top + height),
    regionId: 'main',
    ancestorAtomIds: [],
    hasDistinctSurface: true,
    ...extra,
  };
}

function makeCardAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  contentBounds: { left: number; top: number; right: number; bottom: number },
  extra: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'card',
    tag: 'div',
    label: id,
    selector: `#${id}`,
    rect: makeBoxRect(left, top, left + width, top + height),
    contentBounds: makeBoxRect(
      contentBounds.left,
      contentBounds.top,
      contentBounds.right,
      contentBounds.bottom,
    ),
    regionId: 'main',
    ancestorAtomIds: [],
    hasDistinctSurface: true,
    ...extra,
  };
}

function makeObsKey(width = 1280, height = 800) {
  return {
    ordinal: 1,
    requested: 'http://127.0.0.1/',
    effective: 'http://127.0.0.1/',
    platform: 'web' as const,
    profile: 'default',
    width,
    height,
    scheme: 'light' as const,
    motion: 'no-preference' as const,
    step: 0,
    fold: 0,
    scrollX: 0,
    scrollY: 0,
    layerPath: ['base'],
  };
}

function makeCtx(
  width: number,
  height: number,
  atoms: readonly VisualAtom[],
  witnesses: readonly Witness[],
): ExtractedPageContext {
  return {
    unit: 'px',
    scaleFactor: 1,
    frameId: 'frame:0',
    generation: 1,
    key: makeObsKey(width, height),
    scopes: [
      {
        id: 'doc:0',
        kind: 'document',
        compareGroup: 'doc:0',
        transform: [1, 0, 0, 1, 0, 0],
        clip: makeBoxRect(0, 0, width, height),
      },
    ],
    atoms,
    witnesses: { state: 'measured', data: witnesses, truncated: false },
    masks: { state: 'measured', data: [], truncated: false },
    targets: { state: 'not-run', reason: 'test' },
    styles: { state: 'not-run', reason: 'test' },
    workspace: { state: 'not-run', reason: 'test' },
    stats: {},
  };
}

function makeSolidImageWithTextBand(
  width: number,
  height: number,
  bg: [number, number, number],
  bands: readonly { x0: number; y0: number; x1: number; y1: number; fg: [number, number, number] }[],
): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = bg[0];
    data[i * 4 + 1] = bg[1];
    data[i * 4 + 2] = bg[2];
    data[i * 4 + 3] = 255;
  }
  for (const b of bands) {
    for (let y = Math.max(0, Math.floor(b.y0)); y < Math.min(height, Math.ceil(b.y1)); y++) {
      for (let x = Math.max(0, Math.floor(b.x0)); x < Math.min(width, Math.ceil(b.x1)); x++) {
        // Draw alternating horizontal strokes so text bins detect clear ink
        if ((x + y) % 2 === 0) {
          const idx = (y * width + x) * 4;
          data[idx] = b.fg[0];
          data[idx + 1] = b.fg[1];
          data[idx + 2] = b.fg[2];
          data[idx + 3] = 255;
        }
      }
    }
  }
  return { width, height, data };
}

describe('Round 2 Core Polish (Group 1, Items 1-6)', () => {
  it('#1: glued-buttons withdraws unverified crowded finding when STR query is partial (96 candidates + nearer exempt tab) and propagates geometry.truncated', () => {
    const buttons: GluedButtonItem[] = [
      {
        id: 'A',
        scope: 'doc:0',
        selector: '#A',
        parentSelector: '#bar',
        rect: makeBoxRect(0, 50, 60, 90),
        radii: { tl: 6, tr: 6, br: 6, bl: 6 },
        hasDistinctSurface: true,
      },
      {
        id: 'B',
        scope: 'doc:0',
        selector: '#B-tab',
        parentSelector: '#bar',
        rect: makeBoxRect(60, 69, 120, 109),
        radii: { tl: 6, tr: 6, br: 6, bl: 6 },
        hasDistinctSurface: true,
        inTabOrRadioGroup: true,
      },
    ];
    for (let i = 0; i < 96; i++) {
      buttons.push({
        id: `C${i}`,
        scope: 'doc:0',
        selector: `#C${i}`,
        parentSelector: '#bar',
        rect: makeBoxRect(61, 31, 121, 71),
        radii: { tl: 6, tr: 6, br: 6, bl: 6 },
        hasDistinctSurface: true,
      });
    }

    const out = evaluateGluedDoubleVButtons(buttons, { frameId: 'frame:0', scopeId: 'doc:0' });
    const crowdedFromA = out.candidates.filter((c) => c.anchor.selector === '#A');
    expect(crowdedFromA).toHaveLength(0);
    expect(out.skips.some((s) => s.reason === 'neighbor-probe-budget-exhausted')).toBe(true);

    // End-to-end pipeline propagation: extension recall truncation records in coverage.extensions without polluting core geometry.truncated
    const ctx = makeCtx(1280, 800, [], []);
    const res = analyzeAtomsAndOptical({
      atoms: [],
      viewport: { width: 1280, height: 800 },
      platform: 'web',
      unit: 'px',
      extendedChecks: true,
      extendedContext: ctx,
      buttonCorners: buttons,
    });
    expect(res.coverage?.geometry.truncated).toBe(false);
    expect(res.coverage?.extensions).toEqual({
      truncated: true,
      truncatedChannels: ['recall'],
    });
  });

  it('#2: card-padding binary-searches nearest same-row peer B behind 64 distant left cards without false vertical asymmetry', () => {
    const cards: VisualAtom[] = [];
    // 64 cards to the left in the same row bucket (top 103, height 100 -> bottom 203)
    for (let i = 0; i < 64; i++) {
      const x = 10 + i * 108;
      cards.push(
        makeCardAtom(
          `L${i}`,
          x,
          103,
          100,
          100,
          { left: x + 12, top: 103 + 12, right: x + 88, bottom: 203 - 12 },
          { regionId: i % 2 === 0 ? 'reg-even' : 'reg-odd' },
        ),
      );
    }
    // Same-row peer B at (7100, 102)
    cards.push(
      makeCardAtom('B', 7100, 102, 100, 100, {
        left: 7112,
        top: 114,
        right: 7188,
        bottom: 190,
      }),
    );
    // Card A at (7300, 100) with top:8, bottom:16 (stretched row peer B matches within 2px)
    cards.push(
      makeCardAtom('A', 7300, 100, 100, 100, {
        left: 7312,
        top: 108,
        right: 7388,
        bottom: 184,
      }),
    );

    const res = analyzeSpacingAndGeometry(cards, { width: 7600, height: 800 });
    const aVertFindings = res.findings.filter(
      (f) => f.rule === 'card-padding-vertical-asymmetry' && f.subject.id === 'A',
    );
    expect(aVertFindings).toHaveLength(0);
  });

  it('#3: IEEE-754 subtraction noise (32.01 - 24.01 vs 8 tol 0) snaps cleanly while real 8.0041 vs 8.004 fires, AND 65-sibling token cap never taints drawerActions', () => {
    // Part A: IEEE-754 subtraction noise <= 1e-9 vs real 0.0001 delta
    const fpGap = 32.01 - 24.01; // 7.9999999999999964
    expect(fpGap).not.toBe(8);
    const snapMatch = matchTokenValue([8], fpGap, 0);
    expect(snapMatch.passed).toBe(true);
    expect(snapMatch.delta).toBe(0);

    const realDelta = matchTokenValue([8.004], 8.0041, 0);
    expect(realDelta.passed).toBe(false);
    expect(realDelta.delta).toBeCloseTo(0.0001, 6);

    // Part B: 65 unrelated siblings truncate token gap sampling, MUST NOT skip drawerActions
    const siblings: VisualAtom[] = [];
    for (let i = 0; i < 65; i++) {
      siblings.push(
        makeBtnAtom(`sib-${i}`, 10 + i * 28, 10, 20, 24, {
          directParentId: 'toolbar',
        }),
      );
    }
    const res = analyzeAtomsAndOptical({
      atoms: siblings,
      viewport: { width: 2000, height: 800 },
      platform: 'web',
      unit: 'px',
      workspaceFacts: {
        hasDockedPrimarySidebar: false,
        measuredTableRowCount: 0,
        formControlRatio: 0,
        heroEvidenceScore: 0,
        totalInteractiveCount: 65,
        peerFilterGroups: [],
        kpiGrids: [],
        desktopPrimaryNavEllipsis: [],
        actionBars: [
          {
            containerId: '#drawer',
            containerKind: 'drawer',
            archetype: 'drawer-form',
            direction: 'ltr',
            physicalSlot: 'footer-right',
            logicalSlot: 'footer-end',
            primaryPhysicalSide: 'right',
            primaryLogicalSide: 'end',
            gapPx: 4,
            buttonCount: 2,
            atomIds: ['d-cancel', 'd-save'],
          },
        ],
        formLabelGroups: [],
        truncated: false,
        nodesVisited: 100,
      },
      analyzerOptions: {
        layoutSpec: {
          version: 2,
          rules: [],
          designTokens: [],
          conventions: {
            drawerActions: { minGapPx: 8 },
          },
        },
      },
    });
    expect(res.specSkips ?? []).toEqual([]);
    expect(res.specViolations?.some((v) => v.basis === 'project-convention-spec')).toBe(true);
  });

  it('#4: extended 128-candidate cap telemetry does not mix base findings into limit/attempted/retained', () => {
    const witnesses: Witness[] = [];
    for (let i = 0; i < 129; i++) {
      const y = 20 + i * 4;
      witnesses.push({
        kind: 'break',
        frameId: 'frame:0',
        subject: {
          id: `W-brk-${i}`,
          scope: 'doc:0',
          container: '#list',
          selector: `#tok-${i}`,
          rect: makeBoxRect(10, y, 80, y + 36),
        },
        token: 'date',
        length: 10,
        offset: 4,
        lines: [
          makeBoxRect(10, y, 50, y + 16),
          makeBoxRect(10, y + 18, 60, y + 34),
        ],
      });
    }
    const ctx = makeCtx(1280, 800, [], witnesses);
    // Add 1 base finding (asymmetric card padding) alongside 129 extended break witnesses
    const baseCard = makeCardAtom('card-base', 400, 100, 200, 100, {
      left: 408,
      top: 112,
      right: 572,
      bottom: 188,
    });
    const res = analyzeAtomsAndOptical({
      atoms: [baseCard],
      viewport: { width: 1280, height: 800 },
      platform: 'web',
      unit: 'px',
      extendedChecks: true,
      extendedContext: ctx,
    });
    expect(res.coverage?.geometry.truncated).toBe(true);
    expect(res.perf.truncation?.findings).toEqual({
      limit: 128,
      attempted: 129,
      retained: 128,
    });
  });

  it('#5: runOpticalV2 deduplicates APCA references across action-text and baseMeasurements (no double counting or conflicting 0-Lc entries)', () => {
    const img = makeSolidImageWithTextBand(400, 200, [255, 255, 255], [
      { x0: 25, y0: 25, x1: 125, y1: 40, fg: [187, 187, 187] },
      { x0: 25, y0: 75, x1: 125, y1: 90, fg: [187, 187, 187] },
    ]);
    const a1 = makeBtnAtom('A-1', 20, 20, 130, 24, {
      selector: '#pay-1',
      hasDistinctSurface: false,
      fontSizePx: 14,
      fontWeight: 400,
    });
    const a2 = makeBtnAtom('A-2', 20, 70, 130, 24, {
      selector: '#pay-2',
      hasDistinctSurface: false,
      fontSizePx: 14,
      fontWeight: 400,
    });
    const witnesses: Witness[] = [
      {
        kind: 'action',
        frameId: 'frame:0',
        subject: { id: 'W-a1', atomId: 'A-1', scope: 'doc:0', container: '#main', selector: '#pay-1', rect: a1.rect },
        lines: [makeBoxRect(24, 24, 126, 40)],
        size: 14,
        weight: 400,
        wall: false,
        enabled: true,
      },
      {
        kind: 'action',
        frameId: 'frame:0',
        subject: { id: 'W-a2', atomId: 'A-2', scope: 'doc:0', container: '#main', selector: '#pay-2', rect: a2.rect },
        lines: [makeBoxRect(24, 74, 126, 90)],
        size: 14,
        weight: 400,
        wall: false,
        enabled: true,
      },
    ];
    const ctx = makeCtx(400, 200, [a1, a2], witnesses);
    const baseMetrics = (atom: VisualAtom) => ({
      atom,
      metrics: {
        pillRect: atom.rect,
        inkRect: makeBoxRect(atom.rect.left + 4, atom.rect.top + 4, atom.rect.right - 4, atom.rect.bottom - 4),
        topGap: 4,
        bottomGap: 4,
        leftGap: 4,
        rightGap: 4,
        asymmetry: 0,
        horizontalAsymmetry: 0,
        hasDescender: false,
        unit: 'px' as const,
        textLeftInset: 4,
        inkCentroidOffsetY: 0,
        contrastRatio: 1.9,
      },
    });
    const out = runOpticalV2({
      context: ctx,
      screenshot: img,
      baseMeasurements: [baseMetrics(a1), baseMetrics(a2)],
      options: { lang: 'en', enableApca: true, enableActionText: true },
    });
    // Exactly 2 canonical APCA entries (1 per button), NOT 4!
    expect(out.apcaReferences).toHaveLength(2);
    for (const ref of out.apcaReferences) {
      expect(Math.abs(ref.measured.lc)).toBeGreaterThan(10);
    }
  });

  it('#6: RFC 6901 §6 percent-decodes fragment BEFORE splitting on / (#/a%2Fb -> a.b) and rejects invalid ~2 escapes', () => {
    const doc = {
      a: {
        b: { $type: 'dimension', $value: { value: 8, unit: 'px' } },
      },
      'a/b': { $type: 'dimension', $value: { value: 17, unit: 'px' } },
      refNested: { $ref: '#/a%2Fb/$value' },
      refLiteralSlash: { $ref: '#/a~1b/$value' },
    };
    const parsed = parseDtcgTokens(doc);
    expect(parsed.tokens.refNested).toMatchObject({ type: 'dimension', value: 8, unit: 'px' });
    expect(parsed.tokens.refLiteralSlash).toMatchObject({ type: 'dimension', value: 17, unit: 'px' });

    expect(() =>
      parseDtcgTokens({
        bad: { $ref: '#/a~2b/$value' },
      }),
    ).toThrow(/Invalid tilde escape/);
    expect(() =>
      parseDtcgTokens({
        badTrail: { $ref: '#/a~/$value' },
      }),
    ).toThrow(/Invalid tilde escape/);
  });
});
