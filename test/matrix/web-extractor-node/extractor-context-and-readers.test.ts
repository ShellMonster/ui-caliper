import { describe, expect, it } from 'vitest';
import { createExtractorContext } from '../../../src/adapters/web/extractor/page/context.js';
import {
  buttonBackgroundIcon,
  hasVisibleBgImage,
  matchesSolidBackdrop,
} from '../../../src/adapters/web/extractor/page/read/icon.js';
import {
  paintsGlyphs,
  svgInk,
} from '../../../src/adapters/web/extractor/page/read/svg.js';
import {
  buttonClipMargin,
  createTextReader,
  hidesButtonSubtree,
  isHiddenOrInCollapsedAncestor,
  isSrOnlyHidden,
  isTextNodeVisuallyHidden,
  isZeroClipRect,
} from '../../../src/adapters/web/extractor/page/read/text.js';
import type { DomExtractResult } from '../../../src/adapters/web/extractor/wire/types.js';
import { makeRect, makeStyle, MockDocument, MockText, withMockDom } from './_helpers.js';

describe('extractor/page/context: Item 687 Phase D 8-level buildSelector, labels, sticky panes, and limits', () => {
  it('builds 8-level base selectors and disambiguates colliding subtrees up to 24 levels with anchor shortcuts', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // Two identical 8-level deep branches (7 divs + button) rooted directly under distinct #panel-a and #panel-b anchors
    const makeDeepLeaf = (rootId: string) => {
      const root = doc.el('section', { id: rootId });
      let cur = root;
      for (let i = 0; i < 7; i++) {
        const next = doc.el('div');
        cur.append(next);
        cur = next;
      }
      const leaf = doc.el('button', { text: 'Action' });
      cur.append(leaf);
      doc.body.append(root);
      return leaf;
    };
    const leafA = makeDeepLeaf('panel-a');
    const leafB = makeDeepLeaf('panel-b');

    // Unique aria-label shortcut (<= 40 chars) vs > 40 chars falling back to structural path
    const ariaShort = doc.el('button', { attrs: { 'aria-label': 'Export CSV' } });
    const ariaLong = doc.el('button', { attrs: { 'aria-label': 'A'.repeat(45) } });
    const tidEl = doc.el('button', { attrs: { 'data-testid': 'save-cta' } });
    doc.body.append(ariaShort, ariaLong, tidEl);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      expect(ctx.buildSelector(tidEl as unknown as HTMLElement)).toBe('[data-testid="save-cta"]');
      expect(ctx.buildSelector(ariaShort as unknown as HTMLElement)).toBe('button[aria-label="Export CSV"]');
      expect(ctx.buildSelector(ariaLong as unknown as HTMLElement)).not.toContain('aria-label');

      const selA = ctx.buildSelector(leafA as unknown as HTMLElement);
      const selB = ctx.buildSelector(leafB as unknown as HTMLElement);
      // Base selector depth is 8 segments (Item 687 Phase D)
      expect(selA.split(' > ')).toHaveLength(8);
      // Second identical 8-level suffix climbs past depth 8 and locks onto #panel-b anchor shortcut!
      expect(selB).not.toBe(selA);
      expect(selB).toContain('#panel-b');
    });
  });

  it('builds sanitized labels, validates limits, rejects non-finite JSON output, and computes table sticky pane bounds', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // Table with horizontal scroller + left sticky th + right sticky th
    const scroller = doc.el('div', {
      rect: makeRect(20, 40, 600, 240),
      style: { overflowX: 'auto' },
    });
    scroller.clientWidth = 600;
    scroller.scrollWidth = 1200;
    const tbl = doc.el('table', { rect: makeRect(20, 40, 1200, 220) });
    const thead = doc.el('thead');
    const tr = doc.el('tr', { rect: makeRect(20, 40, 1200, 40) });
    const leftTh = doc.el('th', {
      text: 'Name',
      rect: makeRect(20, 40, 140, 40),
      style: { position: 'sticky', left: '0px', backgroundColor: 'rgb(255, 255, 255)' },
    });
    const midTh = doc.el('th', { text: 'Metrics', rect: makeRect(160, 40, 880, 40) });
    const rightTh = doc.el('th', {
      text: 'Actions',
      rect: makeRect(500, 40, 120, 40),
      style: { position: 'sticky', right: '0px', backgroundColor: 'rgb(255, 255, 255)' },
    });
    tr.append(leftTh, midTh, rightTh);
    thead.append(tr);
    const tbody = doc.el('tbody');
    const bodyTr = doc.el('tr', { rect: makeRect(20, 80, 1200, 40) });
    const bodyTd = doc.el('td', { text: 'Cell', rect: makeRect(100, 80, 450, 40) });
    bodyTr.append(bodyTd);
    tbody.append(bodyTr);
    tbl.append(thead, tbody);
    scroller.append(tbl);

    const img = doc.el('img', { attrs: { src: 'https://cdn.test/photos/User Avatar@2x.png?sig=secret' } });
    const btn = doc.el('button', { text: 'Download Full Quarterly Financial Summary Report' });
    doc.body.append(scroller, img, btn);

    withMockDom(doc, () => {
      expect(() => createExtractorContext({ maxAtoms: Number.NaN })).toThrow(RangeError);
      const longFrame = createExtractorContext({ frameId: 'f'.repeat(513) });
      expect(longFrame.frameIdTruncated).toBe(true);

      const ctx = createExtractorContext({ returnJsonString: true });
      const pane = ctx.getTableStickyPaneBounds(tbl as unknown as Element);
      expect(pane.hasSticky).toBe(true);
      expect(pane.leftMaxRight).toBe(160);
      expect(pane.rightMinLeft).toBe(500);

      // clipVisibleBox deducts left and right sticky panes from non-sticky bodyTd [100..550] -> [160..500]
      const clipped = ctx.clipVisibleBox(bodyTd as unknown as HTMLElement, true);
      expect(typeof clipped).toBe('object');
      if (typeof clipped === 'object') {
        expect(clipped.left).toBe(160);
        expect(clipped.right).toBe(500);
      } else {
        throw new Error('Expected BoxRect from clipVisibleBox');
      }

      expect(ctx.buildLabel(img as unknown as HTMLElement)).toBe('img "User-Avatar-2x"');
      expect(ctx.buildLabel(btn as unknown as HTMLElement)).toMatch(/^button "Download Full Quarterly Fina…#[0-9a-f]{8}"$/);

      // finish() rejects non-finite numbers when returnJsonString=true
      expect(() =>
        ctx.finish({ width: Number.POSITIVE_INFINITY } as unknown as DomExtractResult),
      ).toThrow(RangeError);
    });
  });
});

