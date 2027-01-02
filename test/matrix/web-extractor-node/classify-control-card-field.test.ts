import { describe, expect, it } from 'vitest';
import {
  hasSimilarSiblingCard,
  isNarrowGridItem,
  isPageNotice,
  looksLikeVisualCard,
  tryClassifyCard,
} from '../../../src/adapters/web/extractor/page/classify/card.js';
import { classifyAndRecordElement } from '../../../src/adapters/web/extractor/page/classify/control.js';
import {
  resolveInputVisualShell,
  tryClassifyFormLabel,
  tryClassifyProxyComboboxShell,
} from '../../../src/adapters/web/extractor/page/classify/field.js';
import {
  createExtractorContext,
  type CandidateElement,
} from '../../../src/adapters/web/extractor/page/context.js';
import {
  hasRenderedIconGraphic,
  resolveAccessibleNameState,
} from '../../../src/adapters/web/extractor/page/project/accname.js';
import { createSvgReader } from '../../../src/adapters/web/extractor/page/read/svg.js';
import { createTextReader } from '../../../src/adapters/web/extractor/page/read/text.js';
import { makeRect, makeStyle, MockDocument, withMockDom } from './_helpers.js';

const SOLID_BORDER = {
  borderTopWidth: '1px', borderRightWidth: '1px', borderBottomWidth: '1px', borderLeftWidth: '1px',
  borderTopStyle: 'solid', borderRightStyle: 'solid', borderBottomStyle: 'solid', borderLeftStyle: 'solid',
  borderTopColor: 'rgb(203, 213, 225)', borderRightColor: 'rgb(203, 213, 225)',
  borderBottomColor: 'rgb(203, 213, 225)', borderLeftColor: 'rgb(203, 213, 225)',
};

