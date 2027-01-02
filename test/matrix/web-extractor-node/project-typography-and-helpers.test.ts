import { describe, expect, it } from 'vitest';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { TypographySample } from '../../../src/core/types/typography.js';
import { createExtractorContext } from '../../../src/adapters/web/extractor/page/context.js';
import { collectTypographySamples } from '../../../src/adapters/web/extractor/page/project/typography.js';
import {
  checkMixedFontSizes,
  classifyElementRole,
  classifyScript,
  collectDirectTextNodes,
  hasOnlyVisuallyHiddenText,
  isFootnoteElement,
  isIrrecoverablyHiddenBox,
  isPunctOnly,
  isSecondaryTableCellStackSample,
  isSelectedElement,
  isTextFullyTransparent,
  isUpperAscii,
  isVisuallyHiddenStyle,
  measureTextLineBoxes,
  parseLineHeightPx,
  parseRgb,
  promoteSoleMainH2PageTitleSamples,
  resolveRegion,
  scanDirectTextStatus,
} from '../../../src/adapters/web/extractor/page/project/typography-helpers.js';
import type { SampleResult } from '../../../src/adapters/web/extractor/page/sample.js';
import type { VisibilityResult } from '../../../src/adapters/web/extractor/page/visibility/cull.js';
import { MAX_TYPOGRAPHY_LABEL_LEN, MAX_TYPOGRAPHY_SAMPLES } from '../../../src/adapters/web/extractor/wire/limits.js';
import { makeRect, makeStyle, MockDocument, MockText, withMockDom } from './_helpers.js';

function makeMinimalSampleAndVis(
  signalNodes: HTMLElement[],
  candidateElements: VisibilityResult['candidateElements'] = [],
): { sample: SampleResult; visibility: VisibilityResult } {
  const sample = { signalNodes } as unknown as SampleResult;
  const visibility = {
    candidateElements,
    getFixedOverlayGroupId: () => 'OV-1',
  } as unknown as VisibilityResult;
  return { sample, visibility };
}

