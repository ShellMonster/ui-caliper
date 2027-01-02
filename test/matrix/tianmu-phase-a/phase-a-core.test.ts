import { describe, expect, it } from 'vitest';
import { decodeCoverage } from '../../../src/adapters/web/extractor/wire/coverage/decode.js';
import {
  isToggleOrRangeWidget,
  resolveControlHeightMetrics,
  resolveEffectiveVisualHeight,
} from '../../../src/core/control-visual-metrics.js';
import { resolveIntrinsicVisualRect, resolveVisualRect } from '../../../src/core/evidence/bounds.js';
import { makeBoxRect } from '../../../src/core/geometry.js';
import { analyzePillOpticalAlignment } from '../../../src/core/optical/analyze.js';
import {
  isThinStrokeCjkAaVerifiedPass,
  measureLineBackdropUniformity,
} from '../../../src/core/optical/contrast-wcag.js';
import { evaluateActionTextWitness, type ActionWitness } from '../../../src/core/optical/v2/action-text.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import type { PixelImage } from '../../../src/core/png-codec.js';
import { analyzeRailGrid } from '../../../src/core/rails/analyze.js';
import { evaluateTokensV2 } from '../../../src/core/tokens/v2/evaluate.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { LayoutSpec } from '../../../src/core/types/l2/spec.js';
import type { ProbeVerdict } from '../../../src/core/types/l0/extensions.js';
import {
  classifyTypographyRole,
  isSecondaryTableCellStackEntry,
} from '../../../src/core/typography-roles.js';

function box(left: number, top: number, width: number, height: number): BoxRect {
  return makeBoxRect(left, top, left + width, top + height);
}

function makeAtom(id: string, rect: BoxRect, overrides: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id, kind: 'control', subKind: 'button', tag: 'button', controlTag: 'button',
    label: `button "${id}"`, text: id, selector: `#${id}`, regionId: 'main',
    directParentId: 'form-1', ancestorAtomIds: [], hasDistinctSurface: true,
    fontSizePx: 14, fontWeight: 400, rect, ...overrides,
  };
}

function makeSolidImage(width: number, height: number, rgb: readonly [number, number, number]): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    data[o] = rgb[0];
    data[o + 1] = rgb[1];
    data[o + 2] = rgb[2];
    data[o + 3] = 255;
  }
  return { width, height, data };
}

function fillRect(
  img: PixelImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgb: readonly [number, number, number],
): void {
  const cx0 = Math.max(0, Math.floor(x0));
  const cy0 = Math.max(0, Math.floor(y0));
  const cx1 = Math.min(img.width, Math.ceil(x1));
  const cy1 = Math.min(img.height, Math.ceil(y1));
  for (let y = cy0; y < cy1; y++) {
    for (let x = cx0; x < cx1; x++) {
      const o = (y * img.width + x) * 4;
      img.data[o] = rgb[0];
      img.data[o + 1] = rgb[1];
      img.data[o + 2] = rgb[2];
      img.data[o + 3] = 255;
    }
  }
}

function drawThinStrokeBars(
  img: PixelImage,
  x0: number,
  y0: number,
  width: number,
  height: number,
  rgb: readonly [number, number, number],
): void {
  // Draw crisp 1px horizontal + vertical glyph-like strokes spanning the interior
  fillRect(img, x0 + 2, y0 + 2, x0 + width - 2, y0 + 3, rgb);
  fillRect(img, x0 + 2, y0 + Math.floor(height / 2), x0 + width - 2, y0 + Math.floor(height / 2) + 1, rgb);
  fillRect(img, x0 + 2, y0 + height - 3, x0 + width - 2, y0 + height - 2, rgb);
  for (let x = x0 + 3; x < x0 + width - 3; x += 6) {
    fillRect(img, x, y0 + 2, x + 1, y0 + height - 2, rgb);
  }
}

function blendRgb(
  bg: readonly [number, number, number],
  fg: readonly [number, number, number],
  t: number,
): [number, number, number] {
  return [
    Math.round(bg[0] + (fg[0] - bg[0]) * t),
    Math.round(bg[1] + (fg[1] - bg[1]) * t),
    Math.round(bg[2] + (fg[2] - bg[2]) * t),
  ];
}

