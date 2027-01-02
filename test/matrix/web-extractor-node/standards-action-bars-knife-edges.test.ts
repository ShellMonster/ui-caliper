import { describe, expect, it } from 'vitest';
import {
  extractActionBarsFromContainer,
  isSrOnlyBox,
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

function runBar(
  doc: MockDocument,
  container: MockElement,
  kind: 'drawer' | 'modal' | 'page-form',
  extraDesc?: Element[],
) {
  return withMockDom(doc, () =>
    extractActionBarsFromContainer(
      container as unknown as Element,
      kind,
      extraDesc ?? allDesc(container),
      doc.makeCache(),
      (el) => `#${el.id || el.tagName.toLowerCase()}`,
    ),
  );
}

describe('standards/action-bars knife-edges A: sr-only, field/button visibility, clipping, and visual tiers', () => {
  it('locks sr-only 2x2/4px, disabled/aria-readonly/skinned fields, and 32-hop field & button clipping caps', () => {
    expect(isSrOnlyBox(makeRect(0, 0, 2.5, 2), makeStyle())).toBe(false);
    expect(isSrOnlyBox(makeRect(0, 0, 2, 2.5), makeStyle())).toBe(false);
    expect(isSrOnlyBox(makeRect(0, 0, 4.5, 20), makeStyle({ position: 'absolute', overflow: 'hidden' }))).toBe(false);

    // Disabled, aria-readonly, and display:none skinned combobox do NOT promote modal to modal-form
    const checkModalField = (attrs: Record<string, string>, style: Record<string, string>, rect: DOMRect) => {
      const d = new MockDocument({ vw: 1280, vh: 800 });
      const m = d.el('div', { id: 'm', rect: makeRect(200, 100, 440, 300), style: { backgroundColor: 'rgb(255,255,255)' } });
      const wrap = d.el('div', { rect: makeRect(220, 140, 200, 36) });
      wrap.append(d.el('input', { attrs, rect, style }));
      m.append(wrap, d.el('button', { id: 'ok', text: 'OK', rect: makeRect(520, 340, 90, 36) }));
      d.body.append(m);
      return runBar(d, m, 'modal')!.archetype;
    };
    expect(checkModalField({ disabled: '' }, {}, makeRect(220, 140, 200, 36))).toBe('modal-confirm');
    expect(checkModalField({ 'aria-readonly': 'true' }, {}, makeRect(220, 140, 200, 36))).toBe('modal-confirm');
    expect(checkModalField({ role: 'combobox' }, { display: 'none' }, makeRect(220, 140, 0, 0))).toBe('modal-confirm');
    expect(checkModalField({ role: 'combobox' }, { visibility: 'hidden' }, makeRect(220, 140, 0, 0))).toBe('modal-confirm');

    // Skinned combobox rect.width>1 && rect.height>1 uses own rect (bottom=180) vs fallback to parent pr (bottom=320)
    const testSkinnedRect = (w: number, h: number) => {
      const d = new MockDocument({ vw: 1280, vh: 800 });
      const m = d.el('div', { id: 'sk', rect: makeRect(200, 100, 440, 300), style: { backgroundColor: 'rgb(255,255,255)' } });
      const wrap = d.el('div', { rect: makeRect(220, 140, 200, 180) }); // pr.bottom = 320
      wrap.append(d.el('input', { attrs: { role: 'combobox' }, rect: makeRect(220, 140, w, h), style: { opacity: '0' } }));
      // Button at top=240 is below own rect (180) -> inline-form, but ABOVE pr (320) -> rejected (null)!
      m.append(wrap, d.el('button', { id: 'go', text: 'Go', rect: makeRect(220, 240, 90, 36) }));
      d.body.append(m);
      return runBar(d, m, 'modal') !== null;
    };
    expect(testSkinnedRect(1.5, 1.5)).toBe(true);
    expect(testSkinnedRect(1, 1.5)).toBe(false);
    expect(testSkinnedRect(1.5, 1)).toBe(false);

    // 32-hop effectiveFieldVisibleBottom cap + scrolled-past clipBottom - 1 => -Infinity
    const testFieldClipHops = (wrappers: number, fieldTop: number) => {
      const d = new MockDocument({ vw: 1280, vh: 800 });
      const m = d.el('div', { id: 'fc', rect: makeRect(200, 100, 440, 400), style: { backgroundColor: 'rgb(255,255,255)' } });
      const clipBox = d.el('div', { rect: makeRect(200, 100, 440, 150), style: { overflowY: 'hidden' } }); // bottom = 250
      let cur = clipBox;
      for (let i = 0; i < wrappers; i++) {
        const w = d.el('div', { rect: makeRect(200, 100, 440, 150) });
        cur.append(w);
        cur = w;
      }
      cur.append(d.el('input', { rect: makeRect(220, fieldTop, 200, 180) })); // unclipped bottom = fieldTop + 180
      m.append(clipBox, d.el('button', { id: 'b', text: 'Go', rect: makeRect(220, 260, 90, 36) }));
      d.body.append(m);
      return runBar(d, m, 'modal') !== null;
    };
    expect(testFieldClipHops(31, 140)).toBe(true); // 32nd hop reaches clipBox -> bottom clipped to 250 < 260 -> accepted
    expect(testFieldClipHops(32, 140)).toBe(false); // 33rd hop misses clipBox -> bottom 320 > 260 -> rejected
    // Field scrolled down to rect.top = clipBottom - 1 (249) => returns -Infinity (not clipped bottom 250)!
    const dScrolledOut = new MockDocument({ vw: 1280, vh: 800 });
    const mSo = dScrolledOut.el('div', { id: 'so', rect: makeRect(200, 100, 440, 400), style: { backgroundColor: 'rgb(255,255,255)' } });
    const cSo = dScrolledOut.el('div', { rect: makeRect(200, 100, 440, 150), style: { overflowY: 'hidden' } }); // clipBottom = 250
    cSo.append(dScrolledOut.el('input', { rect: makeRect(220, 249, 200, 36) }));
    // Button at top=230: if effBottom=-Infinity -> belowFields=true (accepted); if effBottom=250 -> rejected!
    mSo.append(cSo, dScrolledOut.el('button', { id: 'b', text: 'Go', rect: makeRect(220, 230, 90, 36) }));
    dScrolledOut.body.append(mSo);
    expect(runBar(dScrolledOut, mSo, 'modal')).not.toBeNull();

    // 32-hop resolveVisibleButtonPlacement cap + exact 50% visible area & X/Y clip clamping
    const testBtnClip = (wrappers: number, clipRect: DOMRect, btnRect: DOMRect) => {
      const d = new MockDocument({ vw: 1280, vh: 800 });
      const m = d.el('div', { id: 'bc', rect: makeRect(100, 100, 500, 400), style: { backgroundColor: 'rgb(255,255,255)' } });
      const clipBox = d.el('div', { rect: clipRect, style: { overflowX: 'hidden', overflowY: 'hidden' } });
      let cur = clipBox;
      for (let i = 0; i < wrappers; i++) {
        const w = d.el('div', { rect: makeRect(100, 100, 500, 400) });
        cur.append(w);
        cur = w;
      }
      cur.append(d.el('button', { id: 'b1', text: 'One', rect: btnRect }));
      m.append(clipBox);
      d.body.append(m);
      return runBar(d, m, 'modal');
    };
    // 31 wrappers -> reaches clipBox (clips button completely -> null); 32 wrappers -> misses clipBox -> non-null
    expect(testBtnClip(31, makeRect(100, 100, 200, 100), makeRect(120, 300, 80, 36))).toBeNull();
    expect(testBtnClip(32, makeRect(100, 100, 200, 100), makeRect(120, 300, 80, 36))).not.toBeNull();
    // Exact 50% visible area on left/right/top/bottom clip edges
    expect(testBtnClip(0, makeRect(160, 100, 300, 400), makeRect(120, 420, 80, 36))).not.toBeNull(); // visW=40 (50%)
    expect(testBtnClip(0, makeRect(161, 100, 300, 400), makeRect(120, 420, 80, 36))).toBeNull(); // visW=39 (<50%)
    expect(testBtnClip(0, makeRect(100, 100, 300, 400), makeRect(360, 420, 80, 36))).not.toBeNull(); // right clipped visW=40
    expect(testBtnClip(0, makeRect(100, 100, 300, 400), makeRect(361, 420, 80, 36))).toBeNull();
    expect(testBtnClip(0, makeRect(100, 120, 400, 300), makeRect(120, 110, 32, 20))).not.toBeNull(); // top clipped visH=10
    expect(testBtnClip(0, makeRect(100, 121, 400, 300), makeRect(120, 110, 32, 20))).toBeNull();
    expect(testBtnClip(0, makeRect(100, 100, 400, 330), makeRect(120, 420, 32, 20))).not.toBeNull(); // bottom clipped visH=10
    expect(testBtnClip(0, makeRect(100, 100, 400, 329), makeRect(120, 420, 32, 20))).toBeNull();
  });

  it('locks buttonVisualTier thresholds (1.8 contrast, 48 dist / 36 spread, 1.12 contrast, 18 dist, chroma 20, bold, middle)', () => {
    const compareTier = (leftStyle: Record<string, string>, rightStyle: Record<string, string>, midStyle?: Record<string, string>) => {
      const d = new MockDocument({ vw: 1280, vh: 800 });
      const m = d.el('div', { id: 'vt', rect: makeRect(200, 100, 500, 300), style: { backgroundColor: 'rgb(255,255,255)' } });
      m.append(d.el('button', { id: 'l', text: 'Left', rect: makeRect(240, 340, 90, 36), style: leftStyle }));
      if (midStyle) m.append(d.el('button', { id: 'mid', text: 'Mid', rect: makeRect(340, 340, 90, 36), style: midStyle }));
      m.append(d.el('button', { id: 'r', text: 'Right', rect: makeRect(midStyle ? 440 : 340, 340, 90, 36), style: rightStyle }));
      d.body.append(m);
      return runBar(d, m, 'modal')!.primaryPhysicalSide;
    };

    // Tier 3 contrast >= 1.8 vs Tier 2 fill (rgb(230,230,230)):
    // rgb(193,193,193) contrast=1.84 (>=1.8, <1.98 -> Tier 3 wins); rgb(197,197,197) contrast=1.76 (<1.8, >1.62 -> Tier 2 ties -> multi-or-none)
    expect(compareTier({ backgroundColor: 'rgb(230,230,230)' }, { backgroundColor: 'rgb(193,193,193)' })).toBe('right');
    expect(compareTier({ backgroundColor: 'rgb(230,230,230)' }, { backgroundColor: 'rgb(197,197,197)' })).toBe('multi-or-none');

    // Tier 3 via fillDist >= 48 && fillSpread >= 36 (low contrast < 1.8!) vs Tier 2:
    // rgb(255,255,205): dist=50 (>=48, <53), spread=50 -> Tier 3 wins; rgb(255,255,209): dist=46 (<48, >43) -> Tier 2 ties
    expect(compareTier({ backgroundColor: 'rgb(230,230,230)' }, { backgroundColor: 'rgb(255,255,205)' })).toBe('right');
    expect(compareTier({ backgroundColor: 'rgb(230,230,230)' }, { backgroundColor: 'rgb(255,255,209)' })).toBe('multi-or-none');
    // rgb(228,228,192): dist=73.6, spread=36 (>=36, <40) -> Tier 3 wins; rgb(227,227,192): spread=35 (<36, >32) -> Tier 2 ties
    expect(compareTier({ backgroundColor: 'rgb(230,230,230)' }, { backgroundColor: 'rgb(228,228,192)' })).toBe('right');
    expect(compareTier({ backgroundColor: 'rgb(230,230,230)' }, { backgroundColor: 'rgb(227,227,192)' })).toBe('multi-or-none');

    // Tier 2 via fillContrast >= 1.12 on bordered button vs Tier 1 bordered button:
    // rgb(240,240,240) contrast=1.14 (>=1.12, <1.232) -> Tier 2 wins; rgb(244,244,244) contrast=1.10 (<1.12, >1.008) -> Tier 1 ties -> indistinguishable
    expect(compareTier(BORDER_4, { ...BORDER_4, backgroundColor: 'rgb(240,240,240)' })).toBe('right');
    expect(compareTier(BORDER_4, { ...BORDER_4, backgroundColor: 'rgb(244,244,244)' })).toBe('indistinguishable');

    // Tier 2 via fillDist >= 18 && !bordered vs Tier 1 bordered:
    // rgb(255,255,237) dist=18 (>=18, <20) -> Tier 2 wins; rgb(255,255,238) dist=17 (<18, >16) -> Tier 0 loses to Tier 1 (left!)
    expect(compareTier(BORDER_4, { backgroundColor: 'rgb(255,255,237)' })).toBe('right');
    expect(compareTier(BORDER_4, { backgroundColor: 'rgb(255,255,238)' })).toBe('left');

    // 3-button middle primary, RTL left->end, ghost chroma gap 20 vs 19, and ghost bold tie-breaker
    expect(compareTier(BORDER_4, BORDER_4, { backgroundColor: 'rgb(37, 99, 235)' })).toBe('middle');
    expect(compareTier({ color: 'rgb(80, 80, 80)', fontWeight: '400' }, { color: 'rgb(80, 80, 80)', fontWeight: '700' })).toBe('right');
    expect(compareTier({ color: 'rgb(100, 100, 180)' }, { color: 'rgb(100, 100, 200)' })).toBe('right'); // chroma diff = 20 -> right wins
    expect(compareTier({ color: 'rgb(100, 100, 181)' }, { color: 'rgb(100, 100, 200)' })).toBe('indistinguishable'); // chroma diff = 19 < 20 -> tie

    const dRtl = new MockDocument({ vw: 1280, vh: 800 });
    const mRtl = dRtl.el('div', { id: 'rtl', rect: makeRect(200, 100, 500, 300), style: { backgroundColor: 'rgb(255,255,255)', direction: 'rtl' } });
    mRtl.append(
      dRtl.el('button', { id: 'p', text: 'Save', rect: makeRect(240, 340, 90, 36), style: { backgroundColor: 'rgb(37, 99, 235)' } }),
      dRtl.el('button', { id: 'c', text: 'Cancel', rect: makeRect(340, 340, 90, 36), style: BORDER_4 }),
    );
    dRtl.body.append(mRtl);
    const rRtl = runBar(dRtl, mRtl, 'modal')!;
    expect(rRtl.primaryPhysicalSide).toBe('left');
    expect(rRtl.primaryLogicalSide).toBe('end');
  });
});

describe('standards/action-bars knife-edges B: container bounds, corner close, clustering, footer heuristics, and slots', () => {
  it('locks container 180x80/0.25 viewport, inert/tablist/close 40x40/+64, button 32x18, row clustering 0.6/8, and 4-button cap', () => {
    const checkModal = (cRect: DOMRect, btnRect: DOMRect, btnText = 'OK', btnAttrs: Record<string, string> = {}, btnStyle: Record<string, string> = {}) => {
      const d = new MockDocument({ vw: 1280, vh: 800 });
      const m = d.el('div', { id: 'cm', rect: cRect, style: { backgroundColor: 'rgb(255,255,255)' } });
      m.append(d.el('button', { id: 'b', text: btnText, attrs: btnAttrs, rect: btnRect, style: btnStyle }));
      d.body.append(m);
      return runBar(d, m, 'modal');
    };
    // Container exact 180x80 vs 179x80 / 180x79; viewport visible fraction 0.25 vs 0.20
    expect(checkModal(makeRect(100, 100, 180, 80), makeRect(120, 140, 60, 24))).not.toBeNull();
    expect(checkModal(makeRect(100, 100, 179, 80), makeRect(120, 140, 60, 24))).toBeNull();
    expect(checkModal(makeRect(100, 100, 180, 79), makeRect(120, 140, 60, 24))).toBeNull();
    expect(checkModal(makeRect(1180, 100, 400, 200), makeRect(1200, 250, 60, 24))).not.toBeNull(); // 100/400 = 0.25
    expect(checkModal(makeRect(1200, 100, 400, 200), makeRect(1210, 250, 60, 24))).toBeNull(); // 80/400 = 0.20

    // Corner close 40x40 at top=cTop+64 skipped; 41x40, 40x41, top=cTop+65 kept; min button 32x18 vs 31x18 / 32x17
    expect(checkModal(makeRect(100, 100, 400, 200), makeRect(450, 164, 40, 40), '×')).toBeNull();
    expect(checkModal(makeRect(100, 100, 400, 200), makeRect(450, 164, 41, 40), '×')).not.toBeNull();
    expect(checkModal(makeRect(100, 100, 400, 200), makeRect(450, 164, 40, 41), '×')).not.toBeNull();
    expect(checkModal(makeRect(100, 100, 400, 200), makeRect(450, 165, 40, 40), '×')).not.toBeNull();
    expect(checkModal(makeRect(100, 100, 400, 200), makeRect(400, 260, 32, 18))).not.toBeNull();
    expect(checkModal(makeRect(100, 100, 400, 200), makeRect(400, 260, 31, 18))).toBeNull();
    expect(checkModal(makeRect(100, 100, 400, 200), makeRect(400, 260, 32, 17))).toBeNull();
    expect(checkModal(makeRect(100, 100, 400, 200), makeRect(400, 260, 60, 24), 'OK', { 'aria-hidden': 'true' })).toBeNull();
    expect(checkModal(makeRect(100, 100, 400, 200), makeRect(400, 260, 60, 24), 'OK', {}, { display: 'none' })).toBeNull();

    // Container self-skip + tablist button skip + 4-button row kept vs 5-button row rejected
    const dCap = new MockDocument({ vw: 1280, vh: 800 });
    const mCap = dCap.el('button', { id: 'self-c', rect: makeRect(100, 100, 600, 240), style: { backgroundColor: 'rgb(255,255,255)' } });
    const tablist = dCap.el('div', { attrs: { role: 'tablist' }, rect: makeRect(120, 120, 300, 36) });
    tablist.append(dCap.el('button', { id: 'tab-b', text: 'Tab', rect: makeRect(120, 120, 80, 36) }));
    mCap.append(tablist);
    dCap.body.append(mCap);
    // Passing [mCap, ...desc] skips mCap itself AND skips tab-b -> null
    expect(runBar(dCap, mCap, 'modal', [mCap as unknown as Element, ...allDesc(mCap)])).toBeNull();

    const testRowLen = (count: number) => {
      const d = new MockDocument({ vw: 1280, vh: 800 });
      const m = d.el('div', { id: 'rc', rect: makeRect(100, 100, 600, 240), style: { backgroundColor: 'rgb(255,255,255)' } });
      // Insert in reverse left order to exercise horizontal sort
      for (let i = count - 1; i >= 0; i--) {
        m.append(d.el('button', { id: `b${i}`, text: `B${i}`, rect: makeRect(120 + i * 95, 280, 85, 36) }));
      }
      d.body.append(m);
      return runBar(d, m, 'modal');
    };
    expect(testRowLen(4)!.buttonCount).toBe(4);
    expect(testRowLen(5)).toBeNull();

    // Row height-diff 8 vs 9 and overlap 0.6 vs 0.55
    const testCluster = (b2Top: number, b2H: number) => {
      const d = new MockDocument({ vw: 1280, vh: 800 });
      const m = d.el('div', { id: 'cl', rect: makeRect(100, 100, 500, 240), style: { backgroundColor: 'rgb(255,255,255)' } });
      // Put lower-top button second to exercise vertical sort
      m.append(
        d.el('button', { id: 'b2', text: 'Two', rect: makeRect(220, b2Top, 80, b2H) }),
        d.el('button', { id: 'b1', text: 'One', rect: makeRect(120, 260, 80, 32) }),
      );
      d.body.append(m);
      return runBar(d, m, 'modal')!.buttonCount;
    };
    expect(testCluster(260, 40)).toBe(2); // |32-40| = 8 <= 8 -> merged
    expect(testCluster(260, 41)).toBe(1); // |32-41| = 9 > 8 -> split
    expect(testCluster(272, 32)).toBe(2); // overlap = 20 >= 19.2 -> merged
    expect(testCluster(274, 32)).toBe(1); // overlap = 18 < 19.2 -> split
  });

  it('locks picker-drawer 3-field/+12/textarea, footer ancestor 5-hop/0.7/24/0.78/64/56/120, zone transitions, and slot alignment', () => {
    // Picker drawer: 3 non-search fields at bottom = tableTop + 12 => picker-drawer; 4 fields or +13 or textarea => drawer-form
    const testPicker = (fields: number, fieldBottom: number, withTextarea = false) => {
      const d = new MockDocument({ vw: 1280, vh: 800 });
      const dr = d.el('div', { id: 'pk', rect: makeRect(700, 0, 560, 760), style: { backgroundColor: 'rgb(255,255,255)' } });
      for (let i = 0; i < fields; i++) {
        dr.append(d.el(withTextarea && i === 0 ? 'textarea' : 'input', { rect: makeRect(720 + i * 90, fieldBottom - 30, 80, 30) }));
      }
      const tbl = d.el('table', { rect: makeRect(720, 140, 500, 300) });
      const td = d.el('td', { rect: makeRect(720, 180, 40, 30) });
      td.append(d.el('input', { attrs: { type: 'checkbox' }, rect: makeRect(724, 184, 16, 16) }));
      tbl.append(d.el('tr', { rect: makeRect(720, 180, 500, 30) }).append(td));
      dr.append(tbl, d.el('button', { id: 'go', text: 'Go', rect: makeRect(1140, 700, 90, 36) }));
      d.body.append(dr);
      return runBar(d, dr, 'drawer')!.archetype;
    };
    expect(testPicker(3, 152)).toBe('picker-drawer'); // 152 === 140 + 12
    expect(testPicker(3, 153)).toBe('drawer-form'); // 153 > 140 + 12
    expect(testPicker(4, 130)).toBe('drawer-form'); // 4 > 3
    expect(testPicker(1, 130, true)).toBe('drawer-form'); // textarea disqualifies

    // Footer ancestor 5-hop sticky cap (4 hops -> sticky-footer, 5 hops -> footer), sticky width 0.7 & bottom gap 24
    const testStickyAnc = (hops: number, w: number, ancBottom: number) => {
      const d = new MockDocument({ vw: 1280, vh: 800 });
      const dr = d.el('div', { id: 'st', rect: makeRect(200, 100, 500, 500), style: { backgroundColor: 'rgb(255,255,255)' } });
      const stAnc = d.el('div', { rect: makeRect(200, ancBottom - 60, w, 60), style: { position: 'sticky' } });
      let cur = stAnc;
      for (let i = 1; i < hops; i++) {
        const inner = d.el('div', { rect: makeRect(200, ancBottom - 60, w, 60) });
        cur.append(inner);
        cur = inner;
      }
      cur.append(d.el('button', { id: 'sb', text: 'Save', rect: makeRect(580, ancBottom - 48, 90, 36) }));
      dr.append(d.el('input', { rect: makeRect(220, 140, 200, 36) }), stAnc);
      d.body.append(dr);
      return runBar(d, dr, 'drawer')!.physicalSlot;
    };
    expect(testStickyAnc(5, 350, 576)).toBe('sticky-footer-right'); // 5th hop (hops=4<5), w=0.7*500, 600-576=24
    expect(testStickyAnc(6, 350, 576)).not.toContain('sticky-footer');
    expect(testStickyAnc(1, 349, 576)).not.toContain('sticky-footer');
    expect(testStickyAnc(1, 350, 575)).not.toContain('sticky-footer'); // 600-575=25 > 24

    // Inline-form vs footer boundary: distAfterFields=64 & distToBottom=49 => inline-form; distToBottom=44 & distAfterFields=60 => footer
    const testZone = (cH: number, fieldBot: number, btnTop: number, btnX = 220, btnW = 90) => {
      const d = new MockDocument({ vw: 1280, vh: 800 });
      const f = d.el('form', { id: 'zf', rect: makeRect(200, 100, 500, cH), style: { backgroundColor: 'rgb(255,255,255)' } });
      f.append(
        d.el('input', { rect: makeRect(220, fieldBot - 36, 200, 36) }),
        d.el('button', { id: 'zb', text: 'Save', rect: makeRect(btnX, btnTop, btnW, 36) }),
      );
      d.body.append(f);
      return runBar(d, f, 'page-form')!.physicalSlot;
    };
    expect(testZone(500, 200, 264)).toBe('inline-form-left'); // distAfter=64, distToBot=300 > 48
    expect(testZone(500, 200, 265)).toBe('footer-left'); // distAfter=65 > 64 -> footer
    expect(testZone(500, 460, 520)).toBe('footer-left'); // distToBot=44 <= 44, distAfter=60 >= 60
    expect(testZone(460, 464, 480)).toBe('footer-left'); // cH=460 <= 460, distToBot=44 <= 44
    // Fallback left/right when dLeft > edgeTol and dRight > edgeTol and not centered (dLeft=100, dRight=310 -> left; dLeft=310, dRight=100 -> right)
    expect(testZone(460, 200, 480, 300, 90)).toBe('footer-left');
    expect(testZone(460, 200, 480, 510, 90)).toBe('footer-right');
    // Exact 72% stretch with dLeft <= edgeTol && dRight <= edgeTol (500w container, 360w button at x=270? No, dLeft=60<=60, dRight=60<=60, w=380 -> 76% >= 72%!)
    expect(testZone(460, 200, 480, 260, 380)).toBe('footer-stretch');
  });
});
