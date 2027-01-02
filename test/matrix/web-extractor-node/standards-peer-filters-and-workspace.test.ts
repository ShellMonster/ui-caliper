import { describe, expect, it } from 'vitest';
import {
  collectPeerFilterGroups,
  isBorderedPickerButton,
} from '../../../src/adapters/web/extractor/page/standards/peer-filters.js';
import { collectWorkspaceFacts } from '../../../src/adapters/web/extractor/page/standards/workspace.js';
import { makeRect, makeStyle, MockDocument, MockText, withMockDom } from './_helpers.js';

const BORDER_4 = {
  borderTopWidth: '1px', borderRightWidth: '1px', borderBottomWidth: '1px', borderLeftWidth: '1px',
  borderTopStyle: 'solid', borderRightStyle: 'solid', borderBottomStyle: 'solid', borderLeftStyle: 'solid',
  borderTopColor: 'rgb(203, 213, 225)', borderRightColor: 'rgb(203, 213, 225)',
  borderBottomColor: 'rgb(203, 213, 225)', borderLeftColor: 'rgb(203, 213, 225)',
};

describe('standards/peer-filters: bordered picker buttons and inconsistent peer filter toolbar detection', () => {
  it('distinguishes neutral bordered picker triggers from action buttons (Search/Save/Submit/colored)', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });

    const pickerPopup = doc.el('button', {
      text: 'All Channels',
      attrs: { 'aria-haspopup': 'listbox' },
      rect: makeRect(20, 20, 140, 34),
      style: { ...BORDER_4, backgroundColor: 'rgb(255, 255, 255)' },
    });
    const pickerLeft = doc.el('button', {
      text: 'Region',
      rect: makeRect(170, 20, 120, 34),
      style: { ...BORDER_4, backgroundColor: 'rgb(255, 255, 255)', justifyContent: 'space-between' },
    });
    const searchBtn = doc.el('button', {
      text: 'Search',
      attrs: { 'aria-haspopup': 'listbox' },
      rect: makeRect(300, 20, 120, 34),
      style: { ...BORDER_4, backgroundColor: 'rgb(255, 255, 255)' },
    });
    const saveBtn = doc.el('button', {
      text: 'Save',
      rect: makeRect(430, 20, 120, 34),
      style: { ...BORDER_4, backgroundColor: 'rgb(255, 255, 255)', textAlign: 'left' },
    });
    const coloredBtn = doc.el('button', {
      text: 'Category',
      attrs: { 'aria-haspopup': 'listbox' },
      rect: makeRect(560, 20, 140, 34),
      style: { ...BORDER_4, backgroundColor: 'rgb(37, 99, 235)' },
    });
    doc.body.append(pickerPopup, pickerLeft, searchBtn, saveBtn, coloredBtn);

    withMockDom(doc, () => {
      const cache = doc.makeCache();
      expect(isBorderedPickerButton(pickerPopup as unknown as Element, cache)).toBe(true);
      expect(isBorderedPickerButton(pickerLeft as unknown as Element, cache)).toBe(true);
      expect(isBorderedPickerButton(searchBtn as unknown as Element, cache)).toBe(false);
      expect(isBorderedPickerButton(saveBtn as unknown as Element, cache)).toBe(false);
      expect(isBorderedPickerButton(coloredBtn as unknown as Element, cache)).toBe(false);
    });
  });

  it('detects 4+ unlabeled peer filters mixed with 1 bare label and ignores persistence forms', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });

    // Single-row filter toolbar: 4 unlabeled controls + 1 bare-labeled control + Reset button
    const bar = doc.el('form', { id: 'flt-toolbar', attrs: { method: 'get' }, rect: makeRect(20, 20, 960, 52) });
    const allEls: Element[] = [bar as unknown as Element];
    const filterCtrls: Element[] = [];

    for (let i = 0; i < 4; i++) {
      const inp = doc.el('input', { id: `flt-${i}`, rect: makeRect(24 + i * 130, 28, 120, 32) });
      bar.append(inp);
      allEls.push(inp as unknown as Element);
      filterCtrls.push(inp as unknown as Element);
    }
    const bareLbl = doc.el('label', { id: 'bare-lbl', text: 'Date', attrs: { for: 'flt-4' }, rect: makeRect(550, 34, 44, 20) });
    const flt4 = doc.el('select', { id: 'flt-4', rect: makeRect(600, 28, 120, 32) });
    const resetBtn = doc.el('button', { id: 'flt-reset', text: 'Reset', attrs: { type: 'reset' }, rect: makeRect(740, 28, 72, 32) });
    bar.append(bareLbl, flt4, resetBtn);
    allEls.push(bareLbl as unknown as Element, flt4 as unknown as Element, resetBtn as unknown as Element);
    filterCtrls.push(flt4 as unknown as Element);
    doc.body.append(bar);

    withMockDom(doc, () => {
      const res = collectPeerFilterGroups(allEls, filterCtrls, doc.makeCache(), (el) => `#${el.id}`);
      expect(res.truncated).toBe(false);
      expect(res.groups).toHaveLength(1);
      expect(res.groups[0].containerId).toBe('#flt-toolbar');
      expect(res.groups[0].unlabeledCount).toBe(4);
      expect(res.groups[0].bareLabelCount).toBe(1);
      expect(res.groups[0].bareLabelAtomIds).toEqual(['#bare-lbl']);
    });

    // Persistence form with a "Save" submit button MUST NOT trigger peer filter group!
    const doc2 = new MockDocument({ vw: 1280, vh: 800 });
    const persistForm = doc2.el('form', { id: 'save-form', rect: makeRect(20, 20, 960, 52) });
    const els2: Element[] = [persistForm as unknown as Element];
    const ctrls2: Element[] = [];
    for (let i = 0; i < 4; i++) {
      const inp = doc2.el('input', { id: `pf-${i}`, rect: makeRect(24 + i * 130, 28, 120, 32) });
      persistForm.append(inp);
      els2.push(inp as unknown as Element);
      ctrls2.push(inp as unknown as Element);
    }
    const pLbl = doc2.el('label', { id: 'p-lbl', text: 'Role', attrs: { for: 'pf-4' }, rect: makeRect(550, 34, 44, 20) });
    const pf4 = doc2.el('input', { id: 'pf-4', rect: makeRect(600, 28, 120, 32) });
    const saveBtn = doc2.el('button', { id: 'pf-save', text: 'Save', attrs: { type: 'submit' }, rect: makeRect(740, 28, 80, 32) });
    persistForm.append(pLbl, pf4, saveBtn);
    els2.push(pLbl as unknown as Element, pf4 as unknown as Element, saveBtn as unknown as Element);
    ctrls2.push(pf4 as unknown as Element);
    doc2.body.append(persistForm);

    withMockDom(doc2, () => {
      const res = collectPeerFilterGroups(els2, ctrls2, doc2.makeCache(), (el) => `#${el.id}`);
      expect(res.groups).toHaveLength(0);
    });
  });
});

