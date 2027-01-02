import { describe, expect, it } from 'vitest';
import { createExtractorContext } from '../../../src/adapters/web/extractor/page/context.js';
import { createFormProjector } from '../../../src/adapters/web/extractor/page/project/forms.js';
import type { RelationResolvers } from '../../../src/adapters/web/extractor/page/project/relations.js';
import type { CandidateElement } from '../../../src/adapters/web/extractor/page/sample.js';
import type { VisibilityResult } from '../../../src/adapters/web/extractor/page/visibility/cull.js';
import { toBoxRect } from '../../../src/adapters/web/page-shared/realm.js';
import { makeRect, makeStyle, MockDocument, MockElement, withMockDom } from './_helpers.js';

function withFormDom<T>(doc: MockDocument, fn: () => T): T {
  return withMockDom(doc, () => {
    const g = globalThis as Record<string, unknown>;
    const prevDoc = g.Document;
    const prevInp = g.HTMLInputElement;
    const prevTa = g.HTMLTextAreaElement;
    g.Document = MockDocument;
    g.HTMLInputElement = MockElement;
    g.HTMLTextAreaElement = MockElement;
    try {
      return fn();
    } finally {
      g.Document = prevDoc;
      g.HTMLInputElement = prevInp;
      g.HTMLTextAreaElement = prevTa;
    }
  });
}

function makeCand(
  el: MockElement,
  kind: CandidateElement['kind'],
  subKind?: CandidateElement['subKind'],
  extra: Partial<CandidateElement> = {},
): CandidateElement {
  return {
    el: el as unknown as HTMLElement,
    kind,
    subKind,
    rect: toBoxRect(el.rect),
    ...extra,
  } as CandidateElement;
}

function makeRelations(
  formFields: Array<[MockElement, CandidateElement[]]> = [],
  parentFields: Array<[MockElement, CandidateElement[]]> = [],
): RelationResolvers {
  return {
    fieldCandidatesByForm: new Map(formFields.map(([k, v]) => [k as unknown as Element, v])),
    fieldCandidatesByParent: new Map(parentFields.map(([k, v]) => [k as unknown as Element, v])),
  } as unknown as RelationResolvers;
}

