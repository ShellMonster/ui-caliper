import { describe, expect, it } from 'vitest';
import { createExtractorContext } from '../../../src/adapters/web/extractor/page/context.js';
import type { SampleResult } from '../../../src/adapters/web/extractor/page/sample.js';
import { createFixedOverlayGrouping } from '../../../src/adapters/web/extractor/page/visibility/groups.js';
import { makeRect, MockDocument, MockElement, withMockDom } from './_helpers.js';

function makeSelectSample(doc: MockDocument): SampleResult {
  return {
    select: <T extends Element = HTMLElement>(sel: string, limit: number, root?: Element) => {
      const scope = (root as unknown as MockElement) ?? doc.documentElement;
      return scope.querySelectorAll(sel).slice(0, limit) as unknown as T[];
    },
  } as unknown as SampleResult;
}

describe('visibility/groups: fixed overlay root detection and group ID isolation', () => {
  it('isolates :popover-open, floating dialog, floating menu, bottom cookie banner, and scrim-backed modal', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // 1. Open popover
    const popover = doc.el('div', { id: 'pop-1', pseudos: [':popover-open'], rect: makeRect(100, 100, 200, 120) });
    const popItem = doc.el('button', { text: 'Edit', rect: makeRect(110, 110, 80, 30) });
    popover.append(popItem);

    // 2. Floating dialog
    const dialog = doc.el('div', {
      id: 'dlg-1',
      attrs: { role: 'dialog' },
      rect: makeRect(400, 200, 480, 320),
      style: { position: 'fixed', zIndex: '50', backgroundColor: 'rgb(255, 255, 255)' },
    });
    const dlgBtn = doc.el('button', { text: 'Confirm', rect: makeRect(700, 460, 100, 36) });
    dialog.append(dlgBtn);

    // 3. Floating menu wrapped in position:absolute shell (not inside <nav>/<main>)
    const menuShell = doc.el('div', { style: { position: 'absolute', zIndex: '20' }, rect: makeRect(20, 60, 180, 140) });
    const menu = doc.el('div', { attrs: { role: 'menu' }, rect: makeRect(20, 60, 180, 140) });
    const menuOpt = doc.el('div', { attrs: { role: 'menuitem' }, text: 'Copy', rect: makeRect(24, 68, 172, 32) });
    menu.append(menuOpt);
    menuShell.append(menu);

    // 4. Static listbox inside <main> MUST NOT become a fixed overlay group!
    const main = doc.el('main', { rect: makeRect(0, 0, 1280, 760) });
    const inlineListbox = doc.el('div', { attrs: { role: 'listbox' }, rect: makeRect(40, 240, 220, 120) });
    const inlineOpt = doc.el('div', { attrs: { role: 'option' }, text: 'Static Row', rect: makeRect(44, 244, 212, 32) });
    inlineListbox.append(inlineOpt);
    main.append(inlineListbox);

    // 5. Fixed bottom cookie consent banner (nearBottom, z >= 1, >= 60% width, >= 2 interactive controls, opaque bg)
    const banner = doc.el('div', {
      id: 'cookie-banner',
      rect: makeRect(140, 710, 1000, 76),
      style: { position: 'fixed', zIndex: '20', backgroundColor: 'rgb(15, 23, 42)' },
    });
    const acceptBtn = doc.el('button', { text: 'Accept', rect: makeRect(920, 730, 90, 34) });
    const rejectBtn = doc.el('button', { text: 'Reject', rect: makeRect(1020, 730, 90, 34) });
    banner.append(acceptBtn, rejectBtn);

    // 6. Fullscreen fixed scrim + floating modal panel above it
    const scrim = doc.el('div', {
      rect: makeRect(0, 0, 1280, 800),
      style: { position: 'fixed', zIndex: '100', backgroundColor: 'rgba(0, 0, 0, 0.45)' },
    });
    const scrimPanel = doc.el('div', {
      id: 'scrim-panel',
      rect: makeRect(440, 200, 400, 300),
      style: { position: 'fixed', zIndex: '101', backgroundColor: 'rgb(255, 255, 255)' },
    });
    const scrimBtn = doc.el('button', { text: 'Continue', rect: makeRect(580, 420, 120, 36) });
    scrimPanel.append(scrimBtn);

    doc.body.append(popover, dialog, menuShell, main, banner, scrim, scrimPanel);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const grouping = createFixedOverlayGrouping(ctx, makeSelectSample(doc));

      const popId = grouping.getFixedOverlayGroupId(popItem as unknown as HTMLElement);
      const dlgId = grouping.getFixedOverlayGroupId(dlgBtn as unknown as HTMLElement);
      const menuId = grouping.getFixedOverlayGroupId(menuOpt as unknown as HTMLElement);
      const bannerId = grouping.getFixedOverlayGroupId(acceptBtn as unknown as HTMLElement);
      const scrimId = grouping.getFixedOverlayGroupId(scrimBtn as unknown as HTMLElement);

      expect(popId).toBeDefined();
      expect(dlgId).toBeDefined();
      expect(menuId).toBeDefined();
      expect(bannerId).toBeDefined();
      expect(scrimId).toBeDefined();
      // Every distinct overlay receives a unique group ID; siblings inside the same overlay share one ID
      expect(new Set([popId, dlgId, menuId, bannerId, scrimId]).size).toBe(5);
      expect(grouping.getFixedOverlayGroupId(rejectBtn as unknown as HTMLElement)).toBe(bannerId);
      // Inline listbox inside <main> stays in base flow (undefined)
      expect(grouping.getFixedOverlayGroupId(inlineOpt as unknown as HTMLElement)).toBeUndefined();
    });
  });

  it('bypasses overlay grouping when ctx.hasExplicitRoot is true', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const dialog = doc.el('div', {
      attrs: { role: 'dialog' },
      rect: makeRect(400, 200, 480, 320),
      style: { position: 'fixed', zIndex: '50' },
    });
    const btn = doc.el('button', { text: 'OK', rect: makeRect(420, 220, 80, 32) });
    dialog.append(btn);
    doc.body.append(dialog);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      ctx.hasExplicitRoot = true;
      const grouping = createFixedOverlayGrouping(ctx, makeSelectSample(doc));
      expect(grouping.getFixedOverlayGroupId(btn as unknown as HTMLElement)).toBeUndefined();
    });
  });
});
