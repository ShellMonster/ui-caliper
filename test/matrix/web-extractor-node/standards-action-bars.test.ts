import { describe, expect, it } from 'vitest';
import {
  extractActionBarsFromContainer,
  isRadioOrCheckboxControl,
  isSrOnlyBox,
  isVisibleBox,
  parseCssPseudoText,
} from '../../../src/adapters/web/extractor/page/standards/action-bars.js';
import { makeRect, makeStyle, MockDocument, MockElement, withMockDom } from './_helpers.js';

const BORDER_4 = {
  borderTopWidth: '1px', borderRightWidth: '1px', borderBottomWidth: '1px', borderLeftWidth: '1px',
  borderTopStyle: 'solid', borderRightStyle: 'solid', borderBottomStyle: 'solid', borderLeftStyle: 'solid',
  borderTopColor: 'rgb(203, 213, 225)', borderRightColor: 'rgb(203, 213, 225)',
  borderBottomColor: 'rgb(203, 213, 225)', borderLeftColor: 'rgb(203, 213, 225)',
};

function allDesc(root: MockElement): Element[] {
  const out: Element[] = [];
  const walk = (el: MockElement) => {
    for (const c of el.children) {
      out.push(c as unknown as Element);
      walk(c);
    }
  };
  walk(root);
  return out;
}

describe('standards/action-bars: helpers (isSrOnlyBox, isRadioOrCheckboxControl, parseCssPseudoText)', () => {
  it('checks sr-only box dimensions, radio/checkbox tags & roles, and CSS pseudo-element text parsing', () => {
    expect(isSrOnlyBox(makeRect(0, 0, 2, 2), makeStyle())).toBe(true);
    expect(isSrOnlyBox(makeRect(0, 0, 3, 2), makeStyle())).toBe(false);
    expect(isSrOnlyBox(makeRect(0, 0, 4, 20), makeStyle({ position: 'absolute', overflow: 'hidden' }))).toBe(true);
    expect(isSrOnlyBox(makeRect(0, 0, 5, 20), makeStyle({ position: 'absolute', overflow: 'hidden' }))).toBe(false);
    expect(isVisibleBox(makeRect(0, 0, 20, 20), makeStyle())).toBe(true);

    const doc = new MockDocument();
    expect(isRadioOrCheckboxControl(null)).toBe(false);
    expect(isRadioOrCheckboxControl(doc.el('input', { attrs: { type: 'checkbox' } }) as unknown as Element)).toBe(true);
    expect(isRadioOrCheckboxControl(doc.el('input', { attrs: { type: 'radio' } }) as unknown as Element)).toBe(true);
    expect(isRadioOrCheckboxControl(doc.el('input', { attrs: { type: 'text' } }) as unknown as Element)).toBe(false);
    expect(isRadioOrCheckboxControl(doc.el('div', { attrs: { role: 'checkbox' } }) as unknown as Element)).toBe(true);
    expect(isRadioOrCheckboxControl(doc.el('div', { attrs: { role: 'radio' } }) as unknown as Element)).toBe(true);

    expect(parseCssPseudoText(undefined)).toBe('');
    expect(parseCssPseudoText('none')).toBe('');
    expect(parseCssPseudoText('normal')).toBe('');
    expect(parseCssPseudoText('""')).toBe('');
    expect(parseCssPseudoText('":"')).toBe(':');
    expect(parseCssPseudoText('"：" / "colon"')).toBe('：');
    expect(parseCssPseudoText('\'a\' "b\\"c"')).toBe('ab"c');
  });
});