describe('project/forms: clipped focus, embedded pill/stepper controls, seam swap exemptions, and label association', () => {
  it('detects clipped focus rings across all 4 edges within 4 ancestor hops and exempts listbox/menu descendants', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(17, 24, 39)' });

    const topClip = doc.el('div', { rect: makeRect(20, 20, 240, 40), style: { overflowY: 'hidden' } });
    const topBtn = doc.el('button', { id: 'f-top', text: 'Top', rect: makeRect(30, 21, 100, 34) }); // padTop = 1 <= 1.5
    topClip.append(topBtn);

    const botClip = doc.el('div', { rect: makeRect(20, 80, 240, 40), style: { overflowY: 'clip' } });
    const botBtn = doc.el('button', { id: 'f-bot', text: 'Bot', rect: makeRect(30, 85, 100, 34) }); // padBottom = 1 <= 1.5
    botClip.append(botBtn);

    const leftClip = doc.el('div', { rect: makeRect(20, 140, 108, 60), style: { overflowX: 'hidden' } });
    const leftBtn = doc.el('button', { id: 'f-left', text: 'Left', rect: makeRect(21, 150, 100, 34) }); // padLeft = 1, pr.w < w+16
    leftClip.append(leftBtn);

    const rightClip = doc.el('div', { rect: makeRect(20, 220, 108, 60), style: { overflowX: 'clip' } });
    const rightBtn = doc.el('button', { id: 'f-right', text: 'Right', rect: makeRect(27, 230, 100, 34) }); // padRight = 1
    rightClip.append(rightBtn);

    const menuBox = doc.el('div', { attrs: { role: 'menu' }, rect: makeRect(20, 300, 108, 40), style: { overflowY: 'hidden' } });
    const menuBtn = doc.el('button', { id: 'f-menu', text: 'Item', rect: makeRect(21, 301, 100, 34) });
    menuBox.append(menuBtn);

    const roomyClip = doc.el('div', { rect: makeRect(20, 360, 240, 80), style: { overflowY: 'hidden' } });
    const roomyBtn = doc.el('button', { id: 'f-roomy', text: 'Roomy', rect: makeRect(30, 361, 100, 34) }); // pr.h=80 >= 50
    roomyClip.append(roomyBtn);

    doc.body.append(topClip, botClip, leftClip, rightClip, menuBox, roomyClip);

    withFormDom(doc, () => {
      const ctx = createExtractorContext();
      const vis = { candidateElements: [], elToAtomId: new WeakMap() } as unknown as VisibilityResult;
      const proj = createFormProjector(ctx, vis, makeRelations());

      expect(proj.detectClippedFocus(topBtn as unknown as HTMLElement, toBoxRect(topBtn.rect))?.edge).toBe('top');
      expect(proj.detectClippedFocus(botBtn as unknown as HTMLElement, toBoxRect(botBtn.rect))?.edge).toBe('bottom');
      expect(proj.detectClippedFocus(leftBtn as unknown as HTMLElement, toBoxRect(leftBtn.rect))?.edge).toBe('left');
      expect(proj.detectClippedFocus(rightBtn as unknown as HTMLElement, toBoxRect(rightBtn.rect))?.edge).toBe('right');
      expect(proj.detectClippedFocus(menuBtn as unknown as HTMLElement, toBoxRect(menuBtn.rect))).toBeUndefined();
      expect(proj.detectClippedFocus(roomyBtn as unknown as HTMLElement, toBoxRect(roomyBtn.rect))).toBeUndefined();
    });
  });

  it('links embedded pill close/stepper buttons, horizontal/vertical seam swap controls, and label associations', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(17, 24, 39)' });

    // 1. Wide pill host with embedded trailing close button ("×") and stepper ("›")
    const pillWrap = doc.el('div', { rect: makeRect(20, 20, 220, 36) });
    const pillHost = doc.el('button', { id: 'pill-host', text: 'Status: Active', rect: makeRect(20, 20, 180, 36) });
    const closeBtn = doc.el('button', { id: 'pill-close', text: '×', attrs: { 'aria-label': 'Remove filter' }, rect: makeRect(174, 24, 24, 24) });
    pillWrap.append(pillHost, closeBtn);

    // 2. Horizontal seam swap button sitting between Origin and Destination inputs
    const swapForm = doc.el('form', { rect: makeRect(20, 80, 500, 120) });
    const fieldA = doc.el('input', { id: 'orig', rect: makeRect(20, 80, 180, 40) });
    const fieldB = doc.el('input', { id: 'dest', rect: makeRect(210, 80, 180, 40) }); // seam at x=205, gap=10
    const swapBtn = doc.el('button', { id: 'swap-h', text: '⇄', rect: makeRect(190, 84, 32, 32) });
    swapForm.append(fieldA, fieldB, swapBtn);

    // 3. Label associated via `for` id AND floating top-border label without `for`
    const fieldWrap = doc.el('div', { rect: makeRect(20, 220, 300, 120) });
    const lblFor = doc.el('label', { id: 'lbl-for', text: 'Email', attrs: { for: 'email-inp' }, rect: makeRect(20, 220, 80, 20) });
    const emailInp = doc.el('input', { id: 'email-inp', rect: makeRect(20, 244, 240, 36) });
    const floatLbl = doc.el('label', { id: 'lbl-float', text: 'City', rect: makeRect(28, 294, 48, 16) });
    const cityInp = doc.el('input', { id: 'city-inp', rect: makeRect(20, 300, 240, 40) }); // overlaps top border [300..310]
    fieldWrap.append(lblFor, emailInp, floatLbl, cityInp);

    doc.body.append(pillWrap, swapForm, fieldWrap);

    withFormDom(doc, () => {
      const ctx = createExtractorContext();
      const cands: CandidateElement[] = [
        makeCand(pillHost, 'control', 'pill'),
        makeCand(closeBtn, 'control', 'button', { controlTag: 'icon-button' }),
        makeCand(fieldA, 'control', 'field'),
        makeCand(fieldB, 'control', 'field'),
        makeCand(swapBtn, 'control', 'button', { controlTag: 'icon-button', isCircularControl: true }),
        makeCand(lblFor, 'heading', 'label'),
        makeCand(emailInp, 'control', 'field'),
        makeCand(floatLbl, 'heading', 'label'),
        makeCand(cityInp, 'control', 'field'),
      ];
      const elToAtomId = new WeakMap<HTMLElement, string>();
      cands.forEach((c, idx) => elToAtomId.set(c.el, `A-${idx + 1}`));
      const vis = { candidateElements: cands, elToAtomId } as unknown as VisibilityResult;
      const proj = createFormProjector(ctx, vis, makeRelations());

      expect(proj.embeddedInControlIdByEl.get(closeBtn as unknown as HTMLElement)).toBe('A-1');
      expect(proj.hasEmbeddedCloseBtnSet.has(pillHost as unknown as HTMLElement)).toBe(true);
      expect(proj.compoundExemptIdsByEl.get(swapBtn as unknown as HTMLElement)).toEqual(['A-3', 'A-4']);
      expect(proj.associatedControlIdByEl.get(lblFor as unknown as HTMLElement)).toBe('A-7');
      expect(proj.associatedControlIdByEl.get(floatLbl as unknown as HTMLElement)).toBe('A-9');
    });
  });

  it('resolves placeholder state across empty inputs, data-placeholder, combobox muted text, and search triggers', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(17, 24, 39)' });

    const emptyInp = doc.el('input', { attrs: { placeholder: 'Enter email' }, rect: makeRect(20, 20, 200, 36) });
    const filledInp = doc.el('input', { attrs: { placeholder: 'Enter email' }, rect: makeRect(20, 70, 200, 36) });
    (filledInp as unknown as { value: string }).value = 'alice@example.com';

    const dataPhWrap = doc.el('div', { attrs: { 'data-placeholder': 'true' }, rect: makeRect(20, 120, 200, 36) });
    const mutedCombo = doc.el('div', {
      attrs: { role: 'combobox' },
      rect: makeRect(20, 170, 220, 36),
      style: { backgroundColor: 'rgb(255, 255, 255)' },
    });
    mutedCombo.append(doc.el('span', { text: 'Select region', rect: makeRect(30, 178, 120, 20), style: { color: 'rgb(175, 175, 175)' } }));

    // Search bar button trigger with muted gray text (contrast ~3.1 on white, chroma 0)
    const searchBtn = doc.el('button', {
      text: 'Search docs...',
      rect: makeRect(20, 220, 240, 36),
      style: { backgroundColor: 'rgb(248, 250, 252)', color: 'rgb(148, 148, 148)' },
    });
    // High-contrast vibrant primary button must NOT be exempted as placeholder
    const ctaBtn = doc.el('button', {
      text: 'Search now',
      rect: makeRect(20, 270, 160, 36),
      style: { backgroundColor: 'rgb(37, 99, 235)', color: 'rgb(255, 255, 255)' },
    });

    doc.body.append(emptyInp, filledInp, dataPhWrap, mutedCombo, searchBtn, ctaBtn);

    withFormDom(doc, () => {
      const ctx = createExtractorContext();
      const vis = { candidateElements: [], elToAtomId: new WeakMap() } as unknown as VisibilityResult;
      const proj = createFormProjector(ctx, vis, makeRelations());

      expect(proj.resolvePlaceholderState(makeCand(emptyInp, 'control', 'field'), ctx.getStyle(emptyInp as unknown as Element), '', undefined, () => false)).toBe(true);
      expect(proj.resolvePlaceholderState(makeCand(filledInp, 'control', 'field'), ctx.getStyle(filledInp as unknown as Element), '', undefined, () => false)).toBeUndefined();
      expect(proj.resolvePlaceholderState(makeCand(dataPhWrap, 'control', 'field'), ctx.getStyle(dataPhWrap as unknown as Element), '', undefined, () => false)).toBe(true);
      expect(proj.resolvePlaceholderState(makeCand(mutedCombo, 'control', 'field'), ctx.getStyle(mutedCombo as unknown as Element), 'Select region', true, () => false)).toBe(true);
      expect(proj.resolvePlaceholderState(makeCand(searchBtn, 'control', 'button', { hasDistinctSurface: true }), ctx.getStyle(searchBtn as unknown as Element), 'Search docs...', true, () => true)).toBe(true);
      expect(proj.resolvePlaceholderState(makeCand(ctaBtn, 'control', 'button', { hasDistinctSurface: true }), ctx.getStyle(ctaBtn as unknown as Element), 'Search now', false, () => false)).toBeUndefined();
    });
  });

  it('resolves disabled wrapper state (pruning hidden disabled inputs) and embedded-in-field icon buttons', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(17, 24, 39)' });

    // Wrapper with 1 visible disabled input + 1 hidden enabled input => disabled = true
    const allDisWrap = doc.el('div', { rect: makeRect(20, 20, 200, 36) });
    allDisWrap.append(
      doc.el('input', { attrs: { disabled: '' }, rect: makeRect(24, 24, 180, 28) }),
      doc.el('input', { rect: makeRect(0, 0, 0, 0), style: { display: 'none' } }),
    );
    // Wrapper with 1 disabled + 1 enabled visible input => NOT disabled!
    const mixedWrap = doc.el('div', { rect: makeRect(20, 70, 200, 36) });
    mixedWrap.append(
      doc.el('input', { attrs: { disabled: '' }, rect: makeRect(24, 74, 80, 28) }),
      doc.el('input', { rect: makeRect(110, 74, 80, 28) }),
    );
    // pointer-events: none + effective opacity <= 0.6 => disabled = true
    const fadeParent = doc.el('div', { style: { opacity: '0.5' } });
    const peBtn = doc.el('button', { text: 'Locked', rect: makeRect(20, 120, 100, 36), style: { pointerEvents: 'none' } });
    fadeParent.append(peBtn);

    // Embedded clear button inside right padding of search input
    const searchForm = doc.el('form', { rect: makeRect(20, 180, 320, 44) });
    const searchInput = doc.el('input', {
      id: 'q-inp',
      rect: makeRect(20, 180, 260, 40),
      style: { paddingRight: '36px' },
    });
    const clearBtn = doc.el('button', { id: 'q-clr', text: '×', rect: makeRect(250, 188, 24, 24) });
    searchForm.append(searchInput, clearBtn);

    doc.body.append(allDisWrap, mixedWrap, fadeParent, searchForm);

    withFormDom(doc, () => {
      const ctx = createExtractorContext();
      const inpCand = makeCand(searchInput, 'control', 'field');
      const clrCand = makeCand(clearBtn, 'control', 'button', { controlTag: 'icon-button' });
      const elToAtomId = new WeakMap<HTMLElement, string>([[searchInput as unknown as HTMLElement, 'A-field']]);
      const vis = { candidateElements: [inpCand, clrCand], elToAtomId } as unknown as VisibilityResult;
      const proj = createFormProjector(
        ctx,
        vis,
        makeRelations([[searchForm, [inpCand]]], [[searchForm, [inpCand]]]),
      );

      expect(proj.resolveDisabledState(makeCand(allDisWrap, 'control', 'field'), ctx.getStyle(allDisWrap as unknown as Element))).toBe(true);
      expect(proj.resolveDisabledState(makeCand(mixedWrap, 'control', 'field'), ctx.getStyle(mixedWrap as unknown as Element))).toBeUndefined();
      expect(proj.resolveDisabledState(makeCand(peBtn, 'control', 'button'), ctx.getStyle(peBtn as unknown as Element))).toBe(true);
      expect(proj.resolveEmbeddedInFieldId(clrCand, '×')).toBe('A-field');
    });
  });
});