describe('project/typography-helpers: script, hiding, mixed font sizes, line boxes, and roles', () => {
  it('classifies script kinds, uppercase ASCII, punctuation, lineHeight, and opaque RGB', () => {
    expect(classifyScript('Hello World')).toBe('latin');
    expect(classifyScript('中文界面标题')).toBe('cjk');
    expect(classifyScript('订单 ID 2026')).toBe('mixed');
    expect(classifyScript('12345')).toBe('other');
    expect(classifyScript('   ')).toBe('other');

    expect(isUpperAscii('STEP 01 / OVERVIEW')).toBe(true);
    expect(isUpperAscii('Overview')).toBe(false);
    expect(isUpperAscii('1234')).toBe(false);
    expect(isPunctOnly('---')).toBe(true);
    expect(isPunctOnly('  ')).toBe(true);
    expect(isPunctOnly('A!')).toBe(false);

    expect(parseLineHeightPx(makeStyle({ lineHeight: 'normal' }))).toBeUndefined();
    expect(parseLineHeightPx(makeStyle({ lineHeight: '22.456px' }))).toBe(22.46);
    expect(parseLineHeightPx(makeStyle({ lineHeight: '9999px' }))).toBeUndefined();

    expect(parseRgb(makeStyle({ color: 'rgb(15, 23, 42)' }))).toEqual([15, 23, 42]);
    expect(parseRgb(makeStyle({ color: 'rgba(15, 23, 42, 0.98)' }))).toBeUndefined();
    expect(parseRgb(makeStyle({ color: 'rgb(0, 0, 0)', webkitTextFillColor: 'rgb(37, 99, 235)' }))).toEqual([37, 99, 235]);
    expect(isTextFullyTransparent(makeStyle({ color: 'rgba(0, 0, 0, 0.01)' }))).toBe(true);
    expect(isTextFullyTransparent(makeStyle({ color: 'rgba(0, 0, 0, 0.02)' }))).toBe(false);
  });

  it('distinguishes irrecoverably hidden sr-only boxes from visibility:hidden / text-indent recoverable children', () => {
    expect(isIrrecoverablyHiddenBox(makeStyle({ display: 'none' }), { width: 100, height: 20 })).toBe(true);
    expect(isIrrecoverablyHiddenBox(makeStyle({ opacity: '0.04' }), { width: 100, height: 20 })).toBe(true);
    expect(isIrrecoverablyHiddenBox(makeStyle({ clipPath: 'inset(50%)' }), { width: 100, height: 20 })).toBe(true);
    expect(isIrrecoverablyHiddenBox(makeStyle({ overflow: 'hidden' }), { width: 1.5, height: 20 })).toBe(true);
    expect(isIrrecoverablyHiddenBox(makeStyle({ visibility: 'hidden' }), { width: 100, height: 20 })).toBe(false);
    expect(isVisuallyHiddenStyle(makeStyle({ visibility: 'hidden' }), { width: 100, height: 20 })).toBe(true);
    expect(isVisuallyHiddenStyle(makeStyle({ textIndent: '-999px' }), { width: 100, height: 20 })).toBe(true);
    expect(isVisuallyHiddenStyle(makeStyle({ textIndent: '-998px' }), { width: 100, height: 20 })).toBe(false);

    const doc = new MockDocument();
    const cache = doc.makeCache();

    // Parent visibility:hidden, child resets visibility:visible -> NOT only visually hidden
    const visParent = doc.el('div', { style: { visibility: 'hidden' }, rect: makeRect(0, 0, 120, 30) });
    visParent.append(doc.el('span', { text: 'Recovered', style: { visibility: 'visible' }, rect: makeRect(0, 0, 80, 20) }));

    // Parent contains only sr-only clipped span -> IS only visually hidden
    const srOnlyParent = doc.el('div', { rect: makeRect(0, 0, 120, 30) });
    srOnlyParent.append(doc.el('span', { text: 'Screen reader only', style: { overflow: 'hidden' }, rect: makeRect(0, 0, 1, 1) }));

    doc.body.append(visParent, srOnlyParent);

    expect(hasOnlyVisuallyHiddenText(visParent as unknown as Element, cache.getStyle, cache.getRect)).toBe(false);
    expect(hasOnlyVisuallyHiddenText(srOnlyParent as unknown as Element, cache.getStyle, cache.getRect)).toBe(true);
  });

  it('bounds direct text scan (64 steps) and detects mixed font sizes (>= 0.5px diff or 64-node budget cutoff)', () => {
    const doc = new MockDocument();
    const cache = doc.makeCache();

    const manySiblings = doc.el('div');
    for (let i = 0; i < 65; i++) manySiblings.append(doc.el('span'));
    manySiblings.append(new MockText('Late text'));
    expect(scanDirectTextStatus(manySiblings as unknown as Element)).toBe('truncated');
    expect(collectDirectTextNodes(manySiblings as unknown as Element).truncated).toBe(true);

    const uniform = doc.el('p', { style: { fontSize: '14px' } });
    uniform.append(
      doc.el('span', { text: 'Alpha', style: { fontSize: '14px' } }),
      doc.el('span', { text: 'Beta', style: { fontSize: '14.4px' } }),
    );
    const mixed = doc.el('p', { style: { fontSize: '14px' } });
    mixed.append(
      doc.el('span', { text: 'Alpha', style: { fontSize: '14px' } }),
      doc.el('span', { text: 'Beta', style: { fontSize: '14.6px' } }),
    );
    // Decorative <code> child is skipped during mixed font check
    const withCode = doc.el('p', { style: { fontSize: '14px' } });
    withCode.append(new MockText('Use '), doc.el('code', { text: 'fn()', style: { fontSize: '11px' } }));

    // >64 child nodes conservatively returns true
    const huge = doc.el('div', { style: { fontSize: '14px' } });
    for (let i = 0; i < 65; i++) huge.append(doc.el('span', { text: 'x', style: { fontSize: '14px' } }));

    doc.body.append(uniform, mixed, withCode, huge);

    expect(checkMixedFontSizes(uniform as unknown as Element, cache.getStyle)).toBe(false);
    expect(checkMixedFontSizes(mixed as unknown as Element, cache.getStyle)).toBe(true);
    expect(checkMixedFontSizes(withCode as unknown as Element, cache.getStyle)).toBe(false);
    expect(checkMixedFontSizes(huge as unknown as Element, cache.getStyle)).toBe(true);
  });

  it('merges same-line text rects, clips to visible box, classifies roles/regions/selection/footnotes', () => {
    const doc = new MockDocument();
    const p = doc.el('p', { rect: makeRect(10, 10, 200, 48) });
    const t = new MockText('Hello world second line', {
      clientRects: [makeRect(10, 12, 80, 18), makeRect(92, 13, 60, 18), makeRect(10, 34, 110, 18)],
    });
    p.append(t);
    const aside = doc.el('aside');
    const navLink = doc.el('a', { text: 'Docs', attrs: { 'aria-current': 'page' } });
    aside.append(navLink);
    const footer = doc.el('footer');
    const smallNote = doc.el('span', { text: 'Copyright' });
    footer.append(smallNote);
    doc.body.append(p, aside, footer);

    const measured = measureTextLineBoxes(p as unknown as Element, { left: 10, top: 10, right: 210, bottom: 58, width: 200, height: 48, midX: 110, midY: 34 });
    expect(measured.lineCount).toBe(2);
    expect(measured.lineRects).toHaveLength(2);
    expect(measured.lineRects![0].right).toBe(152);
    expect(measured.firstLineBaseline).toBe(31);

    expect(resolveRegion(navLink as unknown as Element)).toBe('sidebar');
    expect(resolveRegion(smallNote as unknown as Element)).toBe('footer');
    expect(isSelectedElement(navLink as unknown as Element)).toBe(true);
    expect(isFootnoteElement(smallNote as unknown as Element)).toBe(true);

    expect(classifyElementRole({ tag: 'TH', ariaRole: '', text: 'Price', fontSize: 13, inNav: false, inAside: false, inCard: false, inOverlay: false, inTableHeader: true, inListRow: false })).toBe('table-header');
    expect(classifyElementRole({ tag: 'DIV', ariaRole: 'menuitem', text: 'Delete', fontSize: 14, inNav: false, inAside: false, inCard: false, inOverlay: true, inTableHeader: false, inListRow: false })).toBe('menu-option');
    expect(classifyElementRole({ tag: 'H2', ariaRole: '', text: 'Confirm', fontSize: 18, headingLevel: 2, inNav: false, inAside: false, inCard: false, inOverlay: true, inTableHeader: false, inListRow: false })).toBe('dialog-title');
    expect(classifyElementRole({ tag: 'TD', ariaRole: '', text: 'Active', fontSize: 14, inNav: false, inAside: false, inCard: false, inOverlay: false, inTableHeader: false, inTableCell: true, inListRow: false })).toBe('field-value');
    expect(classifyElementRole({ tag: 'CODE', ariaRole: '', text: 'npm i', fontSize: 12, inNav: false, inAside: false, inCard: false, inOverlay: false, inTableHeader: false, inListRow: false })).toBe('excluded-decorative');
  });

  it('implements Item 687 table-cell secondary stack demotion and sole main H2 promotion rules', () => {
    const primary = {
      rect: { left: 20, top: 100, right: 180, bottom: 120, width: 160, height: 20, midX: 100, midY: 110 },
      fontSize: 14,
      fontWeight: 600,
      textColorRgb: [17, 24, 39] as const,
    };
    const subSmaller = {
      rect: { left: 20, top: 122, right: 150, bottom: 138, width: 130, height: 16, midX: 85, midY: 130 },
      fontSize: 12,
      fontWeight: 400,
      textColorRgb: [100, 116, 139] as const,
      tag: 'DIV',
    };
    const sideBySide = {
      rect: { left: 190, top: 100, right: 260, bottom: 120, width: 70, height: 20, midX: 225, midY: 110 },
      fontSize: 12,
      fontWeight: 400,
      tag: 'SPAN',
    };
    const sameSizeLighterWeight = {
      rect: { left: 20, top: 122, right: 150, bottom: 140, width: 130, height: 18, midX: 85, midY: 131 },
      fontSize: 14,
      fontWeight: 400,
      tag: 'DIV',
    };
    expect(isSecondaryTableCellStackSample(primary, subSmaller)).toBe(true);
    expect(isSecondaryTableCellStackSample(primary, sideBySide)).toBe(false);
    expect(isSecondaryTableCellStackSample(primary, sameSizeLighterWeight)).toBe(true);

    // Sole main H2 promotion
    const soleH2: Array<Pick<TypographySample, 'headingLevel' | 'role' | 'regionId' | 'fontSize' | 'rect'>> = [
      { headingLevel: 2, role: 'section-heading', regionId: 'main', fontSize: 20, rect: { left: 20, top: 40, right: 300, bottom: 70, width: 280, height: 30, midX: 160, midY: 55 } },
      { headingLevel: 2, role: 'section-heading', regionId: 'main', fontSize: 16, rect: { left: 20, top: 140, right: 240, bottom: 164, width: 220, height: 24, midX: 130, midY: 152 } },
    ];
    promoteSoleMainH2PageTitleSamples(soleH2, new Set(), 800);
    expect(soleH2[0].role).toBe('page-title');
    expect(soleH2[1].role).toBe('section-heading');

    // Presence of two equal-size H2s prevents promotion
    const tieH2: Array<Pick<TypographySample, 'headingLevel' | 'role' | 'regionId' | 'fontSize' | 'rect'>> = [
      { headingLevel: 2, role: 'section-heading', regionId: 'main', fontSize: 20, rect: { left: 20, top: 40, right: 300, bottom: 70, width: 280, height: 30, midX: 160, midY: 55 } },
      { headingLevel: 2, role: 'section-heading', regionId: 'main', fontSize: 20, rect: { left: 20, top: 200, right: 300, bottom: 230, width: 280, height: 30, midX: 160, midY: 215 } },
    ];
    promoteSoleMainH2PageTitleSamples(tieH2, new Set(), 800);
    expect(tieH2[0].role).toBe('section-heading');
    expect(tieH2[1].role).toBe('section-heading');

    // Presence of H1 prevents H2 promotion
    const withH1: Array<Pick<TypographySample, 'headingLevel' | 'role' | 'regionId' | 'fontSize' | 'rect'>> = [
      { headingLevel: 1, role: 'page-title', regionId: 'main', fontSize: 28, rect: { left: 20, top: 20, right: 300, bottom: 56, width: 280, height: 36, midX: 160, midY: 38 } },
      { headingLevel: 2, role: 'section-heading', regionId: 'main', fontSize: 20, rect: { left: 20, top: 80, right: 300, bottom: 110, width: 280, height: 30, midX: 160, midY: 95 } },
    ];
    promoteSoleMainH2PageTitleSamples(withH1, new Set(), 800);
    expect(withH1[1].role).toBe('section-heading');
  });
});