describe('classify/field & control: Item 687 Phase C #9 combobox precedence and input shell climbing', () => {
  it('prioritizes role="combobox" on composite wrapper and hoists hidden proxy combobox shells', () => {
    const doc = new MockDocument();
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });

    // Pattern 1 (Item 687 Phase C #9): <div role="combobox"><input .../></div>
    const comboDiv = doc.el('div', {
      attrs: { role: 'combobox' },
      rect: makeRect(20, 20, 220, 36),
      style: { ...SOLID_BORDER, backgroundColor: 'rgb(255, 255, 255)', borderRadius: '6px' },
    });
    const innerTextInput = doc.el('input', {
      attrs: { type: 'text' },
      rect: makeRect(28, 24, 180, 28),
      style: { backgroundColor: 'rgba(0, 0, 0, 0)' },
    });
    comboDiv.append(innerTextInput);

    // Pattern 2: AntD/Select shell with hidden opacity:0 <input role="combobox">
    const proxyShell = doc.el('div', {
      rect: makeRect(20, 80, 220, 36),
      style: { ...SOLID_BORDER, backgroundColor: 'rgb(255, 255, 255)', borderRadius: '6px' },
    });
    const hiddenProxyInput = doc.el('input', {
      attrs: { role: 'combobox', type: 'search' },
      rect: makeRect(28, 84, 120, 28),
      style: { opacity: '0' },
    });
    const displayText = doc.el('span', { text: 'All Regions', rect: makeRect(28, 86, 120, 22) });
    proxyShell.append(hiddenProxyInput, displayText);

    // Negative: outer shell with an inner tighter bordered wrapper must NOT hoist outer shell
    const outerWrap = doc.el('div', {
      rect: makeRect(20, 140, 260, 44),
      style: { ...SOLID_BORDER, backgroundColor: 'rgb(255, 255, 255)' },
    });
    const innerTightShell = doc.el('div', {
      rect: makeRect(24, 144, 240, 36),
      style: { ...SOLID_BORDER, backgroundColor: 'rgb(255, 255, 255)' },
    });
    const tinyProxy = doc.el('input', {
      attrs: { role: 'combobox' },
      rect: makeRect(28, 148, 1, 1),
    });
    innerTightShell.append(tinyProxy);
    outerWrap.append(innerTightShell);

    doc.body.append(comboDiv, proxyShell, outerWrap);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const svg = createSvgReader(ctx);
      const textReader = createTextReader(ctx);
      const seen = new Set<HTMLElement>();
      const cands: CandidateElement[] = [];
      const state = {
        ctx, svg, textReader,
        detectedSegmentedSet: new Set<HTMLElement>(),
        detectedOptionSet: new Set<HTMLElement>(),
        seenAtomElements: seen,
        candidateElements: cands,
        navLists: new Map<Element, HTMLElement[]>(),
        navItemSelector: 'a',
        maybeRecordSeparator: () => false,
      };

      // Classify comboDiv first, then innerTextInput -> comboDiv owns the atom as controlTag='combobox'
      classifyAndRecordElement(state, comboDiv as unknown as HTMLElement);
      classifyAndRecordElement(state, innerTextInput as unknown as HTMLElement);
      const comboCand = cands.find((c) => c.el === (comboDiv as unknown as HTMLElement));
      expect(comboCand).toBeDefined();
      expect(comboCand!.controlTag).toBe('combobox');
      expect(comboCand!.subKind).toBe('field');
      // innerTextInput climbs to comboDiv, which is already in seenAtomElements -> no duplicate!
      expect(cands).toHaveLength(1);

      // Proxy combobox shell hoists hiddenProxyInput as primaryControlEl
      expect(tryClassifyProxyComboboxShell(ctx, proxyShell as unknown as HTMLElement, proxyShell.rect, proxyShell.styleObj, seen, cands)).toBe(true);
      expect(cands[1].controlTag).toBe('combobox');
      expect(cands[1].primaryControlEl).toBe(hiddenProxyInput);

      // Outer wrapper rejected because innerTightShell already has chrome
      expect(tryClassifyProxyComboboxShell(ctx, outerWrap as unknown as HTMLElement, outerWrap.rect, outerWrap.styleObj, seen, cands)).toBe(false);
      expect(tryClassifyProxyComboboxShell(ctx, innerTightShell as unknown as HTMLElement, innerTightShell.rect, innerTightShell.styleObj, seen, cands)).toBe(true);
    });
  });

  it('climbs input visual shells up to 3 levels, prunes hidden inputs, supports range shells, and stops at landmarks', () => {
    const doc = new MockDocument();
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });

    // 2-level single-input shell containing a display:none sibling input that MUST be pruned
    const shell = doc.el('div', {
      rect: makeRect(20, 20, 240, 38),
      style: { ...SOLID_BORDER, backgroundColor: 'rgb(255, 255, 255)' },
    });
    const inner = doc.el('div', { rect: makeRect(24, 24, 232, 30) });
    const inp = doc.el('input', { rect: makeRect(28, 25, 180, 28) });
    const hiddenSibling = doc.el('input', { rect: makeRect(200, 25, 20, 28), style: { display: 'none' } });
    inner.append(inp, hiddenSibling);
    shell.append(inner);

    // Composite 2-input date-range shell (width <= 520, top diff <= 6)
    const rangeWrap = doc.el('div', {
      rect: makeRect(20, 80, 300, 36),
      style: { ...SOLID_BORDER, backgroundColor: 'rgb(255, 255, 255)' },
    });
    const d1 = doc.el('input', { rect: makeRect(28, 84, 120, 28) });
    const d2 = doc.el('input', { rect: makeRect(164, 86, 120, 28) });
    rangeWrap.append(d1, d2);

    // Shell containing a wide button (>32px) must NOT be hoisted
    const toolbarWrap = doc.el('div', {
      rect: makeRect(20, 140, 320, 40),
      style: { ...SOLID_BORDER, backgroundColor: 'rgb(255, 255, 255)' },
    });
    const searchInp = doc.el('input', { rect: makeRect(28, 146, 160, 28) });
    const searchBtn = doc.el('button', { text: 'Search', rect: makeRect(200, 146, 90, 28) });
    toolbarWrap.append(searchInp, searchBtn);

    // Form label tests
    const goodLbl = doc.el('label', { text: 'Account Name', rect: makeRect(20, 200, 120, 20) });
    const nestedLbl = doc.el('label', { text: 'Agree', rect: makeRect(20, 230, 120, 20) });
    nestedLbl.append(doc.el('input', { attrs: { type: 'checkbox' }, rect: makeRect(20, 230, 16, 16) }));

    doc.body.append(shell, rangeWrap, toolbarWrap, goodLbl, nestedLbl);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      expect(resolveInputVisualShell(ctx, inp as unknown as HTMLElement, inp.rect, inp.styleObj).visualEl).toBe(shell);
      expect(resolveInputVisualShell(ctx, d1 as unknown as HTMLElement, d1.rect, d1.styleObj).visualEl).toBe(rangeWrap);
      expect(resolveInputVisualShell(ctx, searchInp as unknown as HTMLElement, searchInp.rect, searchInp.styleObj).visualEl).toBe(searchInp);

      const seen = new Set<HTMLElement>();
      const cands: CandidateElement[] = [];
      expect(tryClassifyFormLabel(goodLbl as unknown as HTMLElement, goodLbl.rect, seen, cands)).toBe(true);
      expect(tryClassifyFormLabel(nestedLbl as unknown as HTMLElement, nestedLbl.rect, seen, cands)).toBe(false);
      expect(cands[0].subKind).toBe('label');
    });
  });

  it('classifies buttons, switches, icon-only circular buttons, floating badges, and overlay options', () => {
    const doc = new MockDocument();
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });

    // Button with corner notification badge
    const bellBtn = doc.el('button', {
      rect: makeRect(20, 20, 44, 44),
      style: { ...SOLID_BORDER, borderRadius: '22px', backgroundColor: 'rgb(248, 250, 252)' },
    });
    const badge = doc.el('span', {
      text: '9+',
      attrs: { 'data-badge': 'true' },
      rect: makeRect(50, 16, 18, 16),
      style: { position: 'absolute', backgroundColor: 'rgb(239, 68, 68)', borderRadius: '8px' },
    });
    bellBtn.append(badge);

    // Compact switch (height 16 >= minCtrlH 14)
    const sw = doc.el('button', {
      attrs: { role: 'switch', 'aria-checked': 'true' },
      rect: makeRect(90, 28, 36, 18),
      style: { backgroundColor: 'rgb(37, 99, 235)', borderRadius: '9px' },
    });

    // Input submit button with default 'Submit' label and empty value attribute override
    const submitInp = doc.el('input', { attrs: { type: 'submit' }, rect: makeRect(150, 20, 96, 36), style: { backgroundColor: 'rgb(37, 99, 235)' } });
    const resetInp = doc.el('input', { attrs: { type: 'reset' }, rect: makeRect(260, 20, 96, 36), style: { ...SOLID_BORDER } });

    // Overlay option suppresses nested interactive button
    const opt = doc.el('div', {
      text: 'Export CSV',
      attrs: { role: 'option' },
      rect: makeRect(20, 90, 180, 34),
      style: { borderRadius: '4px' },
    });
    const innerOptBtn = doc.el('button', { text: 'Pin', rect: makeRect(160, 94, 30, 26) });
    opt.append(innerOptBtn);

    doc.body.append(bellBtn, sw, submitInp, resetInp, opt);

    withMockDom(doc, () => {
      const ctx = createExtractorContext({ includeOverlayOptions: true });
      const svg = createSvgReader(ctx);
      const textReader = createTextReader(ctx);
      const seen = new Set<HTMLElement>();
      const cands: CandidateElement[] = [];
      const state = {
        ctx, svg, textReader,
        detectedSegmentedSet: new Set<HTMLElement>(),
        detectedOptionSet: new Set<HTMLElement>(),
        seenAtomElements: seen,
        candidateElements: cands,
        navLists: new Map<Element, HTMLElement[]>(),
        navItemSelector: 'a',
        maybeRecordSeparator: () => false,
      };

      for (const el of [bellBtn, sw, submitInp, resetInp, opt, innerOptBtn]) {
        classifyAndRecordElement(state, el as unknown as HTMLElement);
      }

      const bellCand = cands.find((c) => c.el === (bellBtn as unknown as HTMLElement))!;
      expect(bellCand.isCircularControl).toBe(true);
      expect(bellCand.controlTag).toBe('icon-button');
      expect(bellCand.floatingBadgeRects).toHaveLength(1);

      const swCand = cands.find((c) => c.el === (sw as unknown as HTMLElement))!;
      expect(swCand.controlTag).toBe('switch');

      const subCand = cands.find((c) => c.el === (submitInp as unknown as HTMLElement))!;
      expect(subCand.inputBtnText).toBe('Submit');
      const rstCand = cands.find((c) => c.el === (resetInp as unknown as HTMLElement))!;
      expect(rstCand.inputBtnText).toBe('Reset');

      // Option recorded, nested innerOptBtn skipped
      expect(cands.some((c) => c.el === (opt as unknown as HTMLElement) && c.controlTag === 'option')).toBe(true);
      expect(cands.some((c) => c.el === (innerOptBtn as unknown as HTMLElement))).toBe(false);
    });
  });
});

