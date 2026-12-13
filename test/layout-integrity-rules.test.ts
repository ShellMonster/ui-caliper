import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  analyzeDomLayoutRules,
  analyzeLayerAnchorRules,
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
    ...overrides,
    id,
    kind: overrides.kind ?? 'control',
    subKind: overrides.subKind ?? 'button',
    tag: overrides.tag ?? 'button',
    label: overrides.label ?? `el "${id}"`,
    selector: overrides.selector ?? `#${id}`,
    regionId: overrides.regionId ?? 'reg-1',
    ancestorAtomIds: overrides.ancestorAtomIds ?? [],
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

describe('block spacing, vertical card padding, heading proximity, block overlap & viewport flush rules', () => {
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

describe('geometric & DOM layout integrity rules: grid width, centering, form label, wrap, overflow, table, image, focus-clip & stretch', () => {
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

describe('static focus ring clearance', () => {
  const viewport = { id: 'desktop', label: 'Desktop', width: 1440, height: 900 };

  it.each([
    ['left', 1, 253.95, 388, 85, makeAtom('main', 0, 56, 390, 3259.55).rect, 1, -2],
    ['top', 937.2, 6, 200, 36, makeAtom('search', 937.2, 6, 200, 36).rect, 0, -3],
    ['top', 21, 10.7, 92, 35, makeAtom('box', 20, 10.3, 100, 40).rect, 0.4, -2.6],
    ['right', 21, 12, 97.75, 35, makeAtom('box', 20, 10, 100, 40).rect, 1.25, -1.75],
    ['bottom', 21, 12, 92, 38.5, makeAtom('box', 20, 10, 100, 40).rect, -0.5, -3.5],
  ] as const)('measures signed %s clearance at (%s, %s)', (edge, x, y, w, h, container, measuredPx, deltaPx) => {
    const atom = makeAtom('item', x, y, w, h, {
      subKind: edge === 'top' ? 'field' : 'button',
      clippedFocusEdge: edge,
      clippedFocusContainerRect: container,
    });
    const [finding] = analyzeDomLayoutRules([atom], viewport, undefined, { lang: 'en' }).findings;
    expect(finding).toMatchObject({
      rule: 'focus-ring-clipped', severity: 'warn', deltaPx,
      anchor: { rect: container },
      spacingMetrics: {
        kind: 'focus-clip', direction: edge, measuredPx, expectedPx: 3,
        highlightRect: atom.rect, secondaryRect: container,
      },
    });
    expect(finding.message).toContain(`${edge} clearance to the clipping ancestor is ${measuredPx}px`);
    expect(finding.message).toContain('Clipping is unconfirmed');
  });

  it.each(['zh', 'en'] as const)('distinguishes missing evidence from zero clearance in %s reports', lang => {
    const flush = makeAtom('flush', 40, 40, 100, 36, { clippedFocusEdge: 'top' });
    const unknown = makeAtom('unknown', 40, 120, 100, 36, { clippedFocusEdge: 'left' });
    const analysis = analyzeAtomsAndOptical({
      atoms: [{ ...flush, clippedFocusContainerRect: flush.rect }, unknown], viewport, lang,
    });
    const finding = analysis.findings.find(f => f.subject.id === 'unknown' && f.rule === 'focus-ring-clipped');
    expect(finding).toMatchObject({ severity: 'warn', deltaPx: 0, spacingMetrics: { direction: 'left' } });
    expect(finding?.spacingMetrics?.measuredPx).toBeUndefined();
    expect(finding?.spacingMetrics?.expectedPx).toBeUndefined();
    const html = buildHtmlReport([{
      url: 'about:blank', title: 'Focus', viewport, analysis, scannedAt: new Date().toISOString(),
    }], { lang });
    expect(html).toContain('<td class="mono">—</td>');
    expect(html).toContain('<td class="mono">-3px</td>');
    expect(html).toContain(lang === 'zh' ? '净距未知' : 'clearance unknown');
    expect(html).toContain(lang === 'zh' ? '净距为 0px' : 'clearance to the clipping ancestor is 0px');
    expect(html).toContain(lang === 'zh' ? '键盘聚焦' : 'keyboard');
    expect(html).toContain(lang === 'zh' ? '内描边或由外壳代绘' : 'inset or wrapper-drawn');
    expect(html).not.toMatch(/会被切掉|likely clipped|focus-clip\(top\) measured/);
  });
});

describe('optical contrast, surface boundary & bilingual en/zh reporting rules', () => {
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

  it('exempts equal-height stretched grid cards, left-aligned variable-width pills, and catches wide flush cards', () => {
    // Two equal-height side-by-side grid cards: card-b has fewer rows so extra bottom space is normal CSS Grid stretch
    const gridAtoms: VisualAtom[] = [
      makeAtom('card-a', 40, 80, 420, 260, {
        kind: 'card',
        subKind: 'card',
        contentBounds: { left: 60, top: 100, right: 440, bottom: 320 },
      }),
      makeAtom('card-b', 480, 80, 420, 260, {
        kind: 'card',
        subKind: 'card',
        contentBounds: { left: 500, top: 100, right: 880, bottom: 290 },
      }),
    ];
    const gridRes = analyzeSpacingAndGeometry(gridAtoms, { width: 1280, height: 800 });
    expect(gridRes.findings.some((f) => f.rule === 'card-padding-vertical-asymmetry')).toBe(false);
    expect(gridRes.findings.some((f) => f.rule === 'card-padding-inconsistent')).toBe(false);

    // Wide tall card flush at x=0 (not a narrow sidebar) MUST trigger viewport-edge-flush
    const flushWideRes = analyzeSpacingAndGeometry(
      [makeAtom('wide-card', 0, 40, 900, 620, { kind: 'card', subKind: 'card' })],
      { width: 1280, height: 800 },
    );
    expect(flushWideRes.findings.some((f) => f.rule === 'viewport-edge-flush' && f.subject.id === 'wide-card')).toBe(true);

    // Left-aligned variable-width status pills in table rows MUST NOT trigger x-rail-right-drift
    const pillsRes = analyzeAtomsAndOptical({
      atoms: [
        makeAtom('p1', 500, 100, 60, 24, { subKind: 'pill', regionId: 'r1' }),
        makeAtom('p2', 500, 144, 60, 24, { subKind: 'pill', regionId: 'r2' }),
        makeAtom('p3', 500, 188, 64, 24, { subKind: 'pill', regionId: 'r3' }),
      ],
      viewport: { width: 1280, height: 800 },
    });
    expect(pillsRes.findings.some((f) => f.rule === 'x-rail-right-drift')).toBe(false);
  });

  it('handles drawer edge-docking, tab-panel vertical flow, table-cell centering exemption, flex-stretched cards, and dark bordered surfaces cleanly', () => {
    // 1. Tab panel extending below fold is normal vertical scroll (no bottom overflow), while right overflow still triggers
    const tabScrollRes = analyzeLayerAnchorRules(
      {
        id: 'layer-1',
        kind: 'tab-panel',
        label: 'Settings',
        index: 1,
        anchor: {
          surfaceRect: { left: 40, top: 120, right: 1240, bottom: 1180, width: 1200, height: 1060, midX: 640, midY: 650 },
        },
      },
      { width: 1280, height: 800 },
    );
    expect(tabScrollRes.findings).toHaveLength(0);

    // 2. Drawer layer docked flush to right edge is intentional (exempt from viewport-edge-flush)
    const drawerRes = analyzeSpacingAndGeometry(
      [makeAtom('drawer-root', 900, 0, 380, 800, { kind: 'card', subKind: 'card' })],
      { width: 1280, height: 800 },
      { layerKind: 'drawer' },
    );
    expect(drawerRes.findings.some((f) => f.rule === 'viewport-edge-flush')).toBe(false);

    // 3. Table cell pill & flex-stretched card bottom slack should NOT false-fire
    const tableAndFlexAtoms: VisualAtom[] = [
      makeAtom('tbl-card', 40, 40, 1000, 300, {
        kind: 'card',
        subKind: 'card',
        isFlexStretched: true,
        contentBounds: { left: 64, top: 64, right: 1016, bottom: 300 },
      }),
      makeAtom('cell-pill', 475, 140, 90, 26, {
        subKind: 'pill',
        inTableCell: true,
        ancestorAtomIds: ['tbl-card'],
      }),
    ];
    const tfRes = analyzeSpacingAndGeometry(tableAndFlexAtoms, { width: 1280, height: 800 });
    expect(tfRes.findings.some((f) => f.rule === 'container-center-drift')).toBe(false);
    expect(tfRes.findings.some((f) => f.rule === 'card-padding-vertical-asymmetry')).toBe(false);

    // 4. Dark-mode bordered card (#1e293b fill + #334155 border on #0f172a bg) is visually distinct,
    // while borderless dark card (#0e1526 on #0b1120) is caught as surface-boundary-invisible
    const darkImg = createPixelImage(460, 260, [15, 23, 42, 255]); // #0f172a
    // Draw visible bordered dark card at (20, 20, 180, 100)
    fillRect(darkImg, 20, 20, 180, 100, [51, 65, 85]); // #334155 border
    fillRect(darkImg, 22, 22, 176, 96, [30, 41, 59]);  // #1e293b fill
    // Draw invisible borderless dark card at (240, 20, 180, 100)
    fillRect(darkImg, 240, 20, 180, 100, [18, 26, 46]); // almost identical to #0f172a
    // Draw left-aligned sidebar button & switch control (should skip horizontal pill asymmetry)
    fillRect(darkImg, 20, 150, 140, 36, [30, 41, 59]);
    fillRect(darkImg, 32, 162, 40, 12, [248, 250, 252]);
    fillRect(darkImg, 200, 156, 44, 24, [37, 99, 235]);
    fillRect(darkImg, 224, 160, 16, 16, [255, 255, 255]);

    const darkRes = analyzePillOpticalAlignment(
      [
        makeAtom('dark-bordered', 20, 20, 180, 100, { kind: 'card', subKind: 'card', hasDistinctSurface: true }),
        makeAtom('dark-ghost', 240, 20, 180, 100, { kind: 'card', subKind: 'card', hasDistinctSurface: true }),
        makeAtom('nav-btn', 20, 150, 140, 36, { subKind: 'button', text: 'Overview', isPillCandidate: true, isLeftAlignedContent: true }),
        makeAtom('toggle-sw', 200, 156, 44, 24, { subKind: 'button', controlTag: 'switch' }),
      ],
      darkImg,
      1,
    );
    expect(darkRes.findings.some((f) => f.rule === 'surface-boundary-invisible' && f.subject.id === 'dark-bordered')).toBe(false);
    expect(darkRes.findings.some((f) => f.rule === 'surface-boundary-invisible' && f.subject.id === 'dark-ghost')).toBe(true);
    expect(darkRes.findings.some((f) => f.rule === 'pill-text-horizontal-asymmetry' && f.subject.id === 'nav-btn')).toBe(false);
    expect(darkRes.findings.some((f) => f.subject.id === 'toggle-sw')).toBe(false);
  });
});