describe('standards/workspace: sidebar, nav ellipsis, 4+1 KPI orphan grid, surface profile, and dialog ownership', () => {
  it('collects docked sidebar, desktop nav ellipsis with range overflow, 4+1 KPI grid, and dialog-owned form isolation', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });

    // 1. Docked primary sidebar (left=0, width=220, height=780) with 3 links, one ellipsized!
    const sidebar = doc.el('aside', { id: 'primary-nav', rect: makeRect(0, 0, 220, 780) });
    const navA = doc.el('a', { id: 'nav-dash', text: 'Dashboard', attrs: { href: '/dash' }, rect: makeRect(16, 40, 180, 32) });
    const navB = doc.el('a', {
      id: 'nav-long',
      attrs: { href: '/campaigns' },
      rect: makeRect(16, 80, 140, 32),
      style: { whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflowX: 'hidden', paddingLeft: '8px', paddingRight: '8px' },
    });
    navB.clientWidth = 140;
    navB.scrollWidth = 195;
    navB.append(new MockText('Programmatic Campaigns Overview', { clientRects: [makeRect(24, 86, 180, 18)] }));
    const navC = doc.el('a', { id: 'nav-set', text: 'Settings', attrs: { href: '/settings' }, rect: makeRect(16, 120, 180, 32) });
    sidebar.append(navA, navB, navC);

    // Breadcrumb nav MUST be ignored
    const crumb = doc.el('nav', { attrs: { 'aria-label': 'Breadcrumb' }, rect: makeRect(240, 10, 600, 32) });
    crumb.append(doc.el('a', { text: 'Home', attrs: { href: '/' }, rect: makeRect(240, 12, 60, 24) }));

    // 2. Hero H1 + 4+1 uniform KPI grid
    const h1 = doc.el('h1', { text: 'Operations', rect: makeRect(260, 50, 400, 44), style: { fontSize: '36px', textAlign: 'center' } });
    const kpiGrid = doc.el('div', { id: 'kpi-grid', rect: makeRect(260, 110, 960, 220), style: { display: 'grid' } });
    for (let i = 0; i < 5; i++) {
      const col = i < 4 ? i : 0;
      const row = i < 4 ? 0 : 1;
      kpiGrid.append(doc.el('div', {
        id: `kpi-${i}`,
        text: `Metric ${i}: ${100 + i * 25}`,
        rect: makeRect(260 + col * 240, 110 + row * 110, 220, 92),
      }));
    }

    // 3. Visible table rows
    const tbl = doc.el('table', { id: 'main-tbl', rect: makeRect(260, 360, 900, 140) });
    const tbody = doc.el('tbody', { rect: makeRect(260, 360, 900, 140) });
    tbody.append(
      doc.el('tr', { rect: makeRect(260, 360, 900, 40) }),
      doc.el('tr', { rect: makeRect(260, 400, 900, 40) }),
    );
    tbl.append(tbody);

    // 4. Visible edge-docked drawer owning an inner <form> -> inner <form> MUST NOT emit standalone page-form actionBar!
    const drawer = doc.el('div', {
      id: 'right-drawer',
      attrs: { role: 'dialog' },
      rect: makeRect(860, 0, 420, 760),
      style: { backgroundColor: 'rgb(255, 255, 255)' },
    });
    const innerForm = doc.el('form', { id: 'drawer-inner-form', rect: makeRect(880, 60, 380, 660) });
    innerForm.append(
      doc.el('input', { id: 'df-1', rect: makeRect(890, 100, 320, 34) }),
      doc.el('button', { id: 'df-cancel', text: 'Cancel', rect: makeRect(1040, 680, 90, 34), style: BORDER_4 }),
      doc.el('button', { id: 'df-save', text: 'Save', rect: makeRect(1140, 680, 90, 34), style: { backgroundColor: 'rgb(37, 99, 235)' } }),
    );
    drawer.append(innerForm);

    doc.body.append(sidebar, crumb, h1, kpiGrid, tbl, drawer);

    withMockDom(doc, () => {
      const res = collectWorkspaceFacts(doc.body as unknown as Element);
      expect(res.truncated).toBe(false);
      expect(res.hasDockedPrimarySidebar).toBe(true);
      expect(res.measuredTableRowCount).toBe(2);
      expect(res.heroEvidenceScore).toBe(3); // hfs >= 32 (+2) + center (+1)

      expect(res.desktopPrimaryNavEllipsis).toHaveLength(1);
      expect(res.desktopPrimaryNavEllipsis[0].itemAtomId).toBe('#nav-long');
      expect(res.desktopPrimaryNavEllipsis[0].rangeOverflowPx).toBe(56); // 180 - (140 - 16) = 56

      expect(res.kpiGrids).toHaveLength(1);
      expect(res.kpiGrids[0].containerId).toBe('#kpi-grid');
      expect(res.kpiGrids[0].columns).toBe(4);
      expect(res.kpiGrids[0].lastRowItems).toBe(1);

      // Drawer emits ONE actionBar ('drawer'), NOT a duplicate 'page-form' for innerForm!
      expect(res.actionBars).toHaveLength(1);
      expect(res.actionBars[0].containerKind).toBe('drawer');
      expect(res.actionBars[0].containerId).toBe('#right-drawer');
    });
  });

  it('returns clean empty facts on null root and propagates truncation when maxNodes caps tree walk', () => {
    const empty = collectWorkspaceFacts(null);
    expect(empty.nodesVisited).toBe(0);
    expect(empty.truncated).toBe(false);
    expect(empty.actionBars).toEqual([]);

    const doc = new MockDocument();
    for (let i = 0; i < 10; i++) doc.body.append(doc.el('div', { rect: makeRect(0, i * 20, 100, 18) }));
    withMockDom(doc, () => {
      const capped = collectWorkspaceFacts(doc.body as unknown as Element, { maxNodes: 3 });
      expect(capped.truncated).toBe(true);
      expect(capped.nodesVisited).toBe(3);
    });
  });
});