describe('classify/card: visual cards, page notices, narrow grid peers, and sibling cards', () => {
  it('detects rounded bordered cards, 4-border transparent cards, sibling-contrast cards, and page notices', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });

    // Full-bleed top announcement region directly above <header> -> pageNotice (NOT card)
    const notice = doc.el('div', {
      attrs: { role: 'region' },
      rect: makeRect(0, 0, 1280, 44),
      style: { backgroundColor: 'rgb(239, 246, 255)', position: 'relative', borderRadius: '0px' },
    });
    const header = doc.el('header', { rect: makeRect(0, 44, 1280, 64) });

    // Sibling cards with contrasting opaque background (no border/shadow)
    const gridRow = doc.el('div', { rect: makeRect(20, 130, 900, 140), style: { display: 'grid' } });
    const cardA = doc.el('div', {
      rect: makeRect(20, 130, 420, 120),
      style: { backgroundColor: 'rgb(241, 245, 249)' },
    });
    cardA.append(doc.el('h3', { text: 'Revenue' }), doc.el('p', { text: '$12,400' }));
    const cardB = doc.el('div', {
      rect: makeRect(460, 130, 420, 120),
      style: { backgroundColor: 'rgb(241, 245, 249)' },
    });
    cardB.append(doc.el('h3', { text: 'Orders' }), doc.el('p', { text: '312' }));
    gridRow.append(cardA, cardB);

    // 4-border transparent card
    const outlineCard = doc.el('div', {
      text: 'Summary breakdown block with details',
      rect: makeRect(20, 300, 300, 90),
      style: { ...SOLID_BORDER, backgroundColor: 'rgba(0, 0, 0, 0)' },
    });

    // Short form-control wrapper (height 48 <= 56 with nested input) must NOT classify as card
    const inputWrapper = doc.el('div', {
      rect: makeRect(20, 420, 260, 48),
      style: { ...SOLID_BORDER, backgroundColor: 'rgb(255, 255, 255)', borderRadius: '8px' },
    });
    inputWrapper.append(doc.el('input', { rect: makeRect(28, 426, 200, 32) }), doc.el('span', { text: 'px' }));

    // Interactive role="combobox" must never be a card
    const comboCard = doc.el('div', {
      attrs: { role: 'combobox' },
      rect: makeRect(320, 420, 260, 60),
      style: { ...SOLID_BORDER, backgroundColor: 'rgb(255, 255, 255)', borderRadius: '8px' },
    });

    doc.body.append(notice, header, gridRow, outlineCard, inputWrapper, comboCard);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      expect(isPageNotice(ctx, notice as unknown as HTMLElement, notice.rect, notice.styleObj)).toBe(true);
      expect(looksLikeVisualCard(ctx, notice as unknown as HTMLElement, notice.rect, notice.styleObj)).toBe(false);
      expect(ctx.pageNotices.has(notice as unknown as HTMLElement)).toBe(true);

      expect(isNarrowGridItem(ctx, cardA as unknown as HTMLElement, cardA.rect)).toBe(true);
      expect(hasSimilarSiblingCard(ctx, cardA as unknown as HTMLElement, cardA.rect)).toBe(true);

      const seen = new Set<HTMLElement>();
      const cands: CandidateElement[] = [];
      expect(tryClassifyCard(ctx, cardA as unknown as HTMLElement, cardA.rect, cardA.styleObj, seen, cands)).toBe(true);
      expect(tryClassifyCard(ctx, outlineCard as unknown as HTMLElement, outlineCard.rect, outlineCard.styleObj, seen, cands)).toBe(true);
      expect(tryClassifyCard(ctx, inputWrapper as unknown as HTMLElement, inputWrapper.rect, inputWrapper.styleObj, seen, cands)).toBe(false);
      expect(tryClassifyCard(ctx, comboCard as unknown as HTMLElement, comboCard.rect, comboCard.styleObj, seen, cands)).toBe(false);
      expect(cands).toHaveLength(2);
      expect(cands[0].kind).toBe('card');
    });
  });
});