describe('extractor/page/read/{icon,text,svg}: backdrop matching, bg-icon, sr-only, textClip, svgInk', () => {
  it('evaluates matchesSolidBackdrop, hasVisibleBgImage, and buttonBackgroundIcon', () => {
    const doc = new MockDocument();
    const parent = doc.el('div', {
      rect: makeRect(0, 0, 400, 200),
      style: { backgroundColor: 'rgb(241, 245, 249)' },
    });
    const child = doc.el('div', {
      rect: makeRect(20, 20, 120, 36),
      style: { backgroundColor: 'rgb(241, 245, 249)' },
    });
    parent.append(child);
    doc.body.append(parent);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      expect(matchesSolidBackdrop(ctx, child as unknown as Element, child.rect, 'rgb(241, 245, 249)')).toBe(true);
      expect(matchesSolidBackdrop(ctx, child as unknown as Element, child.rect, 'rgba(241, 245, 249, 0.9)')).toBe(false);
      // Rounded parent corner intruding on child top-left breaks backdrop match (fresh ctx avoids cached style)
      parent.styleObj = makeStyle({ backgroundColor: 'rgb(241, 245, 249)', borderRadius: '30px' });
      const ctx2 = createExtractorContext();
      expect(matchesSolidBackdrop(ctx2, child as unknown as Element, child.rect, 'rgb(241, 245, 249)')).toBe(false);
    });

    expect(hasVisibleBgImage('none')).toBe(false);
    expect(hasVisibleBgImage('none, none')).toBe(false);
    expect(hasVisibleBgImage('url(ic.svg)')).toBe(true);
    expect(hasVisibleBgImage('linear-gradient(rgba(0,0,0,0), rgba(0,0,0,0.03))')).toBe(false);
    expect(hasVisibleBgImage('linear-gradient(rgba(0,0,0,0), rgba(0,0,0,0.2))')).toBe(true);

    const btnRect = makeRect(0, 0, 120, 36);
    expect(buttonBackgroundIcon(makeStyle({ backgroundImage: 'url(a.svg)', backgroundRepeat: 'no-repeat', backgroundSize: '16px 16px', backgroundPositionX: '8px' }), btnRect)).toBe('left');
    expect(buttonBackgroundIcon(makeStyle({ backgroundImage: 'url(a.svg)', backgroundRepeat: 'no-repeat', backgroundSize: '16px 16px', backgroundPositionX: 'calc(100% - 8px)' }), btnRect)).toBe('right');
    expect(buttonBackgroundIcon(makeStyle({ backgroundImage: 'url(a.svg)', backgroundRepeat: 'no-repeat', backgroundSize: '16px 16px', backgroundPositionX: '100%' }), btnRect)).toBe('right');
    expect(buttonBackgroundIcon(makeStyle({ backgroundImage: 'url(a.svg)', backgroundRepeat: 'repeat', backgroundSize: '16px 16px', backgroundPositionX: '8px' }), btnRect)).toBeUndefined();
  });

  it('evaluates sr-only hiding, collapsed ancestors, textClip intersection, countTextLines, and svgInk', () => {
    expect(isZeroClipRect('auto')).toBe(false);
    expect(isZeroClipRect('rect(0px, 0px, 0px, 0px)')).toBe(true);
    expect(isZeroClipRect('rect(0px, 2px, 10px, 0px)')).toBe(true);
    expect(isZeroClipRect('rect(0px, 20px, 20px, 0px)')).toBe(false);
    expect(buttonClipMargin(makeStyle({ overflowX: 'clip', overflowY: 'clip', overflowClipMargin: '8px' }))).toBe('8px');
    expect(buttonClipMargin(makeStyle({ overflowX: 'hidden', overflowY: 'clip', overflowClipMargin: '8px' }))).toBe('0px');

    const doc = new MockDocument();
    const collapsedParent = doc.el('div', {
      rect: makeRect(0, 0, 200, 1),
      style: { overflowY: 'hidden', maxHeight: '1px' },
    });
    const innerSpan = doc.el('span', { text: 'Hidden', rect: makeRect(0, 0, 100, 20) });
    collapsedParent.append(innerSpan);

    const srSpan = doc.el('span', {
      text: 'Assistive',
      rect: makeRect(0, 0, 1, 1),
      style: { overflow: 'hidden', position: 'absolute', clip: 'rect(0px, 0px, 0px, 0px)' },
    });
    const clipParent = doc.el('div', {
      rect: makeRect(10, 10, 120, 40),
      style: { overflowX: 'hidden', overflowY: 'hidden' },
    });
    const wrappedBtn = doc.el('button', { rect: makeRect(14, 14, 100, 36) });
    const txtNode = new MockText('Two lines', { clientRects: [makeRect(16, 16, 80, 14), makeRect(16, 32, 60, 14)] });
    wrappedBtn.append(txtNode);
    clipParent.append(wrappedBtn);
    doc.body.append(collapsedParent, srSpan, clipParent);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      expect(isSrOnlyHidden(ctx, srSpan as unknown as Element)).toBe(true);
      expect(hidesButtonSubtree(ctx, srSpan as unknown as Element, srSpan.styleObj, false, '0')).toBe(true);
      expect(isHiddenOrInCollapsedAncestor(ctx, innerSpan as unknown as HTMLElement)).toBe(true);
      expect(isTextNodeVisuallyHidden(ctx, srSpan.firstChild as unknown as Node, doc.body as unknown as Element)).toBe(true);

      const reader = createTextReader(ctx);
      const clip = reader.textClip(wrappedBtn as unknown as HTMLElement);
      expect(clip.left).toBe(10);
      expect(clip.right).toBe(130);
      expect(reader.countTextLines(wrappedBtn as unknown as HTMLElement)).toBe(2);
    });

    expect(svgInk({ color: 'rgb(10, 20, 30)', visibility: 'visible', opacity: '1', fill: 'currentcolor', fillOpacity: '1', stroke: 'none', strokeOpacity: '1', strokeWidth: '0px' })).toEqual({ fill: 'rgb(10, 20, 30)', stroke: undefined });
    expect(svgInk({ color: 'rgb(10, 20, 30)', visibility: 'visible', opacity: '1', fill: 'none', fillOpacity: '1', stroke: 'rgb(255, 0, 0)', strokeOpacity: '1', strokeWidth: '2px' })).toEqual({ fill: undefined, stroke: 'rgb(255, 0, 0)' });

    const htmlEl = doc.el('span');
    withMockDom(doc, () => {
      expect(paintsGlyphs(htmlEl as unknown as Element, makeStyle({ color: 'rgba(0, 0, 0, 0)' }), false, { color: 'rgba(0,0,0,0)', visibility: 'visible', opacity: '1', fill: 'none', fillOpacity: '0', stroke: 'none', strokeOpacity: '0', strokeWidth: '0px' })).toBe(false);
      expect(paintsGlyphs(htmlEl as unknown as Element, makeStyle({ color: 'rgba(0, 0, 0, 0)' }), true, { color: 'rgba(0,0,0,0)', visibility: 'visible', opacity: '1', fill: 'none', fillOpacity: '0', stroke: 'none', strokeOpacity: '0', strokeWidth: '0px' })).toBe(true);
    });
  });
});
