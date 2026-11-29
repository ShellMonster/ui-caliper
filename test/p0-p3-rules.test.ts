import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  analyzeDomLayoutRules,
  analyzePillOpticalAlignment,
  analyzeSpacingAndGeometry,
  buildHtmlReport,
  createPixelImage,
  type PageScanResult,
  type VisualAtom,
} from '../src/index.js';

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
    kind: overrides.kind ?? 'control',
    subKind: overrides.subKind ?? 'button',
    tag: overrides.tag ?? 'button',
    label: overrides.label ?? `el "${id}"`,
    text: overrides.text,
    selector: overrides.selector ?? `#${id}`,
    regionId: overrides.regionId ?? 'reg-1',
    ancestorAtomIds: overrides.ancestorAtomIds ?? [],
    inCardHeader: overrides.inCardHeader,
    inNavContainer: overrides.inNavContainer,
    isPillCandidate: overrides.isPillCandidate,
    hasDistinctSurface: overrides.hasDistinctSurface,
    borderRadiusPx: overrides.borderRadiusPx,
    isFlushJoined: overrides.isFlushJoined,
    wrappedLineCount: overrides.wrappedLineCount,
    fontSizePx: overrides.fontSizePx,
    fontWeight: overrides.fontWeight,
    clippedFocusEdge: overrides.clippedFocusEdge,
    clippedFocusContainerRect: overrides.clippedFocusContainerRect,
    rect: {
      left,
      top,
      right: left + width,
      bottom: top + height,
      width,
      height,
      midX: left + width / 2,
      midY: top + height / 2,
    },
  };
}

function fillRect(
  img: ReturnType<typeof createPixelImage>,
  x: number,
  y: number,
  w: number,
  h: number,
  rgb: [number, number, number],
): void {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(img.width, Math.round(x + w));
  const y1 = Math.min(img.height, Math.round(y + h));
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      const idx = (py * img.width + px) * 4;
      img.data[idx] = rgb[0];
      img.data[idx + 1] = rgb[1];
      img.data[idx + 2] = rgb[2];
      img.data[idx + 3] = 255;
    }
  }
}