describe('project/accname: W3C AccName tri-state resolution and icon graphic check', () => {
  it('follows W3C AccName precedence including hidden aria-labelledby refs and aria-hidden media guards', () => {
    const doc = new MockDocument();
    const cache = doc.makeCache();

    // 1. aria-labelledby pointing to display:none span -> 'present'
    const hiddenLbl = doc.el('span', { id: 'lbl-export', text: 'Export Data', style: { display: 'none' } });
    const btnById = doc.el('button', { attrs: { 'aria-labelledby': 'lbl-export' } });

    // 2. aria-label -> 'present'
    const btnAria = doc.el('button', { attrs: { 'aria-label': 'Close modal' } });

    // 3. Descendant <svg><title> visible vs aria-hidden="true"
    const btnSvgNamed = doc.el('button');
    const svgVis = doc.el('svg');
    svgVis.append(doc.el('title', { text: 'Refresh' }));
    btnSvgNamed.append(svgVis);

    const btnSvgHidden = doc.el('button');
    const svgHidden = doc.el('svg', { attrs: { 'aria-hidden': 'true' } });
    svgHidden.append(doc.el('title', { text: 'Ignored' }));
    btnSvgHidden.append(svgHidden);

    // 4. Fallback title attr
    const btnTitle = doc.el('button', { attrs: { title: 'Settings' } });

    // 5. Empty icon button with rendered graphic
    const emptyIconBtn = doc.el('button');
    emptyIconBtn.append(doc.el('svg'));
    const pseudoIconBtn = doc.el('button');
    pseudoIconBtn.pseudoStyles['::before'] = makeStyle({ content: '"\\e001"' });
    const bareBtn = doc.el('button');

    // 6. Inert / presentation / >8 labelledby IDs -> 'unknown'
    const inertWrap = doc.el('div', { attrs: { inert: '' } });
    const inertBtn = doc.el('button');
    inertWrap.append(inertBtn);
    const presBtn = doc.el('button', { attrs: { role: 'presentation' } });
    const nineIdsBtn = doc.el('button', { attrs: { 'aria-labelledby': 'a b c d e f g h i' } });

    doc.body.append(hiddenLbl, btnById, btnAria, btnSvgNamed, btnSvgHidden, btnTitle, emptyIconBtn, pseudoIconBtn, bareBtn, inertWrap, presBtn, nineIdsBtn);

    withMockDom(doc, () => {
      expect(resolveAccessibleNameState(btnById as unknown as HTMLElement, '', false, cache.getStyle)).toBe('present');
      expect(resolveAccessibleNameState(btnAria as unknown as HTMLElement, '', false, cache.getStyle)).toBe('present');
      expect(resolveAccessibleNameState(btnSvgNamed as unknown as HTMLElement, '', false, cache.getStyle)).toBe('present');
      expect(resolveAccessibleNameState(btnSvgHidden as unknown as HTMLElement, '', false, cache.getStyle)).toBe('empty');
      expect(resolveAccessibleNameState(btnTitle as unknown as HTMLElement, '', false, cache.getStyle)).toBe('present');
      expect(resolveAccessibleNameState(emptyIconBtn as unknown as HTMLElement, '', false, cache.getStyle)).toBe('empty');
      expect(resolveAccessibleNameState(emptyIconBtn as unknown as HTMLElement, '', true, cache.getStyle)).toBe('unknown');
      expect(resolveAccessibleNameState(inertBtn as unknown as HTMLElement, '', false, cache.getStyle)).toBe('unknown');
      expect(resolveAccessibleNameState(presBtn as unknown as HTMLElement, '', false, cache.getStyle)).toBe('unknown');
      expect(resolveAccessibleNameState(nineIdsBtn as unknown as HTMLElement, '', false, cache.getStyle)).toBe('unknown');

      expect(hasRenderedIconGraphic(emptyIconBtn as unknown as HTMLElement, false, cache.getStyle)).toBe(true);
      expect(hasRenderedIconGraphic(pseudoIconBtn as unknown as HTMLElement, false, cache.getStyle)).toBe(true);
      expect(hasRenderedIconGraphic(bareBtn as unknown as HTMLElement, false, cache.getStyle)).toBe(false);
      expect(hasRenderedIconGraphic(bareBtn as unknown as HTMLElement, true, cache.getStyle)).toBe(true);
    });
  });
});
