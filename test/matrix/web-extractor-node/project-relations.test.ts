import { describe, expect, it } from 'vitest';
import { createExtractorContext } from '../../../src/adapters/web/extractor/page/context.js';
import { createRelationResolvers } from '../../../src/adapters/web/extractor/page/project/relations.js';
import type { CandidateElement, SampleResult } from '../../../src/adapters/web/extractor/page/sample.js';
import type { VisibilityResult } from '../../../src/adapters/web/extractor/page/visibility/cull.js';
import { toBoxRect } from '../../../src/adapters/web/page-shared/realm.js';
import { makeRect, MockDocument, MockElement, MockText, withMockDom } from './_helpers.js';

function makeCand(
  el: MockElement,
  kind: CandidateElement['kind'],
  subKind?: CandidateElement['subKind'],
): CandidateElement {
  return {
    el: el as unknown as HTMLElement,
    kind,
    subKind,
    rect: toBoxRect(el.rect),
  } as CandidateElement;
}

describe('project/relations: regions, control/column/form groups, table cells, wrap axes, and docked side panels', () => {
  it('resolves regionId (tr/section/root), controlGroupId (skipping display:contents), columnGroupId, and formId collision fallback', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // Region & controlGroupId skipping display:contents wrapper
    const sec = doc.el('section', { rect: makeRect(20, 20, 400, 300) });
    const grpUl = doc.el('ul', { rect: makeRect(20, 20, 300, 44) });
    const contentsWrap = doc.el('div', { style: { display: 'contents' } });
    const btnA = doc.el('button', { id: 'b-a', text: 'A', rect: makeRect(24, 24, 60, 32) });
    const btnB = doc.el('button', { id: 'b-b', text: 'B', rect: makeRect(92, 24, 60, 32) });
    contentsWrap.append(btnA);
    grpUl.append(contentsWrap, btnB);
    sec.append(grpUl);

    // Side-by-side tall grid columns (>=160x160, vOv>=80, hOv<=8) produce distinct columnGroupIds
    const grid = doc.el('div', { rect: makeRect(20, 340, 800, 300), style: { display: 'grid' } });
    const col1 = doc.el('div', { rect: makeRect(20, 340, 380, 260) });
    const col2 = doc.el('div', { rect: makeRect(420, 340, 380, 260) });
    const colBtn1 = doc.el('button', { text: 'Col1', rect: makeRect(40, 360, 80, 32) });
    const colBtn2 = doc.el('button', { text: 'Col2', rect: makeRect(440, 360, 80, 32) });
    col1.append(colBtn1);
    col2.append(colBtn2);
    grid.append(col1, col2);

    // Form semantic IDs: unique id, >64 char hashed id, and colliding name fallback to ephemeral form-N
    const uniqForm = doc.el('form', { id: 'checkout-form' });
    const fBtn1 = doc.el('button', { text: 'Pay', rect: makeRect(20, 660, 80, 32) });
    uniqForm.append(fBtn1);

    const longId = 'f'.repeat(80);
    const longForm = doc.el('form', { id: longId });
    const fBtnLong = doc.el('button', { text: 'Long', rect: makeRect(120, 660, 80, 32) });
    longForm.append(fBtnLong);

    const dupFormA = doc.el('form', { attrs: { name: 'shared-name' } });
    const fBtnDupA = doc.el('button', { text: 'DupA', rect: makeRect(220, 660, 80, 32) });
    dupFormA.append(fBtnDupA);
    const dupFormB = doc.el('form', { attrs: { name: 'shared-name' } });
    const fBtnDupB = doc.el('button', { text: 'DupB', rect: makeRect(320, 660, 80, 32) });
    dupFormB.append(fBtnDupB);

    doc.body.append(sec, grid, uniqForm, longForm, dupFormA, dupFormB);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const cands = [btnA, btnB, colBtn1, colBtn2, fBtn1, fBtnLong, fBtnDupA, fBtnDupB].map((el) =>
        makeCand(el, 'control', 'button'),
      );
      const sample = { navLists: new Map(), navItemSelector: 'li' } as unknown as SampleResult;
      const vis = { candidateElements: cands, elToAtomId: new WeakMap() } as unknown as VisibilityResult;
      const rel = createRelationResolvers(ctx, sample, vis);

      expect(rel.getRegionId(btnA as unknown as HTMLElement)).toBe(rel.getRegionId(btnB as unknown as HTMLElement));
      expect(rel.getControlGroupId(btnA as unknown as HTMLElement)).toBe(rel.getControlGroupId(btnB as unknown as HTMLElement));
      const c1 = rel.getColumnGroupId(colBtn1 as unknown as HTMLElement);
      const c2 = rel.getColumnGroupId(colBtn2 as unknown as HTMLElement);
      expect(c1).toBeDefined();
      expect(c2).toBeDefined();
      expect(c1).not.toBe(c2);

      expect(rel.getFormId(fBtn1 as unknown as HTMLElement)).toBe('form#checkout-form');
      const longFormId = rel.getFormId(fBtnLong as unknown as HTMLElement)!;
      expect(longFormId.startsWith(`form#${'f'.repeat(32)}#`)).toBe(true);
      expect(rel.getFormId(fBtnDupA as unknown as HTMLElement)).toBe('form-1');
      expect(rel.getFormId(fBtnDupB as unknown as HTMLElement)).toBe('form-2');
    });
  });

  it('resolves ancestors/scroll wrappers, page headers, sticky & vertically stacked table cells, wrapAxis, cards, and docked side tabs', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // 1. Page header (top<=24, height<=96) with horizontal scrolling nav-link
    const header = doc.el('header', { rect: makeRect(0, 0, 1280, 64) });
    const navScroll = doc.el('nav', { rect: makeRect(20, 12, 600, 40), style: { overflowX: 'auto' } });
    const navLink = doc.el('a', { text: 'Overview', attrs: { href: '/home' }, rect: makeRect(30, 18, 80, 28) });
    navScroll.append(navLink);
    header.append(navScroll);

    // 2. Sticky table body cell with text vertically stacked above button
    const table = doc.el('table', { rect: makeRect(20, 100, 600, 80) });
    const tr = doc.el('tr', { rect: makeRect(20, 100, 600, 60) });
    const td = doc.el('td', {
      rect: makeRect(20, 100, 160, 60),
      style: { position: 'sticky', left: '0px' },
    });
    const tdCaption = doc.el('span', { rect: makeRect(28, 104, 100, 16) });
    tdCaption.append(new MockText('Primary row', { clientRects: [makeRect(28, 104, 100, 16)] }));
    const tdBtn = doc.el('button', { text: 'Edit', rect: makeRect(28, 126, 64, 26) });
    td.append(tdCaption, tdBtn);
    tr.append(td);
    table.append(tr);

    // 3. Flex-wrap horizontal row (wrapAxis='vertical') vs vertical-rl flex row (wrapAxis='horizontal')
    const flexRowWrap = doc.el('div', {
      rect: makeRect(20, 200, 600, 80),
      style: { display: 'flex', flexWrap: 'wrap', flexDirection: 'row', writingMode: 'horizontal-tb' },
    });
    const wrapBtnV = doc.el('button', { text: 'Tag1', rect: makeRect(24, 204, 70, 32) });
    flexRowWrap.append(wrapBtnV);

    const flexVertWriting = doc.el('div', {
      rect: makeRect(20, 300, 200, 200),
      style: { display: 'flex', flexWrap: 'wrap', flexDirection: 'row', writingMode: 'vertical-rl' },
    });
    const wrapBtnH = doc.el('button', { text: 'Tag2', rect: makeRect(24, 304, 32, 70) });
    flexVertWriting.append(wrapBtnH);

    // 4. Card inside single-child wrapper -> siblingContainerId climbs up to multi-child parent
    const cardGrid = doc.el('div', { rect: makeRect(20, 520, 600, 120) });
    const cardSlot1 = doc.el('div', { rect: makeRect(20, 520, 280, 100) });
    const card1 = doc.el('div', { rect: makeRect(20, 520, 280, 100) });
    cardSlot1.append(card1);
    const cardSlot2 = doc.el('div', { rect: makeRect(320, 520, 280, 100) });
    cardGrid.append(cardSlot1, cardSlot2);

    // 5. Docked left sidebar (<aside> flush left, height >= 55% vh) + fixed right-edge tab
    const aside = doc.el('aside', { rect: makeRect(0, 64, 240, 700), style: { overflowY: 'auto' } });
    const sideItem = doc.el('button', {
      text: 'Dashboard',
      rect: makeRect(0, 100, 240, 40),
      style: { paddingLeft: '16px' },
    });
    aside.append(sideItem);

    const edgeTab = doc.el('button', {
      text: 'Help',
      rect: makeRect(1240, 340, 40, 80),
      style: { position: 'fixed', paddingRight: '10px' },
    });

    doc.body.append(header, table, flexRowWrap, flexVertWriting, cardGrid, aside, edgeTab);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const navCand = makeCand(navLink, 'control', 'nav-link');
      const tdCand = makeCand(tdBtn, 'control', 'button');
      const cardCand = makeCand(card1, 'card');
      const sideCand = makeCand(sideItem, 'control', 'button');
      const edgeCand = makeCand(edgeTab, 'control', 'button');
      const elToAtomId = new WeakMap<HTMLElement, string>([[header as unknown as HTMLElement, 'A-hdr']]);
      const sample = { navLists: new Map(), navItemSelector: 'li' } as unknown as SampleResult;
      const vis = { candidateElements: [navCand, tdCand, cardCand, sideCand, edgeCand], elToAtomId } as unknown as VisibilityResult;
      const rel = createRelationResolvers(ctx, sample, vis);

      const navAnc = rel.resolveAncestors(navCand);
      expect(navAnc.ancestorAtomIds).toEqual(['A-hdr']);
      expect(navAnc.insideScrollWrapper).toBe(true);
      expect(rel.resolvePageHeader(navLink as unknown as HTMLElement).inPageHeader).toBe(true);

      const cellInfo = rel.resolveTableCellMembership(tdCand, []);
      expect(cellInfo.inTableCell).toBe(true);
      expect(cellInfo.inTableBodyCell).toBe(true);
      expect(cellInfo.inStickyTableCell).toBe(true);
      expect(cellInfo.isVerticallyStackedInCell).toBe(true);
      expect(cellInfo.tableCellId).toBe('cell-1');

      expect(rel.resolveWrapAxis(makeCand(wrapBtnV, 'control', 'button'), ctx.getStyle(wrapBtnV as unknown as Element))).toBe('vertical');
      expect(rel.resolveWrapAxis(makeCand(wrapBtnH, 'control', 'button'), ctx.getStyle(wrapBtnH as unknown as Element))).toBe('horizontal');

      const cardParents = rel.resolveCardParentIds(cardCand);
      expect(cardParents.directParentId).toBeDefined();
      expect(cardParents.siblingContainerId).toBeDefined();
      expect(cardParents.siblingContainerId).not.toBe(cardParents.directParentId);

      const sideDock = rel.resolveDockedSideAndEdgeTab(sideCand, ctx.getStyle(sideItem as unknown as Element), false);
      expect(sideDock.inDockedSidePanel).toBe(true);
      const edgeDock = rel.resolveDockedSideAndEdgeTab(edgeCand, ctx.getStyle(edgeTab as unknown as Element), false);
      expect(edgeDock.isSideFixedEdgeTab).toBe(true);
    });
  });
});