describe('P0 rules: block-gap-collapsed, card vertical padding, heading proximity, block overlap, viewport-edge-flush', () => {
  it('catches top header/card stuck 0px onto card below and side-by-side cards with 0px gap, while exempting flush-joined & full-bleed squared bars', () => {
    const atoms: VisualAtom[] = [
      // Top toolbar card stuck 0px directly onto content card below (user's exact scenario!)
      makeAtom('top-bar', 40, 24, 900, 56, { kind: 'card', subKind: 'card', borderRadiusPx: 10, hasDistinctSurface: true }),
      makeAtom('main-card', 40, 80, 900, 180, { kind: 'card', subKind: 'card', borderRadiusPx: 10, hasDistinctSurface: true }),
      // Side-by-side cards stuck 0px horizontally
      makeAtom('left-card', 40, 290, 440, 120, { kind: 'card', subKind: 'card', borderRadiusPx: 8, hasDistinctSurface: true }),
      makeAtom('right-card', 480, 290, 440, 120, { kind: 'card', subKind: 'card', borderRadiusPx: 8, hasDistinctSurface: true }),
      // Intentionally flush-joined accordion cards: MUST NOT be flagged
      makeAtom('acc-1', 40, 450, 400, 60, { kind: 'card', subKind: 'card', isFlushJoined: true }),
      makeAtom('acc-2', 40, 510, 400, 60, { kind: 'card', subKind: 'card', isFlushJoined: true }),
    ];

    const res = analyzeSpacingAndGeometry(atoms, { width: 1280, height: 800 });
    const collapsed = res.findings.filter((f) => f.rule === 'block-gap-collapsed');
    expect(collapsed.some((f) => f.anchor.id === 'top-bar' && f.subject.id === 'main-card' && f.deltaPx === 0)).toBe(true);
    expect(collapsed.some((f) => f.anchor.id === 'left-card' && f.subject.id === 'right-card' && f.deltaPx === 0)).toBe(true);
    expect(collapsed.some((f) => f.subject.id === 'acc-2' || f.anchor.id === 'acc-1')).toBe(false);
  });

  it('catches card-padding-vertical-asymmetry, cramped bottom edge, and cross-card right/bottom padding drift', () => {
    const atoms: VisualAtom[] = [
      // Card 1: symmetric 16px all around
      makeAtom('c1', 40, 40, 300, 120, { kind: 'card', subKind: 'card', regionId: 'r1' }),
      makeAtom('c1-child', 56, 56, 268, 88, { regionId: 'r1', ancestorAtomIds: ['c1'] }),
      // Card 2: cramped bottom (top 20px, bottom 2px) and right padding 24px vs 16px
      makeAtom('c2', 380, 40, 300, 120, { kind: 'card', subKind: 'card', regionId: 'r2' }),
      makeAtom('c2-child', 396, 60, 260, 98, { regionId: 'r2', ancestorAtomIds: ['c2'] }),
    ];

    const res = analyzeSpacingAndGeometry(atoms, { width: 1280, height: 800 });
    expect(res.findings.some((f) => f.rule === 'card-padding-vertical-asymmetry' && f.subject.id === 'c2')).toBe(true);
    expect(
      res.findings.some(
        (f) => f.rule === 'card-padding-inconsistent' && f.spacingMetrics?.direction === 'right',
      ),
    ).toBe(true);
  });

  it('catches heading-proximity-violation (Gestalt inversion AND cramped heading above card)', () => {
    const atoms: VisualAtom[] = [
      makeAtom('upper-card', 40, 40, 600, 100, { kind: 'card', subKind: 'card' }),
      // Heading is 4px below upper-card, but 22px above its own lower-card -> proximity inversion!
      makeAtom('sec-heading', 40, 144, 240, 24, { kind: 'heading', subKind: 'heading', tag: 'h2' }),
      makeAtom('lower-card', 40, 190, 600, 100, { kind: 'card', subKind: 'card' }),
      // Second heading sits 0px flush directly on top of a card
      makeAtom('cramped-heading', 40, 340, 240, 24, { kind: 'heading', subKind: 'heading', tag: 'h2' }),
      makeAtom('cramped-card', 40, 364, 600, 100, { kind: 'card', subKind: 'card' }),
    ];

    const res = analyzeSpacingAndGeometry(atoms, { width: 1280, height: 800 });
    const prox = res.findings.filter((f) => f.rule === 'heading-proximity-violation');
    expect(prox.some((f) => f.subject.id === 'sec-heading')).toBe(true);
    expect(prox.some((f) => f.subject.id === 'cramped-heading')).toBe(true);
  });

  it('catches block-level element-overlap and viewport-edge-flush while skipping full-bleed banners', () => {
    const atoms: VisualAtom[] = [
      // Full-bleed banner at x=0 (width=1280) -> MUST NOT trigger viewport-edge-flush
      makeAtom('full-banner', 0, 0, 1280, 56, { kind: 'card', subKind: 'card', borderRadiusPx: 0 }),
      // Standalone card stuck flush at x=0 -> MUST trigger viewport-edge-flush
      makeAtom('flush-card', 0, 80, 480, 120, { kind: 'card', subKind: 'card', borderRadiusPx: 10 }),
      // Overlapping non-ancestor card -> MUST trigger element-overlap
      makeAtom('overlap-card', 420, 160, 480, 120, { kind: 'card', subKind: 'card', borderRadiusPx: 10 }),
    ];

    const res = analyzeSpacingAndGeometry(atoms, { width: 1280, height: 800 });
    expect(res.findings.some((f) => f.rule === 'viewport-edge-flush' && f.subject.id === 'flush-card')).toBe(true);
    expect(res.findings.some((f) => f.rule === 'viewport-edge-flush' && f.subject.id === 'full-banner')).toBe(false);
    expect(res.findings.some((f) => f.rule === 'element-overlap' && f.subject.id === 'overlap-card')).toBe(true);
  });
});