describe('standards/action-bars: zones, physical/logical slots, primary visual tiers, and RTL parity', () => {
  it('classifies drawer-form sticky-footer-right with primary visual tier hierarchy and RTL mirroring', () => {
    const runDrawer = (dir: 'ltr' | 'rtl') => {
      const doc = new MockDocument({ vw: 1280, vh: 800 });
      doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });
      const drawer = doc.el('div', {
        id: 'edit-drawer',
        attrs: { role: 'dialog' },
        rect: makeRect(780, 0, 500, 760),
        style: { backgroundColor: 'rgb(255, 255, 255)', direction: dir },
      });
      // Corner close button <= 40x40 near top must be ignored
      const closeBtn = doc.el('button', { id: 'close-x', text: '×', rect: makeRect(1230, 12, 32, 32) });
      const field = doc.el('input', { id: 'name-inp', rect: makeRect(804, 120, 420, 36) });
      const footer = doc.el('div', {
        rect: makeRect(780, 690, 500, 70),
        style: { position: 'sticky', bottom: '0px', borderTopWidth: '1px', borderTopStyle: 'solid' },
      });
      const cancelBtn = doc.el('button', {
        id: 'btn-cancel', text: 'Cancel', rect: makeRect(1040, 706, 96, 36),
        style: { ...BORDER_4, backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(17, 24, 39)' },
      });
      const saveBtn = doc.el('button', {
        id: 'btn-save', text: 'Save', rect: makeRect(1148, 706, 108, 36),
        style: { backgroundColor: 'rgb(37, 99, 235)', color: 'rgb(255, 255, 255)' },
      });
      footer.append(cancelBtn, saveBtn);
      drawer.append(closeBtn, field, footer);
      doc.body.append(drawer);

      return withMockDom(doc, () =>
        extractActionBarsFromContainer(
          drawer as unknown as Element,
          'drawer',
          allDesc(drawer),
          doc.makeCache(),
          (el) => `#${el.id || el.tagName.toLowerCase()}`,
          () => ['scope:drawer'],
        ),
      );
    };

    const ltr = runDrawer('ltr');
    expect(ltr).not.toBeNull();
    expect(ltr!.archetype).toBe('drawer-form');
    expect(ltr!.physicalSlot).toBe('sticky-footer-right');
    expect(ltr!.primaryPhysicalSide).toBe('right');
    expect(ltr!.primaryLogicalSide).toBe('end');
    expect(ltr!.gapPx).toBe(12);
    expect(ltr!.buttonCount).toBe(2);
    expect(ltr!.scopeTokens).toEqual(['scope:drawer']);

    const rtl = runDrawer('rtl');
    expect(rtl).not.toBeNull();
    expect(rtl!.direction).toBe('rtl');
    expect(rtl!.primaryPhysicalSide).toBe('right');
    expect(rtl!.primaryLogicalSide).toBe('start');
  });

  it('classifies picker-drawer (table + filter bar <= 3 fields), detail-drawer, modal-confirm, and modal-form', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });

    // 1. Picker drawer with filter bar (2 non-search fields above table with selection checkbox)
    const picker = doc.el('div', { id: 'picker-drawer', rect: makeRect(700, 0, 560, 760), style: { backgroundColor: 'rgb(255,255,255)' } });
    const filterA = doc.el('input', { id: 'flt-a', rect: makeRect(720, 80, 140, 32) });
    const filterB = doc.el('select', { id: 'flt-b', rect: makeRect(880, 80, 140, 32) });
    const tbl = doc.el('table', { id: 'pick-tbl', rect: makeRect(720, 130, 520, 400) });
    const td = doc.el('td', { rect: makeRect(720, 170, 40, 36) });
    const chk = doc.el('input', { attrs: { type: 'checkbox' }, rect: makeRect(728, 180, 16, 16) });
    const rowBtn = doc.el('button', { id: 'row-btn', text: 'Inspect', rect: makeRect(1100, 174, 80, 28) });
    td.append(chk, rowBtn);
    tbl.append(doc.el('tr', { rect: makeRect(720, 170, 520, 36) }).append(td));
    const foot = doc.el('div', { rect: makeRect(700, 700, 560, 60), style: { borderTopWidth: '1px', borderTopStyle: 'solid' } });
    foot.append(
      doc.el('button', { id: 'p-cancel', text: 'Cancel', rect: makeRect(720, 712, 90, 36), style: BORDER_4 }),
      doc.el('button', { id: 'p-ok', text: 'Apply', rect: makeRect(1150, 712, 90, 36), style: { backgroundColor: 'rgb(37, 99, 235)' } }),
    );
    picker.append(filterA, filterB, tbl, foot);

    // 2. Detail drawer (readonly non-combobox field => 0 editable fields => detail-drawer)
    const detail = doc.el('div', { id: 'detail-drawer', rect: makeRect(700, 0, 560, 760), style: { backgroundColor: 'rgb(255,255,255)' } });
    const roInp = doc.el('input', { attrs: { readonly: '' }, rect: makeRect(720, 100, 200, 32) });
    const hdrBtnA = doc.el('button', { id: 'd-edit', text: 'Edit', rect: makeRect(1020, 20, 90, 32), style: BORDER_4 });
    const hdrBtnB = doc.el('button', { id: 'd-close', text: 'Done', rect: makeRect(1122, 20, 90, 32), style: { backgroundColor: 'rgb(37, 99, 235)' } });
    detail.append(roInp, hdrBtnA, hdrBtnB);

    // 3. Alertdialog modal-confirm with centered 50/50 stretch buttons
    const alertModal = doc.el('div', {
      id: 'confirm-modal',
      attrs: { role: 'alertdialog' },
      rect: makeRect(400, 200, 440, 220),
      style: { backgroundColor: 'rgb(255,255,255)', paddingLeft: '20px', paddingRight: '20px' },
    });
    const stL = doc.el('button', { id: 'm-no', text: 'Cancel', rect: makeRect(420, 364, 190, 36), style: BORDER_4 });
    const stR = doc.el('button', { id: 'm-yes', text: 'Delete', rect: makeRect(630, 364, 190, 36), style: { backgroundColor: 'rgb(220, 38, 38)' } });
    alertModal.append(stL, stR);

    // 4. Modal form with readonly combobox (stays editable!) + centered action buttons
    const modalForm = doc.el('div', {
      id: 'modal-form',
      attrs: { role: 'dialog' },
      rect: makeRect(380, 180, 500, 300),
      style: { backgroundColor: 'rgb(255,255,255)' },
    });
    const comboWrap = doc.el('div', { rect: makeRect(400, 240, 240, 36) });
    const comboRo = doc.el('input', { attrs: { role: 'combobox', readonly: '' }, rect: makeRect(400, 240, 1, 1) });
    comboWrap.append(comboRo);
    const mfCancel = doc.el('button', { id: 'mf-c', text: 'Back', rect: makeRect(530, 430, 90, 36), style: { backgroundColor: 'rgb(239, 246, 255)' } });
    const mfSave = doc.el('button', { id: 'mf-s', text: 'Next', attrs: { type: 'submit' }, rect: makeRect(630, 430, 90, 36), style: { backgroundColor: 'rgb(239, 246, 255)' } });
    modalForm.append(comboWrap, mfCancel, mfSave);

    doc.body.append(picker, detail, alertModal, modalForm);

    withMockDom(doc, () => {
      const cache = doc.makeCache();
      const sel = (el: Element) => `#${el.id || el.tagName.toLowerCase()}`;

      const pickerRes = extractActionBarsFromContainer(picker as unknown as Element, 'drawer', allDesc(picker), cache, sel)!;
      expect(pickerRes.archetype).toBe('picker-drawer');
      expect(pickerRes.physicalSlot).toBe('footer-between');
      expect(pickerRes.isSplitBetween).toBe(true);
      expect(pickerRes.primaryPhysicalSide).toBe('right');

      const detailRes = extractActionBarsFromContainer(detail as unknown as Element, 'drawer', allDesc(detail), cache, sel)!;
      expect(detailRes.archetype).toBe('detail-drawer');
      expect(detailRes.physicalSlot).toBe('header-right');

      const confirmRes = extractActionBarsFromContainer(alertModal as unknown as Element, 'modal', allDesc(alertModal), cache, sel)!;
      expect(confirmRes.archetype).toBe('modal-confirm');
      expect(confirmRes.physicalSlot).toBe('footer-stretch');

      const modalFormRes = extractActionBarsFromContainer(modalForm as unknown as Element, 'modal', allDesc(modalForm), cache, sel)!;
      expect(modalFormRes.archetype).toBe('modal-form');
      expect(modalFormRes.physicalSlot).toBe('footer-center');
      // Equal tier-2 fill tie broken by native <button type="submit"> on mfSave!
      expect(modalFormRes.primaryPhysicalSide).toBe('right');
    });
  });

  it('handles page-form inline-form-left, ghost tie-breakers, scroll clipping, and rejects inert/disabled/tiny bars', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });

    // Page form with inline-form-left buttons right after fields (distAfterFields <= 64, distToBottom > 48)
    const form = doc.el('form', { id: 'settings-form', rect: makeRect(40, 40, 600, 500), style: { backgroundColor: 'rgb(255,255,255)' } });
    form.append(doc.el('input', { id: 'f1', rect: makeRect(60, 80, 260, 36) }));
    // Two ghost tier-0 buttons: tie broken by chromatic text color on second button!
    const g1 = doc.el('button', { id: 'g-1', text: 'Reset', rect: makeRect(60, 140, 80, 34), style: { color: 'rgb(100, 100, 100)' } });
    const g2 = doc.el('button', { id: 'g-2', text: 'Apply', rect: makeRect(152, 140, 80, 34), style: { color: 'rgb(37, 99, 235)' } });
    form.append(g1, g2);

    // Multi-or-none when two tier-3 gradient/solid buttons tie without submit
    const tieModal = doc.el('div', { id: 'tie-modal', rect: makeRect(300, 100, 420, 240), style: { backgroundColor: 'rgb(255,255,255)' } });
    tieModal.append(
      doc.el('button', { id: 't-a', text: 'One', rect: makeRect(320, 290, 90, 36), style: { backgroundImage: 'linear-gradient(#2563eb, #1d4ed8)' } }),
      doc.el('button', { id: 't-b', text: 'Two', rect: makeRect(420, 290, 90, 36), style: { backgroundImage: 'linear-gradient(#dc2626, #b91c1c)' } }),
    );

    // Inert container returns null
    const inertModal = doc.el('div', { id: 'inert-modal', attrs: { inert: '' }, rect: makeRect(300, 100, 420, 240) });
    inertModal.append(doc.el('button', { id: 'i-b', text: 'OK', rect: makeRect(340, 280, 80, 36) }));

    // All-disabled row returns null
    const disModal = doc.el('div', { id: 'dis-modal', rect: makeRect(300, 100, 420, 240) });
    disModal.append(doc.el('button', { id: 'd-b', text: 'OK', attrs: { disabled: '' }, rect: makeRect(340, 280, 80, 36) }));

    // Button clipped >50% by scroll ancestor is dropped -> returns null
    const clippedModal = doc.el('div', { id: 'clip-modal', rect: makeRect(300, 100, 420, 240) });
    const scrollArea = doc.el('div', { rect: makeRect(300, 100, 420, 140), style: { overflowY: 'auto' } });
    scrollArea.append(doc.el('button', { id: 'c-b', text: 'Cut', rect: makeRect(340, 235, 80, 36) }));
    clippedModal.append(scrollArea);

    doc.body.append(form, tieModal, inertModal, disModal, clippedModal);

    withMockDom(doc, () => {
      const cache = doc.makeCache();
      const sel = (el: Element) => `#${el.id || el.tagName.toLowerCase()}`;

      const formRes = extractActionBarsFromContainer(form as unknown as Element, 'page-form', allDesc(form), cache, sel)!;
      expect(formRes.archetype).toBe('page-form-footer');
      expect(formRes.physicalSlot).toBe('inline-form-left');
      expect(formRes.primaryPhysicalSide).toBe('right');

      const tieRes = extractActionBarsFromContainer(tieModal as unknown as Element, 'modal', allDesc(tieModal), cache, sel)!;
      expect(tieRes.primaryPhysicalSide).toBe('multi-or-none');

      expect(extractActionBarsFromContainer(inertModal as unknown as Element, 'modal', allDesc(inertModal), cache, sel)).toBeNull();
      expect(extractActionBarsFromContainer(disModal as unknown as Element, 'modal', allDesc(disModal), cache, sel)).toBeNull();
      expect(extractActionBarsFromContainer(clippedModal as unknown as Element, 'modal', allDesc(clippedModal), cache, sel)).toBeNull();
    });
  });
});
