import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { extractVisualAtomsInBrowser } from '../src/adapters/web/programs/extractVisualAtomsInBrowser.js';
import {
  analyzeAtomsAndOptical,
  analyzeDomLayoutRules,
  analyzePillOpticalAlignment,
  analyzeRailGrid,
  analyzeSpacingAndGeometry,
  createPixelImage,
  decodePng,
  type BoxRect,
  type VisualAtom,
} from '../src/index.js';

function rect(left: number, top: number, width: number, height: number): BoxRect {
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

function makeAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: id,
    selector: `#${id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    rect: rect(left, top, width, height),
    ...overrides,
  };
}

function fillPixelRect(
  img: ReturnType<typeof createPixelImage>,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgba: [number, number, number, number],
): void {
  const xEnd = Math.min(img.width, Math.round(x0 + w));
  const yEnd = Math.min(img.height, Math.round(y0 + h));
  for (let y = Math.max(0, Math.round(y0)); y < yEnd; y++) {
    for (let x = Math.max(0, Math.round(x0)); x < xEnd; x++) {
      const idx = (y * img.width + x) * 4;
      img.data[idx] = rgba[0];
      img.data[idx + 1] = rgba[1];
      img.data[idx + 2] = rgba[2];
      img.data[idx + 3] = rgba[3];
    }
  }
}

describe('Wave 4 pure core regressions (W4-1..W4-9)', () => {
  it('W4-1a: exempts RTL right-anchored variable-width pills/buttons from x-rail-left-drift while catching RTL right-edge drift', () => {
    const rtlClean: VisualAtom[] = [
      makeAtom('ar-pill-1', 264.75, 231, 45.25, 26, {
        subKind: 'pill',
        tag: 'div',
        text: 'خاص',
        isRtl: true,
        regionId: 'card-1',
      }),
      makeAtom('ar-pill-2', 271.59, 581, 38.41, 26, {
        subKind: 'pill',
        tag: 'div',
        text: 'عالم',
        isRtl: true,
        regionId: 'card-2',
      }),
      // Negative guard: RTL pill whose RIGHT edge drifts +6px off the shared right rail (310 -> 316)
      makeAtom('ar-pill-bad', 277.59, 380, 38.41, 26, {
        subKind: 'pill',
        tag: 'div',
        text: 'أخبار',
        isRtl: true,
        regionId: 'card-3',
      }),
    ];
    const res = analyzeRailGrid(rtlClean, { width: 1280, height: 800 });
    expect(
      res.findings.filter(
        (f) =>
          f.rule === 'x-rail-left-drift' &&
          (f.subject.id === 'ar-pill-2' || f.subject.id === 'ar-pill-1'),
      ),
    ).toHaveLength(0);
    expect(
      res.findings.some((f) => f.rule === 'x-rail-right-drift' && f.subject.id === 'ar-pill-bad'),
    ).toBe(true);
  });

  it('W4-1b: optical descender tolerance covers Arabic/Persian & all-descender yyyy while preserving non-descender drift and calendar +8px TP', () => {
    const img = createPixelImage(400, 260, [255, 255, 255, 255]);
    // 1) All-descender "yyyy" field (height 36, ink shifted low: topGap=15, bottomGap=9 -> asym=+6)
    fillPixelRect(img, 20, 20, 90, 36, [242, 244, 247, 255]);
    fillPixelRect(img, 36, 35, 44, 12, [20, 20, 20, 255]);
    const yyyyField = makeAtom('fld-yyyy', 20, 20, 90, 36, {
      subKind: 'field',
      tag: 'input',
      label: 'input [yyyy]',
      text: 'yyyy',
      fontSizePx: 14,
      hasDistinctSurface: true,
    });

    // 2) Negative guard: non-descender "2026" field with identical +6px downward shift MUST fire
    fillPixelRect(img, 140, 20, 90, 36, [242, 244, 247, 255]);
    fillPixelRect(img, 156, 35, 44, 12, [20, 20, 20, 255]);
    const numField = makeAtom('fld-2026', 140, 20, 90, 36, {
      subKind: 'field',
      tag: 'input',
      label: 'input [2026]',
      text: '2026',
      fontSizePx: 14,
      hasDistinctSurface: true,
    });

    // 3) Arabic pill "خاص" with deep descender asymmetry +2.5px (topGap=9, bottomGap=6.5) -> exempt
    fillPixelRect(img, 20, 90, 60, 26, [20, 60, 120, 255]);
    fillPixelRect(img, 32, 99, 36, 10, [255, 255, 255, 255]);
    const arPill = makeAtom('ar-pill', 20, 90, 60, 26, {
      subKind: 'pill',
      tag: 'div',
      label: 'div "خاص"',
      text: 'خاص',
      isPillCandidate: true,
      hasDistinctSurface: true,
    });

    const opt = analyzePillOpticalAlignment([yyyyField, numField, arPill], img, 1);
    expect(
      opt.findings.filter(
        (f) => f.rule === 'field-text-optical-drift' && f.subject.id === 'fld-yyyy',
      ),
    ).toHaveLength(0);
    expect(
      opt.findings.filter(
        (f) => f.rule === 'field-text-optical-drift' && f.subject.id === 'fld-2026',
      ),
    ).toHaveLength(1);
    expect(
      opt.findings.filter(
        (f) => f.rule === 'pill-text-vertical-asymmetry' && f.subject.id === 'ar-pill',
      ),
    ).toHaveLength(0);

    // Negative guard: timeanddate calendar button (+8px height & bottom drift) MUST still fire!
    const dateInput = makeAtom('dd', 20, 200, 40, 28, { subKind: 'field', tag: 'input' });
    const calBtn = makeAtom('cal-btn', 70, 200, 36, 36, { subKind: 'button', tag: 'button' });
    const railRes = analyzeRailGrid([dateInput, calBtn], { width: 393, height: 852 });
    expect(railRes.findings.some((f) => f.rule === 'row-height-inconsistent')).toBe(true);
    expect(railRes.findings.some((f) => f.rule === 'y-rail-row-misalign')).toBe(true);
  });

  it('W4-2: isolates fixedOverlayGroupId banners from base flow while preserving corner chat over H1 & FAB-vs-Cookie CTA TPs', () => {
    const baseCard = makeAtom('base-card', 40, 500, 760, 280, {
      kind: 'card',
      subKind: 'card',
      tag: 'div',
      hasDistinctSurface: true,
      contentBounds: { left: 56, top: 516, right: 784, bottom: 764 },
    });
    const baseBtn = makeAtom('base-btn', 60, 720, 120, 36, { ancestorAtomIds: ['base-card'] });
    const cookieCard = makeAtom('cookie-bar', 0, 700, 1280, 100, {
      kind: 'card',
      subKind: 'card',
      tag: 'div',
      fixedOverlayGroupId: 'fov-1',
      hasDistinctSurface: true,
      contentBounds: { left: 24, top: 724, right: 1256, bottom: 776 },
    });
    const cookieAgree = makeAtom('cookie-agree', 1100, 730, 110, 40, {
      fixedOverlayGroupId: 'fov-1',
      ancestorAtomIds: ['cookie-bar'],
    });
    // TP Guard 1: corner chat launcher (NOT fixedOverlayGroupId) covering H1 (azure-pricing-calc)
    const heroH1 = makeAtom('hero-h1', 16, 120, 350, 44, {
      kind: 'heading',
      subKind: 'heading',
      tag: 'h1',
    });
    const chatWidget = makeAtom('ask-ms', 120, 110, 250, 60, {
      subKind: 'button',
      tag: 'div',
    });
    // TP Guard 2: floating back-to-top FAB colliding with Cookie CTA (smartasset)
    const backToTopFab = makeAtom('back-top', 1180, 742, 44, 44, {
      isFloatingTool: true,
    });

    const all = [baseCard, baseBtn, cookieCard, cookieAgree, heroH1, chatWidget, backToTopFab];
    const spacing = analyzeSpacingAndGeometry(all, { width: 1280, height: 800 });
    const rails = analyzeRailGrid(all, { width: 1280, height: 800 });

    // Zero cross-layer noise between cookie bar and base flow
    expect(
      spacing.findings.filter(
        (f) =>
          (f.rule === 'element-overlap' || f.rule === 'card-padding-inconsistent') &&
          ((f.subject.id === 'cookie-bar' && f.anchor.id === 'base-card') ||
            (f.subject.id === 'base-card' && f.anchor.id === 'cookie-bar')),
      ),
    ).toHaveLength(0);
    expect(
      rails.findings.filter(
        (f) =>
          f.rule === 'y-rail-row-misalign' &&
          ((f.subject.id === 'cookie-agree' && f.anchor.id === 'base-btn') ||
            (f.subject.id === 'base-btn' && f.anchor.id === 'cookie-agree')),
      ),
    ).toHaveLength(0);

    // TP Guard 1 preserved: chatWidget overlaps heroH1
    expect(
      spacing.findings.some(
        (f) =>
          f.rule === 'element-overlap' &&
          ((f.subject.id === 'ask-ms' && f.anchor.id === 'hero-h1') ||
            (f.subject.id === 'hero-h1' && f.anchor.id === 'ask-ms')),
      ),
    ).toBe(true);
    // TP Guard 2 preserved: backToTopFab overlaps cookieAgree
    expect(
      spacing.findings.some(
        (f) =>
          f.rule === 'element-overlap' &&
          ((f.subject.id === 'back-top' && f.anchor.id === 'cookie-agree') ||
            (f.subject.id === 'cookie-agree' && f.anchor.id === 'back-top')),
      ),
    ).toBe(true);
  });

  it('W4-3: exempts associated label, compound swap button, and non-colliding nav-link padding while keeping real glyph overlaps', () => {
    const fromFld = makeAtom('from', 40, 200, 220, 40, { subKind: 'field', tag: 'input' });
    const toFld = makeAtom('to', 268, 200, 220, 40, { subKind: 'field', tag: 'input' });
    const swapBtn = makeAtom('swap', 248, 204, 32, 32, {
      controlTag: 'icon-button',
      compoundExemptIds: ['from', 'to'],
    });
    const floatLbl = makeAtom('lbl-from', 48, 192, 50, 16, {
      subKind: 'label',
      tag: 'label',
      associatedControlId: 'from',
    });
    // Two-row surfaceless nav-links: boxes overlap vertically by 12px, textLineRects do NOT overlap
    const navRow1 = makeAtom('nav-r1', 40, 40, 120, 50, {
      subKind: 'nav-link',
      tag: 'a',
      hasDistinctSurface: false,
      textLineRects: [rect(50, 52, 90, 16)],
    });
    const navRow2 = makeAtom('nav-r2', 40, 78, 120, 32, {
      subKind: 'nav-link',
      tag: 'a',
      hasDistinctSurface: false,
      textLineRects: [rect(50, 86, 80, 16)],
    });
    // Negative guard: two nav-links whose ACTUAL text lines collide MUST still fire
    const badNav1 = makeAtom('bad-nav-1', 300, 40, 120, 32, {
      subKind: 'nav-link',
      tag: 'a',
      hasDistinctSurface: false,
      textLineRects: [rect(310, 48, 90, 18)],
    });
    const badNav2 = makeAtom('bad-nav-2', 300, 52, 120, 32, {
      subKind: 'nav-link',
      tag: 'a',
      hasDistinctSurface: false,
      textLineRects: [rect(310, 58, 90, 18)],
    });

    const res = analyzeSpacingAndGeometry(
      [fromFld, toFld, swapBtn, floatLbl, navRow1, navRow2, badNav1, badNav2],
      { width: 1280, height: 800 },
    );
    const overlaps = res.findings.filter((f) => f.rule === 'element-overlap');
    expect(overlaps).toHaveLength(1);
    expect([overlaps[0].subject.id, overlaps[0].anchor.id].sort()).toEqual(['bad-nav-1', 'bad-nav-2']);
  });

  it('W4-6: exempts docked side panel items and grouped side-fixed quick tabs while keeping topbar flush search input TP', () => {
    const sidebarItem = makeAtom('ops-item', 0, 160, 240, 40, { inDockedSidePanel: true });
    const tab1 = makeAtom('snu-1', 1167, 70, 113, 76, { isSideFixedEdgeTab: true });
    const tab2 = makeAtom('snu-2', 1167, 146, 113, 76, { isSideFixedEdgeTab: true });
    // Negative guard: topbar flush search field (ts-tsconfig-ref pattern) MUST fire viewport-edge-flush!
    const flushSearch = makeAtom('ts-search', 0, 16, 220, 36, {
      subKind: 'field',
      tag: 'input',
    });

    const res = analyzeSpacingAndGeometry([sidebarItem, tab1, tab2, flushSearch], {
      width: 1280,
      height: 800,
    });
    const flush = res.findings.filter((f) => f.rule === 'viewport-edge-flush');
    expect(flush.map((f) => f.subject.id)).toEqual(['ts-search']);
  });

  it('W4-7: exempts flush tab groups, folder-tab seams, and bottom accent indicators while preserving real defects', () => {
    const tabA = makeAtom('tab-a', 40, 100, 120, 36, { isFlushTabSegment: true, borderRadiusPx: 0 });
    const tabB = makeAtom('tab-b', 160, 100, 120, 36, { isFlushTabSegment: true, borderRadiusPx: 0 });
    const panel = makeAtom('tab-panel', 40, 136, 480, 220, {
      kind: 'table',
      subKind: 'table',
      tag: 'table',
      hasDistinctSurface: true,
    });
    // Negative guard: two standalone solid buttons at 0px gap MUST still fire element-crowded
    const badBtn1 = makeAtom('bad-1', 40, 420, 90, 36, { hasDistinctSurface: true, borderRadiusPx: 6 });
    const badBtn2 = makeAtom('bad-2', 130, 420, 90, 36, { hasDistinctSurface: true, borderRadiusPx: 6 });

    const sp = analyzeSpacingAndGeometry([tabA, tabB, panel, badBtn1, badBtn2], {
      width: 1280,
      height: 800,
    });
    expect(sp.findings.filter((f) => f.rule === 'element-crowded').map((f) => f.subject.id)).toEqual([
      'bad-2',
    ]);
    expect(sp.findings.filter((f) => f.rule === 'block-gap-collapsed')).toHaveLength(0);

    // Optical bottom accent indicator compensation (36px tab with 4px red bottom indicator bar;
    // text centered in top 32px body -> top=10, height=12, bottom=22 -> topGap=10 vs effective bottomGap=10)
    const img = createPixelImage(240, 100, [255, 255, 255, 255]);
    fillPixelRect(img, 20, 20, 140, 36, [240, 240, 240, 255]);
    fillPixelRect(img, 20, 52, 140, 4, [220, 38, 38, 255]); // 4px bottom accent bar
    fillPixelRect(img, 45, 30, 90, 12, [20, 20, 20, 255]); // centered in 32px label area
    const tabWithBar = makeAtom('te-tab', 20, 20, 140, 36, {
      isPillCandidate: true,
      hasDistinctSurface: true,
      text: 'Single query',
      bottomIndicatorPx: 4,
    });
    const opt = analyzePillOpticalAlignment([tabWithBar], img, 1);
    expect(opt.findings.filter((f) => f.rule === 'pill-text-vertical-asymmetry')).toHaveLength(0);
  });

  it('W4-8: exempts uniform 2-line equal-height nav buttons from control-unexpected-wrap while keeping 3-line & single wraps', () => {
    const frNav1 = makeAtom('fr-1', 100, 120, 160, 80, {
      inNavContainer: true,
      text: 'Fiches pratiques',
      wrappedLineCount: 2,
    });
    const frNav2 = makeAtom('fr-2', 280, 120, 150, 80, {
      inNavContainer: true,
      text: 'Démarches et outils',
      wrappedLineCount: 2,
    });
    // Negative guard 1: Azure 3-line wrapped CTA MUST fire
    const azureCta = makeAtom('az-cta', 244, 657, 96, 72, {
      text: 'Go to product selector',
      wrappedLineCount: 3,
    });
    // Negative guard 2: lone 2-line wrapped nav button (no equal-height 2-line peer) MUST fire
    const loneWrap = makeAtom('lone-nav', 100, 240, 90, 64, {
      inNavContainer: true,
      text: 'Long label',
      wrappedLineCount: 2,
    });

    const res = analyzeDomLayoutRules([frNav1, frNav2, azureCta, loneWrap], {
      width: 1280,
      height: 800,
    });
    const wraps = res.findings.filter((f) => f.rule === 'control-unexpected-wrap');
    expect(wraps.map((f) => f.subject.id).sort()).toEqual(['az-cta', 'lone-nav']);
  });

  it('W4-9: exempts rating badges from 4.5:1 contrast & translucent-over-media wall clip while preserving low-contrast CTA TP', () => {
    const img = createPixelImage(360, 140, [255, 255, 255, 255]);
    // 1) Rating badge with yellow stars (~1.6:1 against white)
    fillPixelRect(img, 20, 20, 120, 28, [250, 250, 250, 255]);
    fillPixelRect(img, 28, 28, 72, 12, [245, 197, 24, 255]);
    const ratingAtom = makeAtom('rating-pill', 20, 20, 120, 28, {
      subKind: 'pill',
      isPillCandidate: true,
      hasDistinctSurface: true,
      text: '(164)',
      isRatingBadge: true,
    });

    // 2) Negative guard: Willhaben-style orange CTA with white text (~1.99:1) MUST fire!
    fillPixelRect(img, 180, 20, 140, 32, [245, 158, 11, 255]);
    fillPixelRect(img, 200, 30, 100, 12, [255, 255, 255, 255]);
    const badCta = makeAtom('bad-cta', 180, 20, 140, 32, {
      isPillCandidate: true,
      hasDistinctSurface: true,
      text: 'Neue Anzeige',
    });

    // 3) Semi-transparent pill over map canvas where dark map line touches top edge (topGap=0.5)
    fillPixelRect(img, 20, 80, 80, 30, [40, 48, 56, 255]);
    fillPixelRect(img, 26, 81, 68, 12, [235, 240, 245, 255]);
    const mapPill = makeAtom('map-pill', 20, 80, 80, 30, {
      subKind: 'pill',
      isPillCandidate: true,
      hasDistinctSurface: true,
      text: '현재날씨',
      isTranslucentOverMedia: true,
    });

    const opt = analyzePillOpticalAlignment([ratingAtom, badCta, mapPill], img, 1);
    expect(
      opt.findings.filter((f) => f.rule === 'low-contrast-text').map((f) => f.subject.id),
    ).toEqual(['bad-cta']);
    expect(
      opt.findings.filter(
        (f) => f.rule === 'content-clipped-or-overflow' && f.subject.id === 'map-pill',
      ),
    ).toHaveLength(0);
  });

  it('MF-2: isolates fixedOverlayGroupId across pill/icon/field optical groups and supports RTL + associatedControlId in form-label-control-misalign', () => {
    // 1) Optical group isolation: base-page button/field and fixedOverlayGroupId='fov-1' button/field
    // share the exact same regionId (`root`), row Y, and left X, yet have intentionally different inner text padding.
    const img = createPixelImage(460, 220, [255, 255, 255, 255]);
    // Base pill at (20, 20, 120, 32): text centered (topGap=10, bottomGap=10)
    fillPixelRect(img, 20, 20, 120, 32, [30, 41, 59, 255]);
    fillPixelRect(img, 42, 30, 76, 12, [255, 255, 255, 255]);
    // Overlay pill on same row at (160, 20, 120, 32): text shifted lower (topGap=13, bottomGap=7)
    fillPixelRect(img, 160, 20, 120, 32, [30, 41, 59, 255]);
    fillPixelRect(img, 182, 33, 76, 12, [255, 255, 255, 255]);

    // Base field at (20, 80, 200, 36): left text inset = 12
    fillPixelRect(img, 20, 80, 200, 36, [241, 245, 249, 255]);
    fillPixelRect(img, 32, 92, 80, 12, [15, 23, 42, 255]);
    // Overlay field aligned at left=20, top=130: left text inset = 22 (10px difference)
    fillPixelRect(img, 20, 130, 200, 36, [241, 245, 249, 255]);
    fillPixelRect(img, 42, 142, 80, 12, [15, 23, 42, 255]);

    const basePill = makeAtom('base-pill', 20, 20, 120, 32, {
      regionId: 'root',
      isPillCandidate: true,
      hasDistinctSurface: true,
      text: 'Learn More',
    });
    const overlayPill = makeAtom('ov-pill', 160, 20, 120, 32, {
      regionId: 'root',
      fixedOverlayGroupId: 'fov-1',
      isPillCandidate: true,
      hasDistinctSurface: true,
      text: 'Accept All',
    });
    const baseField = makeAtom('base-field', 20, 80, 200, 36, {
      regionId: 'root',
      subKind: 'field',
      controlTag: 'input',
      isPillCandidate: true,
      hasDistinctSurface: true,
      text: 'Email',
    });
    const overlayField = makeAtom('ov-field', 20, 130, 200, 36, {
      regionId: 'root',
      fixedOverlayGroupId: 'fov-1',
      subKind: 'field',
      controlTag: 'input',
      isPillCandidate: true,
      hasDistinctSurface: true,
      text: 'Promo code',
    });

    const opt = analyzePillOpticalAlignment(
      [basePill, overlayPill, baseField, overlayField],
      img,
      1,
    );
    expect(opt.findings.filter((f) => f.rule === 'pill-group-text-padding-drift')).toHaveLength(0);
    expect(opt.findings.filter((f) => f.rule === 'field-group-text-inset-drift')).toHaveLength(0);

    // 2) RTL 2-column horizontal form: [Field2][Label2]   [Field1][Label1] -> 0 false mispairings!
    const rtlTwoCol = [
      makeAtom('f2', 100, 40, 160, 36, { subKind: 'field', isRtl: true }),
      makeAtom('l2', 272, 48, 70, 20, { subKind: 'label', isRtl: true, associatedControlId: 'f2' }),
      makeAtom('f1', 390, 40, 160, 36, { subKind: 'field', isRtl: true }),
      makeAtom('l1', 562, 48, 70, 20, { subKind: 'label', isRtl: true, associatedControlId: 'f1' }),
    ];
    const rtlTwoColRes = analyzeSpacingAndGeometry(rtlTwoCol, { width: 1280, height: 800 });
    expect(
      rtlTwoColRes.findings.filter((f) => f.rule === 'form-label-control-misalign'),
    ).toHaveLength(0);

    // 3) RTL single-column form with vertical drift + horizontal gap drift -> catches both with valid highlightRect
    const rtlDrifted = [
      makeAtom('rf1', 200, 40, 180, 36, { subKind: 'field', isRtl: true }),
      makeAtom('rl1', 392, 48, 80, 20, { subKind: 'label', isRtl: true }), // gap=12, midY=58 vs 58
      makeAtom('rf2', 200, 96, 180, 36, { subKind: 'field', isRtl: true }),
      makeAtom('rl2', 392, 104, 80, 20, { subKind: 'label', isRtl: true }), // gap=12, midY=114 vs 114
      makeAtom('rf3', 200, 152, 180, 36, { subKind: 'field', isRtl: true }),
      makeAtom('rl3', 402, 165, 80, 20, { subKind: 'label', isRtl: true }), // gap=22 (+10), midY=175 vs 170 (+5)
      // Fixed overlay label right next to base field rf1 must NOT cross-pair!
      makeAtom('ov-lbl', 392, 54, 80, 20, {
        subKind: 'label',
        isRtl: true,
        fixedOverlayGroupId: 'fov-1',
      }),
    ];
    const rtlDriftRes = analyzeSpacingAndGeometry(rtlDrifted, { width: 1280, height: 800 });
    const formFindings = rtlDriftRes.findings.filter(
      (f) => f.rule === 'form-label-control-misalign',
    );
    expect(formFindings.some((f) => f.axis === 'y' && f.subject.id === 'rl3')).toBe(true);
    const gapFinding = formFindings.find((f) => f.axis === 'spacing' && f.subject.id === 'rf3');
    expect(gapFinding).toBeDefined();
    expect(gapFinding!.spacingMetrics?.highlightRect?.left).toBe(380);
    expect(gapFinding!.spacingMetrics?.highlightRect?.right).toBe(402);
    expect(formFindings.some((f) => f.subject.id === 'ov-lbl' || f.anchor.id === 'ov-lbl')).toBe(
      false,
    );
  });
});

describe('Wave 4 Chromium DOM & pixel regressions (W4-1..W4-9)', () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('W4-1 & W4-4: extracts RTL direction and filters uniform table padding / SVG sparklines while catching split-header drift', async () => {
    await page.setContent(`<!doctype html><style>
      * { box-sizing: border-box; margin: 0; font-family: Arial, sans-serif; }
      body { padding: 24px; }
      .rtl-col { direction: rtl; display: flex; flex-direction: column; align-items: flex-start; gap: 16px; width: 320px; }
      .tag { background: #1e3a8a; color: #fff; border-radius: 6px; padding: 4px 10px; font-size: 13px; display: inline-block; }
      table { border-collapse: collapse; margin-top: 24px; width: 600px; table-layout: fixed; }
      .uniform th { text-align: left; padding: 6px 4px; border: 1px solid #cbd5e1; width: 200px; }
      .uniform td { text-align: left; padding: 6px 12px; border: 1px solid #cbd5e1; width: 200px; }
      .split-h th:first-child { text-align: left; padding: 6px 8px; border: 1px solid #cbd5e1; width: 150px; }
      .split-h th:last-child { text-align: left; padding: 6px 8px; border: 1px solid #cbd5e1; width: 450px; }
      .split-b { margin-top: 0; }
      .split-b td:first-child { text-align: left; padding: 6px 8px; border: 1px solid #cbd5e1; width: 190px; }
      .split-b td:last-child { text-align: left; padding: 6px 8px; border: 1px solid #cbd5e1; width: 410px; }
    </style>
    <div class="rtl-col">
      <div class="tag" id="ar1">خاص</div>
      <div class="tag" id="ar2">عالم</div>
    </div>
    <table class="uniform" id="tbl-uniform">
      <thead><tr><th>Order</th><th>Customer</th><th>Trend</th></tr></thead>
      <tbody><tr><td>#101</td><td>Acme</td><td><svg width="80" height="20"><polyline points="0,15 40,5 80,10" fill="none" stroke="#16a34a"/></svg></td></tr></tbody>
    </table>
    <table class="split-h" id="tbl-split-h">
      <thead><tr><th>Col A</th><th>Col B</th></tr></thead>
    </table>
    <table class="split-b" id="tbl-split-b">
      <tbody><tr><td>Val A</td><td>Val B</td></tr></tbody>
    </table>`);

    const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
    const res = analyzeAtomsAndOptical({ ...extracted, checkPillOptical: false });
    expect(extracted.atoms.find((a) => a.selector === '#ar1')?.isRtl).toBe(true);
    expect(
      res.findings.filter(
        (f) => f.rule === 'x-rail-left-drift' && (f.subject.selector === '#ar1' || f.subject.selector === '#ar2'),
      ),
    ).toHaveLength(0);
    // Uniform table padding (+8px across cols) & SVG sparkline -> 0 table-header-cell-misalign
    expect(
      res.findings.filter(
        (f) => f.rule === 'table-header-cell-misalign' && f.subject.selector.includes('#tbl-uniform'),
      ),
    ).toHaveLength(0);
    // Split-header real border-box drift (150px vs 190px) -> MUST fire!
    expect(
      res.findings.some(
        (f) => f.rule === 'table-header-cell-misalign' && f.subject.selector.includes('#tbl-split-b'),
      ),
    ).toBe(true);
  });

  it('W4-2 & W4-5: isolates non-dialog fixed Cookie banner & prunes sr-only skip links / collapsed panels while keeping real clip & corner chat TP', async () => {
    await page.setContent(`<!doctype html><style>
      * { box-sizing: border-box; margin: 0; font-family: Arial, sans-serif; }
      body { padding: 24px; min-height: 1200px; }
      .sr-skip { position: absolute; left: 20px; top: 10px; width: 48px; height: 24px; overflow: hidden; clip: rect(1px, 1px, 1px, 1px); white-space: nowrap; }
      .collapsed-panel { max-height: 0; overflow: hidden; }
      .real-clip { width: 160px; height: 20px; line-height: 20px; overflow: hidden; font-size: 16px; margin-top: 12px; }
      .base-card { width: 760px; height: 320px; margin-top: 380px; border: 1px solid #cbd5e1; border-radius: 8px; padding: 20px; background: #fff; }
      .cookie-wrap { position: fixed; left: 0; right: 0; bottom: 0; z-index: 50; pointer-events: none; display: flex; justify-content: center; }
      .cookie-inner { pointer-events: auto; width: 1200px; padding: 18px 24px; background: #1e293b; color: #fff; display: flex; align-items: center; justify-content: space-between; }
      .chat-pill { position: fixed; left: 160px; top: 12px; width: 240px; height: 52px; background: #2563eb; color: #fff; z-index: 20; display: flex; align-items: center; justify-content: center; }
    </style>
    <a id="skip-link" class="sr-skip" href="#main">Skip to main content past the entire header</a>
    <h1 id="page-h1" style="margin-top: 4px; width: 380px; height: 42px;">Pricing calculator</h1>
    <div id="chat-launcher" role="button" class="chat-pill">Ask Microsoft</div>
    <div id="real-clip-box" class="real-clip">Line one visible<br/>Line two silently hard clipped</div>
    <div class="collapsed-panel" aria-hidden="true">
      <div id="hidden-item" style="height: 40px; overflow: hidden;">Hidden dropdown item text that is never visible when collapsed</div>
    </div>
    <div id="base-card" class="base-card">
      <p>Main calculator summary card content</p>
      <button id="base-action" style="margin-top: 220px; height: 36px; padding: 0 14px;">Download CSV</button>
    </div>
    <section id="cookie-sec" class="cookie-wrap">
      <div class="cookie-inner">
        <span>We use cookies to improve site performance and analytics across pages.</span>
        <div>
          <button id="cookie-accept" style="height: 36px; padding: 0 14px;">Accept</button>
          <button id="cookie-reject" style="height: 36px; padding: 0 14px;">Reject</button>
        </div>
      </div>
    </section>`);

    const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
    const res = analyzeAtomsAndOptical({ ...extracted, checkPillOptical: false });

    // W4-2: Cookie banner isolated -> zero overlap with base-card / base-action
    expect(
      res.findings.filter(
        (f) =>
          f.rule === 'element-overlap' &&
          (f.subject.selector === '#cookie-accept' ||
            f.anchor.selector === '#cookie-accept' ||
            f.subject.selector === '#cookie-sec' ||
            f.anchor.selector === '#cookie-sec'),
      ),
    ).toHaveLength(0);
    // W4-2 TP Guard: corner chat launcher covering H1 MUST fire element-overlap!
    expect(
      res.findings.some(
        (f) =>
          f.rule === 'element-overlap' &&
          ((f.subject.selector === '#chat-launcher' && f.anchor.selector === '#page-h1') ||
            (f.subject.selector === '#page-h1' && f.anchor.selector === '#chat-launcher')),
      ),
    ).toBe(true);

    // W4-5: sr-only skip link & collapsed panel item produce 0 content-clipped-or-overflow
    const clips = res.findings.filter((f) => f.rule === 'content-clipped-or-overflow');
    expect(clips.some((f) => f.subject.selector === '#skip-link')).toBe(false);
    expect(clips.some((f) => f.subject.selector === '#hidden-item')).toBe(false);
    // W4-5 TP Guard: visible hard-clipped headline MUST fire!
    expect(clips.some((f) => f.subject.selector === '#real-clip-box')).toBe(true);
  });

  it('W4-3, W4-6, W4-7, W4-8, W4-9: verifies compound form controls, docked workbench, tabs, VuePress anchor, SVG status strip, rating badge & canvas pill', async () => {
    await page.setContent(`<!doctype html><style>
      * { box-sizing: border-box; margin: 0; font-family: Arial, sans-serif; }
      body { padding-top: 64px; padding-left: 220px; }
      header.top { position: fixed; top: 0; left: 0; right: 0; height: 56px; background: #0f172a; color: #fff; z-index: 30; display: flex; align-items: center; padding: 0 24px; }
      .workbench-side { position: fixed; top: 56px; left: 0; width: 200px; height: 744px; background: #f8fafc; border-right: 1px solid #e2e8f0; overflow-y: auto; }
      .workbench-side button { display: block; width: 100%; height: 40px; padding-left: 14px; text-align: left; border: 0; border-bottom: 1px solid #e2e8f0; background: #fff; }
      .vuepress-h1 { padding-top: 72px; margin-top: -72px; font-size: 28px; line-height: 36px; }
      .tab-bar { display: flex; margin-top: 16px; }
      .tab-bar button { height: 36px; width: 130px; border: 1px solid #cbd5e1; border-radius: 0; border-bottom: 4px solid #16a34a; background: #f1f5f9; }
      .toggle-shell { display: inline-flex; border: 1px solid #cbd5e1; border-radius: 999px; padding: 3px; background: #f1f5f9; margin-top: 12px; }
      .toggle-shell a { padding: 4px 12px; text-decoration: none; font-size: 13px; border-radius: 999px; color: #111; }
      .toggle-shell a.active { background: #111; color: #fff; }
      .dropdown-trigger { display: flex; align-items: center; width: 180px; height: 36px; padding: 0 12px; border: 1px solid #cbd5e1; background: #fff; margin-top: 12px; }
      .rating-pill { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; border: 1px solid #e2e8f0; background: #fff; margin-top: 12px; font-size: 13px; }
      .map-wrap { position: relative; width: 280px; height: 140px; margin-top: 12px; }
      .map-pill { position: absolute; top: 16px; left: 16px; padding: 6px 12px; border-radius: 999px; background: rgba(15, 23, 42, 0.65); color: #fff; font-size: 13px; text-decoration: none; }
      .form-row { position: relative; display: flex; align-items: center; margin-top: 16px; width: 440px; }
      .form-row input { width: 210px; height: 40px; border: 1px solid #94a3b8; padding: 0 12px; }
      .swap-btn { position: absolute; left: 196px; top: 6px; width: 28px; height: 28px; border-radius: 999px; border: 1px solid #94a3b8; background: #fff; }
    </style>
    <header class="top"><span>Docs</span></header>
    <div class="workbench-side">
      <button id="wb-op-1">To Base64</button>
      <button id="wb-op-2">From Base64</button>
    </div>
    <main style="padding: 16px 24px;">
      <h1 id="vp-h1" class="vuepress-h1"># Chart.js Samples</h1>
      <div style="margin-top: 16px;">
        <h3 id="st-h3" style="font-size: 16px; line-height: 20px;">APIs</h3>
        <svg width="300" height="24" style="display:block; margin-top: 6px;"><rect x="0" y="0" width="300" height="24" fill="#22c55e"/></svg>
        <h3 id="st-h3-next" style="font-size: 16px; line-height: 20px; margin-top: 28px;">ChatGPT</h3>
      </div>
      <div class="tab-bar">
        <button id="t1">JSON</button><button id="t2">Single query</button><button id="t3">Fortunes</button>
      </div>
      <div id="seg-shell" class="toggle-shell"><a class="active" href="#m">MEN</a><a href="#w">WOMEN</a></div>
      <button id="dd-trig" class="dropdown-trigger" aria-haspopup="menu">Filtering by All</button>
      <span id="star-badge" class="rating-pill">
        <svg width="84" height="16" viewBox="0 0 292 55"><path fill="#facc15" d="m27 1 8 17m50 0 8 17m50 0 8 17m50 0 8 17m50 0 8 17"/></svg>
        (164)
      </span>
      <form class="form-row">
        <input id="orig" placeholder="From" />
        <button id="swap" class="swap-btn" type="button" aria-label="Swap">⇄</button>
        <input id="dest" placeholder="To" />
      </form>
      <div class="map-wrap">
        <canvas width="280" height="140" style="display:block; background:#cbd5e1;"></canvas>
        <a id="map-btn" class="map-pill" href="#map">현재날씨</a>
      </div>
    </main>`);

    const extracted = await page.evaluate(extractVisualAtomsInBrowser, {});
    const png = await page.screenshot({ type: 'png' });
    const res = analyzeAtomsAndOptical({
      ...extracted,
      decodedScreenshot: decodePng(png),
      scaleFactor: 2,
    });

    // W4-6: Docked workbench sidebar items exempt from viewport-edge-flush
    expect(
      res.findings.filter(
        (f) => f.rule === 'viewport-edge-flush' && (f.subject.selector === '#wb-op-1' || f.subject.selector === '#wb-op-2'),
      ),
    ).toHaveLength(0);
    // W4-8: VuePress anchor H1 with negative margin not occluded by fixed header
    expect(
      res.findings.filter((f) => f.rule === 'element-overlap' && f.subject.selector === '#vp-h1'),
    ).toHaveLength(0);
    // W4-8: SVG status strip recognized as visualBelowGapPx -> 0 heading-proximity-violation
    expect(
      res.findings.filter((f) => f.rule === 'heading-proximity-violation' && f.subject.selector === '#st-h3'),
    ).toHaveLength(0);
    // W4-7: 0px flush tab bar & 4px bottom indicator bar -> 0 element-crowded & 0 vertical asymmetry
    expect(
      res.findings.filter(
        (f) =>
          (f.rule === 'element-crowded' || f.rule === 'pill-text-vertical-asymmetry') &&
          ['#t1', '#t2', '#t3'].includes(f.subject.selector),
      ),
    ).toHaveLength(0);
    // W4-7: Segmented link toggle shell & left-aligned flex dropdown trigger -> 0 horizontal asymmetry
    expect(
      res.findings.filter(
        (f) =>
          f.rule === 'pill-text-horizontal-asymmetry' &&
          (f.subject.selector === '#seg-shell' || f.subject.selector === '#dd-trig'),
      ),
    ).toHaveLength(0);
    // W4-3: Swap button between From/To -> 0 element-overlap
    expect(
      res.findings.filter(
        (f) => f.rule === 'element-overlap' && (f.subject.selector === '#swap' || f.anchor.selector === '#swap'),
      ),
    ).toHaveLength(0);
    // W4-9: Multi-star SVG rating badge & translucent canvas overlay pill detected cleanly
    expect(extracted.atoms.find((a) => a.selector === '#star-badge')?.isRatingBadge).toBe(true);
    expect(extracted.atoms.find((a) => a.selector === '#map-btn')?.isTranslucentOverMedia).toBe(true);
    expect(
      res.findings.filter((f) => f.rule === 'low-contrast-text' && f.subject.selector === '#star-badge'),
    ).toHaveLength(0);
  });
});