describe('P1 & P3 geometric + DOM rules: grid width, centering, form label, wrap, overflow, table, image, focus-clip, stretch', () => {
  it('catches grid-column-width-drift, container-center-drift, form-label-control-misalign, and responsive-stretch-overflow', () => {
    const atoms: VisualAtom[] = [
      // 3-column card row with col-3 drifted +10px wider
      makeAtom('col1', 40, 40, 300, 120, { kind: 'card', subKind: 'card', regionId: 'grid' }),
      makeAtom('col2', 360, 40, 300, 120, { kind: 'card', subKind: 'card', regionId: 'grid' }),
      makeAtom('col3', 680, 40, 310, 120, { kind: 'card', subKind: 'card', regionId: 'grid' }),
      // Centered heading inside col1 shifted +8px right of col1 midX (190 -> 198)
      makeAtom('centered-title', 138, 80, 120, 24, {
        kind: 'heading',
        subKind: 'heading',
        regionId: 'grid',
        ancestorAtomIds: ['col1'],
      }),
      // Form labels + inputs (row 1 vertically misaligned by +5px, row 3 gap drifted +8px)
      makeAtom('lbl1', 40, 225, 80, 20, { subKind: 'label', tag: 'label', regionId: 'form' }),
      makeAtom('fld1', 132, 213, 240, 34, { subKind: 'field', tag: 'input', regionId: 'form' }),
      makeAtom('lbl2', 40, 267, 80, 20, { subKind: 'label', tag: 'label', regionId: 'form' }),
      makeAtom('fld2', 132, 260, 240, 34, { subKind: 'field', tag: 'input', regionId: 'form' }),
      makeAtom('lbl3', 40, 315, 80, 20, { subKind: 'label', tag: 'label', regionId: 'form' }),
      makeAtom('fld3', 142, 308, 240, 34, { subKind: 'field', tag: 'input', regionId: 'form' }),
      // Ultra-wide stretched input on 1920px viewport
      makeAtom('wide-field', 40, 400, 1460, 38, { subKind: 'field', tag: 'input', regionId: 'wide' }),
    ];

    const res = analyzeSpacingAndGeometry(atoms, { width: 1920, height: 1080 });
    expect(res.findings.some((f) => f.rule === 'grid-column-width-drift' && f.subject.id === 'col3')).toBe(true);
    expect(res.findings.some((f) => f.rule === 'container-center-drift' && f.subject.id === 'centered-title')).toBe(true);
    expect(res.findings.some((f) => f.rule === 'form-label-control-misalign' && f.subject.id === 'lbl1')).toBe(true);
    expect(res.findings.some((f) => f.rule === 'form-label-control-misalign' && f.subject.id === 'fld3')).toBe(true);
    expect(res.findings.some((f) => f.rule === 'responsive-stretch-overflow' && f.subject.id === 'wide-field')).toBe(true);
  });

  it('catches control-unexpected-wrap, horizontal-page-overflow, table-header-cell-misalign, image-aspect-distortion, and focus-ring-clipped', () => {
    const atoms: VisualAtom[] = [
      makeAtom('wrap-btn', 40, 40, 70, 44, {
        text: 'Save Profile',
        wrappedLineCount: 2,
      }),
      makeAtom('clip-btn', 160, 40, 100, 34, {
        clippedFocusEdge: 'right',
        clippedFocusContainerRect: {
          left: 150, top: 36, right: 260, bottom: 78, width: 110, height: 42, midX: 205, midY: 57,
        },
      }),
    ];

    const domRes = analyzeDomLayoutRules(
      atoms,
      { width: 1280, height: 800 },
      {
        horizontalOverflowPx: 64,
        horizontalOverflowSelector: '.wide-banner',
        horizontalOverflowLabel: 'div "Wide Banner"',
        tableColumnDrifts: [
          {
            tableSelector: '#orders-table',
            tableLabel: 'table "Orders"',
            columnIndex: 1,
            headerLabel: 'Amount',
            headerRect: { left: 200, top: 200, right: 320, bottom: 236, width: 120, height: 36, midX: 260, midY: 218 },
            cellRect: { left: 208, top: 236, right: 328, bottom: 272, width: 120, height: 36, midX: 268, midY: 254 },
            leftDeltaPx: 8,
            rightDeltaPx: 8,
          },
        ],
        distortedImages: [
          {
            selector: 'img.avatar',
            label: 'img "Avatar"',
            rect: { left: 40, top: 300, right: 160, bottom: 360, width: 120, height: 60, midX: 100, midY: 330 },
            naturalWidth: 200,
            naturalHeight: 200,
            renderedWidth: 120,
            renderedHeight: 60,
            broken: false,
            aspectRatioFactor: 2.0,
          },
          {
            selector: 'img.broken',
            label: 'img "Missing"',
            rect: { left: 200, top: 300, right: 260, bottom: 360, width: 60, height: 60, midX: 230, midY: 330 },
            naturalWidth: 0,
            naturalHeight: 0,
            renderedWidth: 60,
            renderedHeight: 60,
            broken: true,
            aspectRatioFactor: 0,
          },
        ],
      },
      { unit: 'px', lang: 'en' },
    );

    const rules = new Set(domRes.findings.map((f) => f.rule));
    expect(rules.has('control-unexpected-wrap')).toBe(true);
    expect(rules.has('focus-ring-clipped')).toBe(true);
    expect(rules.has('horizontal-page-overflow')).toBe(true);
    expect(rules.has('table-header-cell-misalign')).toBe(true);
    expect(rules.has('image-aspect-distortion')).toBe(true);
    expect(domRes.findings.filter((f) => f.rule === 'image-aspect-distortion')).toHaveLength(2);
    // Verify English output has zero CJK characters
    for (const f of domRes.findings) {
      expect(/[\u4e00-\u9fff]/.test(f.message)).toBe(false);
    }
  });
});