describe('Tianmu Phase A SSOT Root-Cause Fixes (#1, #2, #3, #11, #15) — Pure Node', () => {
  describe('#1 Table cell vertical primary/secondary stack typography SSOT', () => {
    it('demotes vertically stacked secondary cell lines to caption-meta while keeping inline peers as field-value', () => {
      const primary = { rect: box(394, 428.27, 154, 26.89), fontSize: 14, fontWeight: 500, textColorRgb: [31, 41, 55] as const };
      const stackedSubSmaller = { rect: box(398, 451.16, 154, 15), fontSize: 12, fontWeight: 400, textColorRgb: [140, 140, 140] as const };
      const stackedSubLighter = { rect: box(398, 455, 120, 18), fontSize: 14, fontWeight: 400, textColorRgb: [31, 41, 55] as const };
      const stackedSubMutedGray = { rect: box(398, 455, 120, 18), fontSize: 14, fontWeight: 500, textColorRgb: [140, 140, 140] as const };
      const sameLineHorizontalPeer = { rect: box(552, 430, 60, 20), fontSize: 12.5, fontWeight: 400, textColorRgb: [31, 41, 55] as const };

      expect(isSecondaryTableCellStackEntry(primary, stackedSubSmaller)).toBe(true);
      expect(isSecondaryTableCellStackEntry(primary, stackedSubLighter)).toBe(true);
      expect(isSecondaryTableCellStackEntry(primary, stackedSubMutedGray)).toBe(true);
      expect(isSecondaryTableCellStackEntry(primary, sameLineHorizontalPeer)).toBe(false);

      expect(classifyTypographyRole({ tag: 'span', text: 'ID: ssp-e2e-1635', inTableCell: true, tableCellPrimaryFontSize: 14, fontSize: 12 })).toBe('caption-meta');
      expect(classifyTypographyRole({ tag: 'span', text: 'SSP E2E', inTableCell: true, tableCellPrimaryFontSize: 14, fontSize: 14 })).toBe('field-value');
    });
  });

  describe('#2 Intrinsic visual bounds for viewport-edge clipped controls', () => {
    it('preserves intrinsic height across L0 column-height & L2 controlHeights while keeping resolveVisualRect clipped', () => {
      const f1 = makeAtom('f1', box(179, 680, 400, 32), { subKind: 'field', controlTag: 'select', formId: 'edit-form' });
      const f2 = makeAtom('f2', box(179, 736, 400, 32), { subKind: 'field', controlTag: 'select', formId: 'edit-form' });
      const f3Clipped = makeAtom('f3-clipped', box(179, 790, 400, 32), {
        subKind: 'field',
        controlTag: 'select',
        formId: 'edit-form',
        visibleRect: box(179, 790, 400, 10),
      });

      expect(resolveIntrinsicVisualRect(f3Clipped).rect.height).toBe(32);
      expect(resolveVisualRect(f3Clipped).rect.height).toBe(10);
      expect(resolveEffectiveVisualHeight(f3Clipped)).toBe(32);
      expect(resolveControlHeightMetrics(f3Clipped, 1280).visualHeight).toBe(32);

      const spec: LayoutSpec = {
        version: 2,
        rules: [],
        conventions: {
          controlHeights: [{ id: 'sel-min', role: 'select', minVisualHeight: 28, maxVisualHeight: 36 }],
        },
      };
      const passRes = analyzeAtomsAndOptical({
        atoms: [f1, f2, f3Clipped],
        viewport: { width: 1280, height: 800 },
        analyzerOptions: { layoutSpec: spec },
      });
      expect(passRes.findings.filter((f) => f.rule === 'column-control-height-inconsistent')).toEqual([]);
      expect(passRes.specViolations ?? []).toEqual([]);

      // Negative control: genuine 26px control clipped at viewport bottom MUST still fire error (-6px)
      const f3RealShort = makeAtom('f3-short', box(179, 790, 400, 26), {
        subKind: 'field',
        controlTag: 'select',
        formId: 'edit-form',
        visibleRect: box(179, 790, 400, 10),
      });
      const failRes = analyzeAtomsAndOptical({
        atoms: [f1, f2, f3RealShort],
        viewport: { width: 1280, height: 800 },
        analyzerOptions: { layoutSpec: spec },
      });
      const colFindings = failRes.findings.filter((f) => f.rule === 'column-control-height-inconsistent');
      expect(colFindings).toHaveLength(1);
      expect(colFindings[0].subject.id).toBe('f3-short');
      expect(colFindings[0].deltaPx).toBe(-6);
      expect(colFindings[0].severity).toBe('error');
      expect(failRes.specViolations?.map((v) => `${v.ruleId}:${v.atomIds[0]}:${v.measured}`)).toEqual([
        'sel-min:f3-short:26',
      ]);
    });

    it('skips native accessibility-tree edge-clipped controls without visualRect while catching unclipped or explicit-visualRect short controls', () => {
      const mkAx = (id: string, top: number, h: number, extra: Partial<VisualAtom> = {}) =>
        makeAtom(id, box(20, top, 300, h), {
          subKind: 'field',
          tag: 'input',
          controlTag: 'input',
          boundsEvidence: { layout: 'accessibility-tree' },
          ...extra,
        });
      const base4 = [mkAx('n1', 480, 32), mkAx('n2', 550, 32), mkAx('n3', 620, 32), mkAx('n4', 690, 32)];

      // Positive 1: AX-tree atom touching viewport bottom edge (top: 790, bottom: 800, vh: 800) -> 0 FP + unverified:edge-clipped
      const vpVerdicts: ProbeVerdict[] = [];
      const vpRes = analyzeAtomsAndOptical({
        atoms: [...base4, mkAx('ax-vp-edge', 790, 10)],
        viewport: { width: 1280, height: 800 },
        probeVerdictsOut: vpVerdicts,
      });
      expect(vpRes.findings.filter((f) => f.rule === 'column-control-height-inconsistent')).toEqual([]);
      expect(
        vpVerdicts.find((v) => v.subject.atomId === 'ax-vp-edge' && v.rule === 'column-control-height-inconsistent'),
      ).toMatchObject({ state: 'unverified', reason: 'edge-clipped' });

      // Positive 2: Native AX scroll-clipped boundary (visible: accessibility-tree, visibleRect height 10) -> 0 FP
      const scrollRes = analyzeAtomsAndOptical({
        atoms: [
          ...base4,
          mkAx('ax-scroll', 760, 10, {
            boundsEvidence: { layout: 'accessibility-tree', visible: 'accessibility-tree' },
            visibleRect: box(20, 760, 300, 10),
          }),
        ],
        viewport: { width: 1280, height: 800 },
      });
      expect(scrollRes.findings.filter((f) => f.rule === 'column-control-height-inconsistent')).toEqual([]);

      // Negative 1: Mid-screen short AX-tree control (top: 700, bottom: 710, 90px above viewport bottom) -> MUST fire
      const midShortRes = analyzeAtomsAndOptical({
        atoms: [mkAx('m1', 420, 32), mkAx('m2', 490, 32), mkAx('m3', 560, 32), mkAx('m4', 630, 32), mkAx('ax-mid-short', 700, 10)],
        viewport: { width: 1280, height: 800 },
      });
      expect(midShortRes.findings.filter((f) => f.rule === 'column-control-height-inconsistent').map((f) => f.subject.id)).toEqual(['ax-mid-short']);

      // Negative 2: Edge-touching control WITH explicit visualRect (height: 10) -> MUST fire
      const explicitVisRes = analyzeAtomsAndOptical({
        atoms: [...base4, mkAx('ax-vis-short', 790, 10, { visualRect: box(20, 790, 300, 10) })],
        viewport: { width: 1280, height: 800 },
      });
      expect(explicitVisRes.findings.filter((f) => f.rule === 'column-control-height-inconsistent').map((f) => f.subject.id)).toEqual(['ax-vis-short']);
    });
  });

  describe('#3 L2 controlHeights button-solid exclusion of non-text icon & handle controls', () => {
    it('excludes icon-button, edge-handle, corner-dismiss, floating-tool, circular & surfaceless buttons while catching tall solid buttons', () => {
      const spec: LayoutSpec = {
        version: 2,
        rules: [],
        conventions: {
          controlHeights: [{ id: 'btn-solid-max', role: 'button-solid', maxVisualHeight: 40, tolerance: 0.5 }],
        },
      };
      const edgeHandle = makeAtom('a15-edge', box(172, 422, 32, 56), {
        controlTag: 'icon-button',
        isEdgeHandle: true,
        text: undefined,
      });
      const iconOnly = makeAtom('icon-only', box(300, 100, 48, 48), {
        controlTag: 'icon-button',
        text: undefined,
      });
      const cornerClose = makeAtom('close-x', box(600, 100, 44, 44), {
        isCornerDismissButton: true,
      });
      const floatingTool = makeAtom('fab-help', box(1200, 700, 52, 52), {
        isFloatingTool: true,
      });
      const circular = makeAtom('avatar-btn', box(1180, 20, 48, 48), {
        isCircularControl: true,
      });
      const ghostBtn = makeAtom('ghost-tall', box(400, 100, 96, 48), {
        hasDistinctSurface: false,
      });
      const okSolid = makeAtom('ok-solid', box(400, 200, 100, 32), {
        hasDistinctSurface: true,
        text: '查询',
      });
      const badSolid = makeAtom('bad-solid', box(520, 200, 120, 52), {
        hasDistinctSurface: true,
        text: '提交订单',
      });

      const res = evaluateTokensV2({
        spec,
        platform: 'web',
        unit: 'px',
        viewportWidth: 1280,
        viewKey: 'v-phase-a',
        scopeId: 'all',
        retainedAtoms: [
          edgeHandle,
          iconOnly,
          cornerClose,
          floatingTool,
          circular,
          ghostBtn,
          okSolid,
          badSolid,
        ],
      });
      expect(res.violations).toHaveLength(1);
      expect(res.violations[0]).toMatchObject({
        ruleId: 'btn-solid-max',
        atomIds: ['bad-solid'],
        expected: 40,
        measured: 52,
        delta: 12,
      });
    });
  });

  describe('#11 Switch & surfaceless button isolation in row-height-inconsistent (preserving y-rail-row-misalign)', () => {
    it('exempts Switch vs link/Select height diffs while preserving misaligned Switch & same-family height drifts', () => {
      const sw = makeAtom('sw-1', box(100, 205, 28, 16), { controlTag: 'switch', role: 'switch' });
      const textBtn = makeAtom('txt-1', box(150, 202, 110, 22), {
        controlTag: 'button',
        hasDistinctSurface: false,
      });
      expect(isToggleOrRangeWidget(sw)).toBe(true);
      expect(isToggleOrRangeWidget(textBtn)).toBe(false);

      const cleanTableRow = analyzeRailGrid([sw, textBtn], { width: 1280, height: 800 });
      expect(cleanTableRow.findings.filter((f) => f.rule === 'row-height-inconsistent')).toEqual([]);

      const sel = makeAtom('sel-1', box(100, 189, 140, 32), { subKind: 'field', controlTag: 'select' });
      const centeredSw = makeAtom('sw-center', box(260, 194, 44, 22), {
        controlTag: 'switch',
        role: 'switch',
      });
      const cleanFilterRow = analyzeRailGrid([sel, centeredSw], { width: 1280, height: 800 });
      expect(cleanFilterRow.findings.filter((f) => f.rule === 'row-height-inconsistent')).toEqual([]);
      expect(cleanFilterRow.findings.filter((f) => f.rule === 'y-rail-row-misalign')).toEqual([]);

      // Uncentered Switch next to 32px Select MUST still fire y-rail-row-misalign
      const offCenterSw = makeAtom('sw-off', box(260, 191, 44, 22), {
        controlTag: 'switch',
        role: 'switch',
      });
      const misalignRes = analyzeRailGrid([sel, offCenterSw], { width: 1280, height: 800 });
      expect(misalignRes.findings.some((f) => f.rule === 'y-rail-row-misalign')).toBe(true);
      expect(misalignRes.findings.filter((f) => f.rule === 'row-height-inconsistent')).toEqual([]);

      // Two switches of different heights MUST fire row-height-inconsistent
      const swSmall = makeAtom('sw-s', box(100, 303, 28, 16), { controlTag: 'switch', role: 'switch' });
      const swLarge = makeAtom('sw-l', box(160, 300, 44, 22), { controlTag: 'switch', role: 'switch' });
      const swMismatch = analyzeRailGrid([swSmall, swLarge], { width: 1280, height: 800 });
      expect(swMismatch.findings.some((f) => f.rule === 'row-height-inconsistent')).toBe(true);

      // Same-row Input (32px) vs solid Button (26px) MUST still fire row-height-inconsistent
      const inp = makeAtom('inp-1', box(100, 400, 180, 32), { subKind: 'field', controlTag: 'input' });
      const solidBtn = makeAtom('btn-1', box(296, 403, 88, 26), {
        subKind: 'button',
        controlTag: 'button',
        hasDistinctSurface: true,
      });
      const inputBtnMismatch = analyzeRailGrid([inp, solidBtn], { width: 1280, height: 800 });
      expect(inputBtnMismatch.findings.some((f) => f.rule === 'row-height-inconsistent')).toBe(true);
    });
  });

  describe('#15 Dual-channel 14px thin-stroke CJK contrast SSOT & wire decode', () => {
    it('prevents wall.ts from collapsing zero-padding surfaceless CJK buttons and records contrastPassedAtomIds', () => {
      const bg: readonly [number, number, number] = [255, 255, 255];
      const cssFg: readonly [number, number, number] = [207, 19, 34]; // #cf1322 (5.57:1 on #fff)
      const aaFg = blendRgb(bg, cssFg, 0.8); // ~3.82:1 AA pixel blend
      const img = makeSolidImage(160, 100, bg);
      // Zero-padding 28x22 button at (40, 30), 12px-tall thin CJK glyph strokes centered vertically (y=35..47)
      drawThinStrokeBars(img, 40, 35, 28, 12, aaFg);

      const atom = makeAtom('del-btn', box(40, 30, 28, 22), {
        text: '删除',
        hasDistinctSurface: false,
        isPillCandidate: true,
        fontSizePx: 14,
        fontWeight: 400,
        textColorRgb: cssFg,
      });

      const optical = analyzePillOpticalAlignment([atom], img, 1, 'px');
      expect(optical.measurements).toHaveLength(1);
      expect(optical.measurements[0].metrics.pillRect.height).toBe(22);
      expect(optical.measurements[0].metrics.hasPixelSurface).toBe(false);
      expect(optical.findings.filter((f) => f.rule === 'low-contrast-text')).toEqual([]);
      expect(optical.contrastPassedAtomIds).toContain('del-btn');
    });

    it('enforces all 8 gates in action-text v2 and measureLineBackdropUniformity (zero false passes)', () => {
      const darkBg: readonly [number, number, number] = [20, 20, 20]; // #141414
      const darkAccent: readonly [number, number, number] = [121, 128, 202]; // #7980ca (5.047:1 on #141414)
      const aaDark = blendRgb(darkBg, darkAccent, 0.85); // ~3.99:1 pixel blend

      const makeWitness = (overrides: Partial<ActionWitness> = {}): ActionWitness => ({
        kind: 'action',
        frameId: 'frame:0',
        subject: {
          id: 'W-action-1',
          scope: 'doc:0',
          container: 'td',
          selector: '#act-1',
          rect: box(20, 20, 64, 22),
          label: '查看创意',
        },
        lines: [box(20, 22, 60, 18)],
        size: 14,
        weight: 400,
        wall: false,
        enabled: true,
        colorRgb: darkAccent,
        cssBgRgb: darkBg,
        ...overrides,
      });

      // 1. Verified uniform dark backdrop -> PASS
      const uniformImg = makeSolidImage(140, 80, darkBg);
      drawThinStrokeBars(uniformImg, 22, 24, 56, 12, aaDark);
      const uniformBackdrop = measureLineBackdropUniformity(uniformImg, 20, 22, 80, 40, 1, undefined, darkAccent);
      expect(uniformBackdrop?.bgUniformSolid).toBe(true);
      const passEval = evaluateActionTextWitness(makeWitness(), uniformImg, 1);
      expect(passEval.verdict.state).toBe('passed');
      expect(passEval.finding).toBeUndefined();

      // 2. Patch / gradient backdrop inside line ROI -> FAIL (Gate 3)
      const patchImg = makeSolidImage(140, 80, darkBg);
      fillRect(patchImg, 50, 20, 84, 42, [70, 70, 110]);
      drawThinStrokeBars(patchImg, 22, 24, 56, 12, aaDark);
      const patchBackdrop = measureLineBackdropUniformity(patchImg, 20, 22, 80, 40, 1, undefined, darkAccent);
      expect(patchBackdrop?.bgUniformSolid).toBe(false);
      expect(evaluateActionTextWitness(makeWitness(), patchImg, 1).verdict.state).toBe('failed');

      // 3. CSS bg vs pixel bg mismatch -> FAIL (Gate 4)
      expect(
        evaluateActionTextWitness(makeWitness({ cssBgRgb: [48, 48, 48] }), uniformImg, 1).verdict.state,
      ).toBe('failed');

      // 4. True low-contrast CSS color (#ff4d4f on #fff = 3.27:1; #fff on #7980ca = 3.65:1) -> FAIL (Gate 5)
      const whiteImg = makeSolidImage(140, 80, [255, 255, 255]);
      drawThinStrokeBars(whiteImg, 22, 24, 56, 12, [255, 77, 79]);
      expect(
        evaluateActionTextWitness(
          makeWitness({ colorRgb: [255, 77, 79], cssBgRgb: [255, 255, 255] }),
          whiteImg,
          1,
        ).verdict.state,
      ).toBe('failed');

      // 5. Fog/veil t < 0.45 at weight 400 -> FAIL (Gate 7), while weight 100 at t=0.30 stays eligible
      expect(
        isThinStrokeCjkAaVerifiedPass({
          text: '删除',
          fontSizePx: 14,
          fontWeight: 400,
          colorRgb: [207, 19, 34],
          cssBgRgb: [255, 255, 255],
          measuredBgRgb: [255, 255, 255],
          measuredFgRgb: blendRgb([255, 255, 255], [207, 19, 34], 0.3),
          bgUniformSolid: true,
          minWcag: 4.5,
        }),
      ).toBe(false);
      expect(
        isThinStrokeCjkAaVerifiedPass({
          text: '删除',
          fontSizePx: 14,
          fontWeight: 100,
          colorRgb: [207, 19, 34],
          cssBgRgb: [255, 255, 255],
          measuredBgRgb: [255, 255, 255],
          measuredFgRgb: blendRgb([255, 255, 255], [207, 19, 34], 0.3),
          bgUniformSolid: true,
          minWcag: 4.5,
        }),
      ).toBe(true);

      // 6. Gate 1 rejections: truncated label, size > 14, weight > 500, Latin-only text
      expect(
        evaluateActionTextWitness(
          makeWitness({ subject: { ...makeWitness().subject, labelTruncated: true } }),
          uniformImg,
          1,
        ).verdict.state,
      ).toBe('failed');
      expect(evaluateActionTextWitness(makeWitness({ size: 16 }), uniformImg, 1).verdict.state).toBe('failed');
      expect(evaluateActionTextWitness(makeWitness({ weight: 600 }), uniformImg, 1).verdict.state).toBe('failed');
      expect(
        evaluateActionTextWitness(
          makeWitness({ subject: { ...makeWitness().subject, label: 'Delete' } }),
          uniformImg,
          1,
        ).verdict.state,
      ).toBe('failed');
    });

    it('strictly validates optional action witness colorRgb and cssBgRgb in decodeCoverage', () => {
      const basePayload = {
        frameId: 'frame:0',
        scopes: [{ id: 'doc:0', kind: 'document', compareGroup: 'main', transform: [1, 0, 0, 1, 0, 0], clip: box(0, 0, 1280, 800) }],
        witnesses: [{
          kind: 'action', frameId: 'frame:0',
          subject: { id: 'W-action-1', scope: 'doc:0', container: 'td', selector: 'button', rect: box(10, 10, 40, 22), label: '删除' },
          lines: [box(10, 12, 36, 18)], size: 14, weight: 400, wall: false, enabled: true,
          colorRgb: [207, 19, 34], cssBgRgb: [255, 255, 255],
        }],
        buttonCorners: [], recallFacts: [],
        modalScope: { scopedToModal: false, modalKind: 'none', hasBackdrop: false },
        frameSkips: [],
        budgets: { coverCandidates: 0, coverRays: 0, tokenRangeProbes: 0, truncated: false, truncatedChannels: [] },
      };

      const decoded = decodeCoverage(JSON.stringify(basePayload));
      const w = decoded.witnesses[0] as ActionWitness;
      expect(w.colorRgb).toEqual([207, 19, 34]);
      expect(w.cssBgRgb).toEqual([255, 255, 255]);

      const badRange = structuredClone(basePayload);
      badRange.witnesses[0].colorRgb = [256, 0, 0];
      expect(() => decodeCoverage(JSON.stringify(badRange))).toThrow(TypeError);
      const badFloat = structuredClone(basePayload);
      badFloat.witnesses[0].cssBgRgb = [12.5, 0, 0];
      expect(() => decodeCoverage(JSON.stringify(badFloat))).toThrow(TypeError);
      const badLen = structuredClone(basePayload);
      badLen.witnesses[0].colorRgb = [207, 19];
      expect(() => decodeCoverage(JSON.stringify(badLen))).toThrow(RangeError);
    });
  });
});