describe('project/typography: collectTypographySamples full pass, table cell stack post-pass, and budget caps', () => {
  it('demotes in-cell secondary stack line to caption-meta while keeping peer single-value cells as field-value', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const main = doc.el('main', { rect: makeRect(0, 0, 1200, 760) });
    const h2 = doc.el('h2', { text: 'Campaigns', rect: makeRect(24, 24, 240, 32), style: { fontSize: '20px', fontWeight: '600' } });
    const table = doc.el('table', { rect: makeRect(24, 80, 900, 200) });
    const tbody = doc.el('tbody', { rect: makeRect(24, 80, 900, 200) });
    const row = doc.el('tr', { rect: makeRect(24, 80, 900, 64) });

    // Cell 1: primary 14px line + secondary 12px ID subtitle
    const td1 = doc.el('td', { rect: makeRect(24, 80, 300, 64) });
    const td1Main = doc.el('div', { text: 'Spring Launch', rect: makeRect(32, 86, 200, 20), style: { fontSize: '14px', fontWeight: '500' } });
    const td1Sub = doc.el('div', { text: 'ID: 90841', rect: makeRect(32, 110, 160, 16), style: { fontSize: '12px', color: 'rgb(100, 116, 139)' } });
    td1.append(td1Main, td1Sub);

    // Cell 2: single-value cell with drifting 12px font -> MUST remain field-value!
    const td2 = doc.el('td', { rect: makeRect(324, 80, 200, 64) });
    const td2Val = doc.el('span', { text: 'Active', rect: makeRect(332, 98, 80, 18), style: { fontSize: '12px' } });
    td2.append(td2Val);

    row.append(td1, td2);
    tbody.append(row);
    table.append(tbody);
    main.append(h2, table);
    doc.body.append(main);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const nodes = [h2, td1Main, td1Sub, td2Val] as unknown as HTMLElement[];
      const { sample, visibility } = makeMinimalSampleAndVis(nodes);
      const res = collectTypographySamples(ctx, sample, visibility, []);

      expect(res.typographyTruncated).toBe(false);
      expect(res.typographySamples).toHaveLength(4);
      expect(res.typographySamples[0].role).toBe('page-title'); // sole main H2 promoted!
      expect(res.typographySamples[1].role).toBe('field-value'); // cell 1 primary
      expect(res.typographySamples[2].role).toBe('caption-meta'); // cell 1 secondary demoted!
      expect(res.typographySamples[3].role).toBe('field-value'); // cell 2 single-value kept as field-value!
    });
  });

  it('enforces MAX_TYPOGRAPHY_SAMPLES (512) truncation and MAX_TYPOGRAPHY_LABEL_LEN (128) clamping', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const container = doc.el('section', { rect: makeRect(0, 0, 1200, 760) });
    const nodes: HTMLElement[] = [];
    const longLabel = 'L'.repeat(MAX_TYPOGRAPHY_LABEL_LEN + 40);
    for (let i = 0; i < MAX_TYPOGRAPHY_SAMPLES + 5; i++) {
      const p = doc.el('p', {
        text: i === 0 ? longLabel : `Item ${i}`,
        rect: makeRect(10, 10 + (i % 30) * 20, 200, 18),
        style: { fontSize: '14px' },
      });
      container.append(p);
      nodes.push(p as unknown as HTMLElement);
    }
    doc.body.append(container);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const { sample, visibility } = makeMinimalSampleAndVis(nodes);
      const res = collectTypographySamples(ctx, sample, visibility, []);

      expect(res.typographyTruncated).toBe(true);
      expect(res.typographySamples).toHaveLength(MAX_TYPOGRAPHY_SAMPLES);
      expect(res.typographySamples[0].label).toHaveLength(MAX_TYPOGRAPHY_LABEL_LEN);
    });
  });

  it('projects Pass 1 text-bearing atoms with scopeTokens, eyebrow flag, and proxy combobox textEl', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const card = doc.el('article', { rect: makeRect(20, 20, 400, 200) });
    const eyebrow = doc.el('h3', { text: 'LIVE METRICS', rect: makeRect(32, 32, 140, 18), style: { fontSize: '12px', fontWeight: '700' } });
    const proxyShell = doc.el('div', { text: 'North America', rect: makeRect(32, 70, 200, 36), style: { fontSize: '14px' } });
    const proxyInput = doc.el('input', { attrs: { role: 'combobox' }, rect: makeRect(32, 70, 1, 1), style: { opacity: '0', fontSize: '10px' } });
    proxyShell.append(proxyInput);
    card.append(eyebrow, proxyShell);
    doc.body.append(card);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const cands: VisibilityResult['candidateElements'] = [
        { el: eyebrow as unknown as HTMLElement, kind: 'heading', subKind: 'heading', rect: { left: 32, top: 32, right: 172, bottom: 50, width: 140, height: 18, midX: 102, midY: 41 } },
        { el: proxyShell as unknown as HTMLElement, primaryControlEl: proxyInput as unknown as HTMLElement, kind: 'control', subKind: 'field', controlTag: 'combobox', rect: { left: 32, top: 70, right: 232, bottom: 106, width: 200, height: 36, midX: 132, midY: 88 } },
      ];
      const atoms: VisualAtom[] = [
        { id: 'A-1', kind: 'heading', subKind: 'heading', tag: 'h3', headingLevel: 3, text: 'LIVE METRICS', label: 'h3 "LIVE METRICS"', selector: 'h3', regionId: 'main', rect: cands[0].rect, ancestorAtomIds: ['C-1'], inCardHeader: true, fontSizePx: 12, fontWeight: 700 },
        { id: 'A-2', kind: 'control', subKind: 'field', tag: 'div', controlTag: 'combobox', text: 'North America', label: 'div "North America"', selector: 'div', regionId: 'main', rect: cands[1].rect, ancestorAtomIds: [], fontSizePx: 14, fontWeight: 400 },
      ];
      const { sample, visibility } = makeMinimalSampleAndVis([], cands);
      const scopeIndex = { getScopeTokensForElement: () => ['scope:filters'] } as unknown as Parameters<typeof collectTypographySamples>[4];
      const res = collectTypographySamples(ctx, sample, visibility, atoms, scopeIndex);

      expect(res.typographySamples).toHaveLength(2);
      expect(res.typographySamples[0].isEyebrowCandidate).toBe(true);
      expect(res.typographySamples[0].role).toBe('card-title');
      expect(res.typographySamples[0].scopeTokens).toEqual(['scope:filters']);
      // Proxy combobox uses shell's visible 14px style instead of opacity:0 input!
      expect(res.typographySamples[1].role).toBe('field-value');
      expect(res.typographySamples[1].fontSize).toBe(14);
    });
  });
});
