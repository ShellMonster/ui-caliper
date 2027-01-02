import { describe, expect, it } from 'vitest';
import {
  hasRenderedIconGraphic,
  resolveAccessibleNameState,
} from '../../../src/adapters/web/extractor/page/project/accname.js';
import { makeRect, makeStyle, MockDocument, withMockDom } from './_helpers.js';

describe('project/accname: W3C AccName tri-state resolution and rendered icon graphic detection', () => {
  it('detects rendered icon graphics from graphic hint, media tags, backgroundImage, and painted pseudos', () => {
    const doc = new MockDocument();
    const cache = doc.makeCache();

    const emptyBtn = doc.el('button', { rect: makeRect(0, 0, 32, 32) });
    const svgBtn = doc.el('button', { rect: makeRect(0, 0, 32, 32) });
    svgBtn.append(doc.el('svg'));
    const bgBtn = doc.el('button', { rect: makeRect(0, 0, 32, 32), style: { backgroundImage: 'url(icon.svg)' } });
    const beforeBtn = doc.el('button', { rect: makeRect(0, 0, 32, 32) });
    beforeBtn.pseudoStyles['::before'] = makeStyle({ content: '"\\e001"' });
    const afterEmptyBtn = doc.el('button', { rect: makeRect(0, 0, 32, 32) });
    afterEmptyBtn.pseudoStyles['::after'] = makeStyle({ content: '""' });
    const afterGlyphBtn = doc.el('button', { rect: makeRect(0, 0, 32, 32) });
    afterGlyphBtn.pseudoStyles['::after'] = makeStyle({ content: '"×"' });
    doc.body.append(emptyBtn, svgBtn, bgBtn, beforeBtn, afterEmptyBtn, afterGlyphBtn);

    withMockDom(doc, () => {
      expect(hasRenderedIconGraphic(emptyBtn as unknown as HTMLElement, false, cache.getStyle)).toBe(false);
      expect(hasRenderedIconGraphic(emptyBtn as unknown as HTMLElement, true, cache.getStyle)).toBe(true);
      expect(hasRenderedIconGraphic(svgBtn as unknown as HTMLElement, false, cache.getStyle)).toBe(true);
      expect(hasRenderedIconGraphic(bgBtn as unknown as HTMLElement, false, cache.getStyle)).toBe(true);
      expect(hasRenderedIconGraphic(beforeBtn as unknown as HTMLElement, false, cache.getStyle)).toBe(true);
      expect(hasRenderedIconGraphic(afterEmptyBtn as unknown as HTMLElement, false, cache.getStyle)).toBe(false);
      expect(hasRenderedIconGraphic(afterGlyphBtn as unknown as HTMLElement, false, cache.getStyle)).toBe(true);
    });
  });

  it('follows W3C AccName precedence (labelledby -> aria-label -> label -> text/value -> img/svg -> title) and excludes aria-hidden subtrees', () => {
    const doc = new MockDocument();
    const cache = doc.makeCache();

    // 1. Unknown states: disabled, aria-hidden, role="presentation"/"none", inside [inert]
    const disBtn = doc.el('button');
    const ariaHidBtn = doc.el('button', { attrs: { 'aria-hidden': 'true' } });
    const presBtn = doc.el('button', { attrs: { role: 'presentation' } });
    const noneBtn = doc.el('button', { attrs: { role: 'none' } });
    const inertBox = doc.el('div', { attrs: { inert: '' } });
    const inertBtn = doc.el('button');
    inertBox.append(inertBtn);

    // 2. aria-labelledby referencing display:none span (valid per W3C AccName!) & referencing <svg><title>
    const hiddenRef = doc.el('span', { id: 'ref-hidden', text: 'Hidden label', style: { display: 'none' } });
    const refSvg = doc.el('div', { id: 'ref-svg' });
    refSvg.append(doc.el('svg').append(doc.el('title', { text: 'Export icon' })));
    const emptyRef = doc.el('span', { id: 'ref-empty', text: '   ' });
    const lbHiddenBtn = doc.el('button', { attrs: { 'aria-labelledby': 'ref-empty ref-hidden' } });
    const lbSvgBtn = doc.el('button', { attrs: { 'aria-labelledby': 'ref-svg' } });
    // >8 IDs in aria-labelledby (MAX_LABELLED_BY_IDS) with empty matches -> conservatively returns 'unknown'
    const lbOverflowBtn = doc.el('button', {
      attrs: { 'aria-labelledby': 'm1 m2 m3 m4 m5 m6 m7 m8 m9' },
    });

    // 3. aria-label, wrapping <label>, <input type="submit" value>, <img alt>, <svg><title>, title fallback
    const ariaLblBtn = doc.el('button', { attrs: { 'aria-label': 'Close dialog' } });
    const wrapLabel = doc.el('label', { text: 'Subscribe' });
    const wrappedBtn = doc.el('button');
    wrapLabel.append(wrappedBtn);
    const submitInp = doc.el('input', { attrs: { type: 'submit' } });
    submitInp.value = 'Submit form';
    const textInp = doc.el('input', { attrs: { type: 'text' } });
    textInp.value = 'User secret value'; // text input value MUST NOT count as accessible name!

    const imgAltBtn = doc.el('button');
    imgAltBtn.append(doc.el('img', { attrs: { alt: 'Profile' } }));
    const ariaHiddenImgBtn = doc.el('button');
    ariaHiddenImgBtn.append(doc.el('span', { attrs: { 'aria-hidden': 'true' } }).append(doc.el('img', { attrs: { alt: 'Ignored' } })));
    const svgTitleBtn = doc.el('button');
    svgTitleBtn.append(doc.el('svg').append(doc.el('title', { text: 'Settings' })));
    const titleFallbackBtn = doc.el('button', { attrs: { title: 'More info' } });
    const bareIconBtn = doc.el('button');
    bareIconBtn.append(doc.el('svg'));

    // 4. ShadowRoot aria-labelledby resolves inside its own shadow root
    const shHost = doc.el('div');
    const sr = shHost.attachShadow();
    const shRef = doc.el('span', { id: 'sh-lbl', text: 'Shadow action' });
    const shBtn = doc.el('button', { attrs: { 'aria-labelledby': 'sh-lbl' } });
    sr.append(shRef, shBtn);

    doc.body.append(
      disBtn, ariaHidBtn, presBtn, noneBtn, inertBox,
      hiddenRef, refSvg, emptyRef, lbHiddenBtn, lbSvgBtn, lbOverflowBtn,
      ariaLblBtn, wrapLabel, submitInp, textInp,
      imgAltBtn, ariaHiddenImgBtn, svgTitleBtn, titleFallbackBtn, bareIconBtn, shHost,
    );

    withMockDom(doc, () => {
      const check = (el: unknown, raw = '', disabled = false) =>
        resolveAccessibleNameState(el as HTMLElement, raw, disabled, cache.getStyle);

      expect(check(disBtn, 'Save', true)).toBe('unknown');
      expect(check(ariaHidBtn, 'Save')).toBe('unknown');
      expect(check(presBtn, 'Save')).toBe('unknown');
      expect(check(noneBtn, 'Save')).toBe('unknown');
      expect(check(inertBtn, 'Save')).toBe('unknown');

      expect(check(lbHiddenBtn)).toBe('present');
      expect(check(lbSvgBtn)).toBe('present');
      expect(check(lbOverflowBtn)).toBe('unknown');

      expect(check(ariaLblBtn)).toBe('present');
      expect(check(wrappedBtn)).toBe('present');
      expect(check(submitInp)).toBe('present');
      expect(check(textInp)).toBe('empty');
      expect(check(imgAltBtn)).toBe('present');
      expect(check(ariaHiddenImgBtn)).toBe('empty');
      expect(check(svgTitleBtn)).toBe('present');
      expect(check(titleFallbackBtn)).toBe('present');
      expect(check(bareIconBtn)).toBe('empty');
      expect(check(shBtn)).toBe('present');
    });
  });

  it('returns conservative unknown when aria-labelledby references a deep (>12) or wide (>64 node) empty subtree', () => {
    const doc = new MockDocument();
    const cache = doc.makeCache();

    // 13 nested empty divs exceed MAX_REF_TEXT_DEPTH (12) -> 'unknown'
    const deepRoot = doc.el('div', { id: 'deep-ref' });
    let cur = deepRoot;
    for (let i = 0; i < 14; i++) {
      const next = doc.el('div');
      cur.append(next);
      cur = next;
    }
    const deepBtn = doc.el('button', { attrs: { 'aria-labelledby': 'deep-ref' } });

    // 66 empty spans exceed MAX_REF_TEXT_NODES (64) -> 'unknown'
    const wideRoot = doc.el('div', { id: 'wide-ref' });
    for (let i = 0; i < 66; i++) wideRoot.append(doc.el('span'));
    const wideBtn = doc.el('button', { attrs: { 'aria-labelledby': 'wide-ref' } });

    doc.body.append(deepRoot, deepBtn, wideRoot, wideBtn);

    withMockDom(doc, () => {
      expect(resolveAccessibleNameState(deepBtn as unknown as HTMLElement, '', false, cache.getStyle)).toBe('unknown');
      expect(resolveAccessibleNameState(wideBtn as unknown as HTMLElement, '', false, cache.getStyle)).toBe('unknown');
    });
  });
});