describe('P2 optical rules & bilingual en/zh reporting: low-contrast-text, surface-boundary-invisible, --lang en', () => {
  it('catches low-contrast-text (WCAG AA) and surface-boundary-invisible on real pixel images', () => {
    const img = createPixelImage(400, 260, [255, 255, 255, 255]);
    // Put a dark header strip at top so screenshot has rendered variance (not a blank mock)
    fillRect(img, 0, 0, 400, 16, [15, 23, 42]);

    // Low-contrast pill: light gray fill #f1f5f9 with very faint gray text #cbd5e1 (contrast ~1.35:1)
    fillRect(img, 30, 40, 120, 32, [241, 245, 249]);
    fillRect(img, 54, 51, 72, 10, [190, 198, 208]); // rgbDist from #f1f5f9 is ~75 (> 28 ink threshold), contrast ~1.65:1

    // High-contrast pill: dark blue fill #1d4ed8 with white text #ffffff (contrast ~6.7:1)
    fillRect(img, 180, 40, 120, 32, [29, 78, 216]);
    fillRect(img, 204, 51, 72, 10, [255, 255, 255]);

    // Invisible card surface: #fdfdfe on #ffffff with NO border (luminance delta < 0.01)
    fillRect(img, 30, 100, 150, 90, [253, 253, 254]);

    // Visible bordered card: #ffffff with #94a3b8 border
    fillRect(img, 210, 100, 150, 90, [148, 163, 184]);
    fillRect(img, 212, 102, 146, 86, [255, 255, 255]);

    const atoms: VisualAtom[] = [
      makeAtom('low-c-pill', 30, 40, 120, 32, { subKind: 'pill', isPillCandidate: true, text: 'Draft' }),
      makeAtom('high-c-pill', 180, 40, 120, 32, { subKind: 'pill', isPillCandidate: true, text: 'Active' }),
      makeAtom('ghost-card', 30, 100, 150, 90, { kind: 'card', subKind: 'card', hasDistinctSurface: true }),
      makeAtom('clear-card', 210, 100, 150, 90, { kind: 'card', subKind: 'card', hasDistinctSurface: true }),
    ];

    const res = analyzePillOpticalAlignment(atoms, img, 1, 'px', { lang: 'en' });
    expect(res.findings.some((f) => f.rule === 'low-contrast-text' && f.subject.id === 'low-c-pill')).toBe(true);
    expect(res.findings.some((f) => f.rule === 'low-contrast-text' && f.subject.id === 'high-c-pill')).toBe(false);
    expect(res.findings.some((f) => f.rule === 'surface-boundary-invisible' && f.subject.id === 'ghost-card')).toBe(true);
    expect(res.findings.some((f) => f.rule === 'surface-boundary-invisible' && f.subject.id === 'clear-card')).toBe(false);
  });

  it('produces 100% English diagnostics and HTML report when lang="en"', () => {
    const atoms: VisualAtom[] = [
      makeAtom('top-bar', 40, 24, 900, 56, { kind: 'card', subKind: 'card', borderRadiusPx: 10, hasDistinctSurface: true }),
      makeAtom('main-card', 40, 80, 900, 180, { kind: 'card', subKind: 'card', borderRadiusPx: 10, hasDistinctSurface: true }),
    ];
    const analysis = analyzeAtomsAndOptical({
      atoms,
      viewport: { width: 1280, height: 800 },
      lang: 'en',
    });
    expect(analysis.findings.length).toBeGreaterThan(0);
    for (const f of analysis.findings) {
      expect(/[\u4e00-\u9fff]/.test(f.message)).toBe(false);
    }

    const pageResult: PageScanResult = {
      url: 'http://127.0.0.1:4173/',
      title: 'English Demo',
      platform: 'web',
      unit: 'px',
      viewport: { id: '13inch', label: '13-inch Laptop', width: 1280, height: 800 },
      layer: { id: 'base', kind: 'base', label: '主页面', index: 0 },
      analysis,
      scannedAt: new Date().toISOString(),
    };
    const html = buildHtmlReport([pageResult], { lang: 'en' });
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('Cross-Platform Pixel-Rail');
    expect(html).toContain('Base Page');
    expect(html).not.toContain('扫描视图数');
    expect(html).not.toContain('元素与诊断说明');
  });

  it('evaluates containerOverflows (text-protrusion, row-protrusion, silent-clip) cleanly in both zh and en', () => {
    const signals = [
      {
        kind: 'text-protrusion' as const,
        containerSelector: '#info-card',
        containerLabel: 'div "Info Card"',
        containerRect: { left: 40, top: 40, right: 340, bottom: 160, width: 300, height: 120, midX: 190, midY: 100 },
        offenderSelector: '#long-url',
        offenderLabel: 'p "https://very-long-url..."',
        offenderRect: { left: 56, top: 70, right: 420, bottom: 90, width: 364, height: 20, midX: 238, midY: 80 },
        direction: 'right' as const,
        overflowPx: 80,
      },
      {
        kind: 'row-protrusion' as const,
        containerSelector: '#table-card',
        containerLabel: 'section "Orders Card"',
        containerRect: { left: 40, top: 200, right: 440, bottom: 380, width: 400, height: 180, midX: 240, midY: 290 },
        offenderSelector: 'table#orders',
        offenderLabel: 'table "Orders"',
        offenderRect: { left: 56, top: 220, right: 520, bottom: 350, width: 464, height: 130, midX: 288, midY: 285 },
        direction: 'right' as const,
        overflowPx: 80,
      },
      {
        kind: 'silent-clip' as const,
        containerSelector: '#clip-cell',
        containerLabel: 'td "TruncatedWithoutEllipsis"',
        containerRect: { left: 40, top: 400, right: 160, bottom: 432, width: 120, height: 32, midX: 100, midY: 416 },
        offenderSelector: '#clip-cell',
        offenderLabel: 'td "TruncatedWithoutEllipsis"',
        offenderRect: { left: 40, top: 400, right: 160, bottom: 432, width: 120, height: 32, midX: 100, midY: 416 },
        direction: 'right' as const,
        overflowPx: 48,
      },
    ];

    const zhRes = analyzeDomLayoutRules([], { width: 1280, height: 800 }, { containerOverflows: signals }, { lang: 'zh' });
    expect(zhRes.findings).toHaveLength(3);
    expect(zhRes.findings.every((f) => f.rule === 'content-clipped-or-overflow')).toBe(true);
    expect(zhRes.findings[0].message).toContain('文字伸出容器外');
    expect(zhRes.findings[1].message).toContain('表格/列表行伸出容器外');
    expect(zhRes.findings[2].message).toContain('静默硬裁切');

    const enRes = analyzeDomLayoutRules([], { width: 1280, height: 800 }, { containerOverflows: signals }, { lang: 'en' });
    expect(enRes.findings).toHaveLength(3);
    for (const f of enRes.findings) {
      expect(/[\u4e00-\u9fff]/.test(f.message)).toBe(false);
    }
  });
});
