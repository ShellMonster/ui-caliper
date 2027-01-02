import { describe, expect, it } from 'vitest';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import { createExtractorContext } from '../../../src/adapters/web/extractor/page/context.js';
import {
  createNoticeContentTracker,
  createSeparatorRecorder,
  isTransientFixedToast,
  shouldExcludeOverlayElement,
} from '../../../src/adapters/web/extractor/page/walk.js';
import { makeRect, makeStyle, MockDocument, MockElement, MockText, withMockDom } from './_helpers.js';

describe('extractor/walk: separator recording, notice content tracking, transient toast pruning, and overlay exclusion', () => {
  it('records <hr>, bottom-border dividers (skipping transformed ancestors), pseudo-rule labeled dividers, and vertical dividers', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // 1. Semantic <hr> horizontal separator
    const hr = doc.el('hr', { rect: makeRect(20, 40, 400, 1) });

    // 2. Non-interactive container with visible 1px bottom border (width>=60, no transform) -> records clipped bottom edge
    const rowWithBorder = doc.el('div', {
      rect: makeRect(20, 80, 400, 44),
      style: {
        borderBottomWidth: '1px',
        borderBottomStyle: 'solid',
        borderBottomColor: 'rgb(226, 232, 240)',
      },
    });
    rowWithBorder.append(doc.el('span', { text: 'Row content', rect: makeRect(20, 88, 120, 20) }));

    // 3. Transformed ancestor blocks bottom-border divider inference (prevents skewed bounding-box false divider)
    const rotWrap = doc.el('div', { style: { transform: 'matrix(0.9, 0.4, -0.4, 0.9, 0, 0)' } });
    const rotRow = doc.el('div', {
      rect: makeRect(20, 140, 400, 44),
      style: {
        borderBottomWidth: '1px',
        borderBottomStyle: 'solid',
        borderBottomColor: 'rgb(226, 232, 240)',
      },
    });
    rotRow.append(doc.el('span', { text: 'Skewed', rect: makeRect(20, 148, 80, 20) }));
    rotWrap.append(rotRow);

    // 4. Labeled divider ("OR") with ::before and ::after horizontal pseudo-rules
    const orDiv = doc.el('div', { text: 'OR', rect: makeRect(20, 200, 300, 20) });
    orDiv.pseudoStyles['::before'] = makeStyle({ content: '""', height: '1px', width: '100px', backgroundColor: 'rgb(203, 213, 225)' });
    orDiv.pseudoStyles['::after'] = makeStyle({ content: '""', height: '1px', width: '100px', backgroundColor: 'rgb(203, 213, 225)' });

    // 5. Empty thin vertical divider bar (width=1, height=24, solid bg)
    const vertDiv = doc.el('div', {
      rect: makeRect(180, 240, 1, 24),
      style: { backgroundColor: 'rgb(203, 213, 225)' },
    });

    // 6. Transparent empty thin bar must NOT be recorded
    const ghostBar = doc.el('div', { rect: makeRect(20, 280, 300, 1) });

    doc.body.append(hr, rowWithBorder, rotWrap, orDiv, vertDiv, ghostBar);

    withMockDom(doc, () => {
      const g = globalThis as Record<string, unknown>;
      const prevDomRect = g.DOMRect;
      g.DOMRect = class {
        left: number; top: number; width: number; height: number; right: number; bottom: number; x: number; y: number;
        constructor(x = 0, y = 0, w = 0, h = 0) {
          this.x = this.left = x; this.y = this.top = y; this.width = w; this.height = h;
          this.right = x + w; this.bottom = y + h;
        }
        toJSON() { return this; }
      };
      try {
        const ctx = createExtractorContext();
        const rects: BoxRect[] = [];
        const record = createSeparatorRecorder(ctx, rects);

        expect(record(hr as unknown as HTMLElement)).toBe(true);
        expect(record(rowWithBorder as unknown as HTMLElement)).toBe(false); // returns false so children still walk, but pushes edge!
        expect(record(rotRow as unknown as HTMLElement)).toBe(false);
        expect(record(orDiv as unknown as HTMLElement)).toBe(true);
        expect(record(vertDiv as unknown as HTMLElement)).toBe(true);
        expect(record(ghostBar as unknown as HTMLElement)).toBe(false);

        expect(rects).toHaveLength(4);
        expect(rects[0]).toMatchObject({ left: 20, top: 40, width: 400, height: 1 });
        expect(rects[1]).toMatchObject({ left: 20, top: 123, width: 400, height: 1 });
        expect(rects[2]).toMatchObject({ left: 20, top: 200, width: 300, height: 20 });
        expect(rects[3]).toMatchObject({ left: 180, top: 240, width: 1, height: 24 });
      } finally {
        g.DOMRect = prevDomRect;
      }
    });
  });

  it('tracks notice overflow content bounds (text lines + leading + child elements) and stops at overflow-clipping descendants', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    const notice = doc.el('div', {
      id: 'alert-box',
      attrs: { role: 'alert' },
      rect: makeRect(20, 20, 260, 48),
      style: { overflowX: 'hidden', overflowY: 'hidden', lineHeight: '24px' },
    });
    notice.clientWidth = 260;
    notice.scrollWidth = 340;
    notice.clientHeight = 48;
    notice.scrollHeight = 72;

    const msg = doc.el('span', {
      id: 'alert-msg',
      rect: makeRect(28, 28, 300, 18),
      style: { display: 'inline', lineHeight: '24px' },
    });
    msg.append(new MockText('Payment method expired please update', { clientRects: [makeRect(28, 28, 300, 18)] }));

    // Inner overflow-hidden box cuts off exposeX & exposeY for its children
    const innerClip = doc.el('div', {
      id: 'inner-clip',
      rect: makeRect(28, 48, 100, 16),
      style: { overflowX: 'hidden', overflowY: 'hidden' },
    });
    const hiddenChild = doc.el('span', { id: 'inner-hidden', rect: makeRect(28, 48, 500, 80) });
    innerClip.append(hiddenChild);
    notice.append(msg, innerClip);
    doc.body.append(notice);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      ctx.pageNotices.add(notice as unknown as HTMLElement);
      const tracker = createNoticeContentTracker(ctx, new Set());
      tracker.trackNoticeContent(notice as unknown as HTMLElement);
      tracker.trackNoticeContent(msg as unknown as HTMLElement);
      tracker.trackNoticeContent(innerClip as unknown as HTMLElement);
      tracker.trackNoticeContent(hiddenChild as unknown as HTMLElement);

      const scope = tracker.noticeContent.get(notice as unknown as HTMLElement);
      expect(scope).toBeDefined();
      // msg right=328 exceeds notice right=280; hiddenChild (528) was cut off by innerClip!
      expect(scope!.edges.right).toBe(328);
      // 24px lineHeight over 18px line => leading=6 => half-leading +3px below bottom (46+3=49), or innerClip bottom=64
      expect(scope!.edges.bottom).toBe(64);
      expect(tracker.parentNoticeScope(msg as unknown as HTMLElement)).toBeDefined();
    });
  });

  it('prunes transient fixed toasts while preserving form/main error banners, alerts with actions, and wide banners', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // 1. Transient fixed sonner toast at top-right => pruned (true)
    const toastHost = doc.el('div', { attrs: { 'data-toast-container': '' }, style: { position: 'fixed' } });
    const toast = doc.el('div', {
      id: 't-ok',
      attrs: { role: 'status', 'data-sonner-toast': '' },
      text: 'Saved!',
      rect: makeRect(960, 20, 280, 48),
    });
    toastHost.append(toast);

    // 2. Viewport-edge lightweight status without interactive actions => pruned (true)
    const edgeStatus = doc.el('div', {
      id: 'edge-status',
      attrs: { role: 'status' },
      text: 'Copied',
      rect: makeRect(980, 20, 200, 40),
      style: { position: 'fixed' },
    });

    // 3. Persistent fixed alert with error-summary class => preserved (false)
    const errSummary = doc.el('div', {
      id: 'err-sum',
      className: 'form-error-summary',
      attrs: { role: 'alert' },
      text: '3 fields invalid',
      rect: makeRect(900, 20, 300, 60),
      style: { position: 'fixed' },
    });

    // 4. Status inside <form> => preserved (false)
    const form = doc.el('form');
    const formStatus = doc.el('div', {
      attrs: { role: 'status', 'data-toast-item': '' },
      text: 'Checking...',
      rect: makeRect(40, 40, 200, 36),
      style: { position: 'fixed' },
    });
    form.append(formStatus);

    // 5. Status with an action button (no toast semantics) => preserved (false)
    const actionStatus = doc.el('div', {
      attrs: { role: 'status' },
      rect: makeRect(980, 20, 240, 44),
      style: { position: 'fixed' },
    });
    actionStatus.append(doc.el('button', { text: 'Undo', rect: makeRect(1140, 26, 60, 28) }));

    doc.body.append(toastHost, edgeStatus, errSummary, form, actionStatus);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      expect(isTransientFixedToast(ctx, toast as unknown as HTMLElement, toast.rect, ctx.getStyle(toast as unknown as Element))).toBe(true);
      expect(isTransientFixedToast(ctx, edgeStatus as unknown as HTMLElement, edgeStatus.rect, ctx.getStyle(edgeStatus as unknown as Element))).toBe(true);
      expect(isTransientFixedToast(ctx, errSummary as unknown as HTMLElement, errSummary.rect, ctx.getStyle(errSummary as unknown as Element))).toBe(false);
      expect(isTransientFixedToast(ctx, formStatus as unknown as HTMLElement, formStatus.rect, ctx.getStyle(formStatus as unknown as Element))).toBe(false);
      expect(isTransientFixedToast(ctx, actionStatus as unknown as HTMLElement, actionStatus.rect, ctx.getStyle(actionStatus as unknown as Element))).toBe(false);
    });
  });

  it('prunes overlay shells/dialogs under excludeOverlays while allowing static listbox inside outer popup shell', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const shell = doc.el('div', { id: 'popup-shell', attrs: { 'data-lrp-overlay-shell': '' } });
    const staticListbox = doc.el('div', { id: 'inner-lb', attrs: { role: 'listbox' }, style: { position: 'static' } });
    const nestedMenu = doc.el('div', { id: 'nested-menu', attrs: { role: 'menu' }, style: { position: 'static' } });
    staticListbox.append(nestedMenu);
    const fixedMenu = doc.el('div', { id: 'fixed-menu', attrs: { role: 'menu' }, style: { position: 'fixed' } });
    const inlineList = doc.el('div', { id: 'inline-lb', attrs: { role: 'listbox', 'data-lrp-inline-list': '' } });
    const dialog = doc.el('div', { id: 'sub-dlg', attrs: { role: 'dialog' } });
    shell.append(staticListbox, fixedMenu, inlineList, dialog);
    doc.body.append(shell);

    withMockDom(doc, () => {
      const ctx = createExtractorContext({ excludeOverlays: true });
      ctx.rootScope = shell as unknown as HTMLElement;

      // Root scope itself is never excluded
      expect(shouldExcludeOverlayElement(ctx, shell as unknown as Element, true)).toBe(false);
      // Direct static listbox inside outer popup shell is allowed; nested menu inside listbox is excluded!
      expect(shouldExcludeOverlayElement(ctx, staticListbox as unknown as Element, true)).toBe(false);
      expect(shouldExcludeOverlayElement(ctx, nestedMenu as unknown as Element, true)).toBe(true);
      // Fixed menu & dialog are excluded; inline list is preserved
      expect(shouldExcludeOverlayElement(ctx, fixedMenu as unknown as Element, true)).toBe(true);
      expect(shouldExcludeOverlayElement(ctx, dialog as unknown as Element, true)).toBe(true);
      expect(shouldExcludeOverlayElement(ctx, inlineList as unknown as Element, true)).toBe(false);
      // When excludeOverlays is false, nothing is excluded
      const offCtx = createExtractorContext({ excludeOverlays: false });
      expect(shouldExcludeOverlayElement(offCtx, dialog as unknown as Element, false)).toBe(false);
    });
  });
});
