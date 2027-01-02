import { describe, expect, it } from 'vitest';
import { createExtractorContext } from '../../../src/adapters/web/extractor/page/context.js';
import {
  measureCardContentBounds,
  resolveCornerDismissButton,
  resolveFlexStretched,
  resolveMainWorkspaceCanvas,
  resolveMediaOrCodeCard,
} from '../../../src/adapters/web/extractor/page/project/card.js';
import type { CandidateElement } from '../../../src/adapters/web/extractor/page/sample.js';
import { toBoxRect } from '../../../src/adapters/web/page-shared/realm.js';
import { makeRect, MockDocument, MockElement, MockText, withMockDom } from './_helpers.js';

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

describe('project/card: workspace canvas, flex stretch, card content bounds, corner dismiss SVGs, and media/code cards', () => {
  it('resolves main workspace canvas and direct/pass-through flex-stretched cards', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    const mainEl = doc.el('main', { rect: makeRect(240, 64, 960, 640) });
    const bigInner = doc.el('div', { rect: makeRect(260, 80, 700, 500) }); // >=50% vw, >=55% vh
    const smallInner = doc.el('div', { rect: makeRect(260, 80, 300, 200) });
    mainEl.append(bigInner, smallInner);

    // Column flex with flexGrow: 1
    const colFlex = doc.el('div', { style: { display: 'flex', flexDirection: 'column' }, rect: makeRect(0, 0, 400, 400) });
    const growCard = doc.el('div', { style: { flexGrow: '1' }, rect: makeRect(0, 0, 400, 200) });
    colFlex.append(growCard);

    // Grid stretch with single-child wrapper pass-through next to equal-height peer
    const grid = doc.el('div', { style: { display: 'grid', alignItems: 'stretch' }, rect: makeRect(0, 420, 600, 180) });
    const wrap1 = doc.el('div', { rect: makeRect(0, 420, 280, 180), style: { alignSelf: 'auto' } });
    const cardInWrap = doc.el('div', { rect: makeRect(0, 420, 280, 180) });
    wrap1.append(cardInWrap);
    const peerCol = doc.el('div', { rect: makeRect(300, 420, 280, 180) });
    grid.append(wrap1, peerCol);

    doc.body.append(mainEl, colFlex, grid);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      expect(resolveMainWorkspaceCanvas(ctx, makeCand(mainEl, 'card'), false, false)).toBe(true);
      expect(resolveMainWorkspaceCanvas(ctx, makeCand(bigInner, 'card'), false, false)).toBe(true);
      expect(resolveMainWorkspaceCanvas(ctx, makeCand(smallInner, 'card'), false, false)).toBeUndefined();
      expect(resolveMainWorkspaceCanvas(ctx, makeCand(mainEl, 'card'), true, false)).toBeUndefined();

      expect(resolveFlexStretched(ctx, makeCand(growCard, 'card'), ctx.getStyle(growCard as unknown as Element))).toBe(true);
      expect(resolveFlexStretched(ctx, makeCand(cardInWrap, 'card'), ctx.getStyle(cardInWrap as unknown as Element))).toBe(true);
    });
  });

  it('measures card content bounds with flush top media, flush header/footer bars, and outside list markers (LTR & RTL)', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // 1. Card with flush top cover image + body copy
    const mediaCard = doc.el('article', { rect: makeRect(20, 20, 300, 260), style: { backgroundColor: 'rgb(255,255,255)' } });
    const coverImg = doc.el('img', { rect: makeRect(20, 20, 300, 140) });
    const bodyText = doc.el('p', { text: 'Summary copy', rect: makeRect(36, 176, 268, 60) });
    mediaCard.append(coverImg, bodyText);

    // 2. Card with flush tinted header (rawPadBottom >= 8) & separate card with flush bordered footer (rawPadTop >= 8)
    const hdrCard = doc.el('section', { rect: makeRect(340, 20, 300, 200), style: { backgroundColor: 'rgb(255,255,255)' } });
    const hdr = doc.el('header', {
      rect: makeRect(340, 20, 300, 48),
      style: { backgroundColor: 'rgb(241, 245, 249)', paddingTop: '12px', paddingLeft: '16px', paddingRight: '16px' },
    });
    hdr.append(doc.el('h3', { text: 'Title', rect: makeRect(356, 32, 120, 24) }));
    const midBody = doc.el('div', { text: 'Content', rect: makeRect(356, 84, 268, 120) }); // bottom=204 -> rawPadBottom=16 >= 8
    hdrCard.append(hdr, midBody);

    const ftrCard = doc.el('section', { rect: makeRect(660, 20, 300, 200), style: { backgroundColor: 'rgb(255,255,255)' } });
    const ftrBody = doc.el('div', { text: 'Body', rect: makeRect(676, 36, 268, 110) }); // rawPadTop=16 >= 8
    const ftr = doc.el('footer', {
      rect: makeRect(660, 168, 300, 52),
      style: { borderTopWidth: '1px', borderTopStyle: 'solid', paddingBottom: '12px', paddingLeft: '16px', paddingRight: '16px' },
    });
    ftr.append(doc.el('button', { text: 'Action', rect: makeRect(860, 180, 84, 28) }));
    ftrCard.append(ftrBody, ftr);

    // 3. Card with outside-marker <ul> list in LTR (shifts effL left to absorb marker gutter)
    const listCard = doc.el('div', { rect: makeRect(20, 300, 300, 140), style: { backgroundColor: 'rgb(255,255,255)' } });
    const ul = doc.el('ul', { rect: makeRect(56, 316, 248, 100) }); // leftPad=36, rightPad=16 -> excess=20
    const li = doc.el('li', {
      text: 'Bullet item',
      rect: makeRect(56, 316, 248, 24),
      style: { listStyleType: 'disc', listStylePosition: 'outside', fontSize: '14px' },
    });
    ul.append(li);
    ul.querySelector = (sel: string) => (sel === ':scope > li' ? li : null);
    listCard.append(ul);

    // 4. Empty card returns undefined contentBounds
    const emptyCard = doc.el('div', { rect: makeRect(340, 300, 200, 100) });
    doc.body.append(mediaCard, hdrCard, ftrCard, listCard, emptyCard);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const m1 = measureCardContentBounds(ctx, makeCand(mediaCard, 'card'), ctx.getStyle(mediaCard as unknown as Element));
      expect(m1.hasFlushTopMedia).toBe(true);
      expect(m1.contentBounds).toEqual({ left: 20, top: 20, right: 320, bottom: 236 });

      const m2 = measureCardContentBounds(ctx, makeCand(hdrCard, 'card'), ctx.getStyle(hdrCard as unknown as Element));
      expect(m2.hasFlushTopMedia).toBe(false);
      expect(m2.contentBounds).toEqual({ left: 356, top: 32, right: 624, bottom: 204 });

      const mFtr = measureCardContentBounds(ctx, makeCand(ftrCard, 'card'), ctx.getStyle(ftrCard as unknown as Element));
      expect(mFtr.contentBounds).toEqual({ left: 676, top: 36, right: 944, bottom: 208 });

      const m3 = measureCardContentBounds(ctx, makeCand(listCard, 'card'), ctx.getStyle(listCard as unknown as Element));
      expect(m3.contentBounds!.left).toBeLessThan(56);
      expect(m3.contentBounds!.left).toBeGreaterThanOrEqual(20);

      expect(measureCardContentBounds(ctx, makeCand(emptyCard, 'card'), ctx.getStyle(emptyCard as unknown as Element)).contentBounds).toBeUndefined();
    });
  });

  it('classifies corner dismiss buttons via Unicode glyph, explicit label precedence, SVG crossing/4-quadrant X, and rejects chevrons/help', () => {
    const testCorner = (opts: {
      inDialog?: boolean;
      rtl?: boolean;
      text?: string;
      ariaLabel?: string;
      svgLines?: Array<[number, number, number, number]>;
      svgPathD?: string;
      svgWithCircle?: boolean;
      btnPos?: DOMRect;
    }) => {
      const doc = new MockDocument({ vw: 1280, vh: 800 });
      const card = doc.el('div', {
        attrs: opts.inDialog ? { role: 'dialog' } : {},
        rect: makeRect(100, 100, 400, 260),
        style: { direction: opts.rtl ? 'rtl' : 'ltr' },
      });
      const defaultRect = opts.rtl ? makeRect(112, 112, 28, 28) : makeRect(460, 112, 28, 28);
      const btn = doc.el('button', {
        text: opts.text ?? '',
        attrs: opts.ariaLabel ? { 'aria-label': opts.ariaLabel } : {},
        rect: opts.btnPos ?? defaultRect,
        style: { position: 'absolute' },
      });
      if (opts.svgLines || opts.svgPathD || opts.svgWithCircle) {
        const svg = doc.el('svg', { rect: makeRect(0, 0, 16, 16) });
        if (opts.svgWithCircle) svg.append(doc.el('circle'));
        if (opts.svgLines) {
          for (const [x1, y1, x2, y2] of opts.svgLines) {
            svg.append(doc.el('line', { attrs: { x1: String(x1), y1: String(y1), x2: String(x2), y2: String(y2) } }));
          }
        }
        if (opts.svgPathD) {
          svg.append(doc.el('path', { attrs: { d: opts.svgPathD } }));
        }
        btn.append(svg);
      }
      card.append(btn);
      doc.body.append(card);
      return withMockDom(doc, () => {
        const ctx = createExtractorContext();
        ctx.detectedCardSet.add(card as unknown as HTMLElement);
        return resolveCornerDismissButton(
          ctx,
          makeCand(btn, 'control', 'button', { controlTag: 'icon-button' }),
          ctx.getStyle(btn as unknown as Element),
          opts.text ?? '',
        );
      });
    };

    // Unicode close glyph & RTL corner placement
    expect(testCorner({ text: '×' })).toBe(true);
    expect(testCorner({ text: '✕', rtl: true })).toBe(true);
    // Explicit dismiss verb beats object noun ("Close settings") while "Help" / "Settings" rejected
    expect(testCorner({ ariaLabel: 'Close settings' })).toBe(true);
    expect(testCorner({ ariaLabel: 'Help' })).toBeUndefined();
    expect(testCorner({ ariaLabel: 'Settings' })).toBeUndefined();
    // 2-line interior-crossing X accepted; endpoint-touching chevron rejected; SVG with <circle> rejected
    expect(testCorner({ svgLines: [[2, 2, 14, 14], [14, 2, 2, 14]] })).toBe(true);
    expect(testCorner({ svgLines: [[5, 2, 11, 8], [11, 8, 5, 14]] })).toBeUndefined();
    expect(testCorner({ svgLines: [[2, 2, 14, 14], [14, 2, 2, 14]], svgWithCircle: true })).toBeUndefined();
    // 2-move path crossing X & closed 4-quadrant Material-style X silhouette accepted; chevron path rejected
    expect(testCorner({ svgPathD: 'M2 2 L14 14 M14 2 L2 14' })).toBe(true);
    expect(testCorner({ svgPathD: 'M5 2 L11 8 M11 8 L5 14' })).toBeUndefined();
    const closedX = 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12Z';
    expect(testCorner({ svgPathD: closedX })).toBe(true);
    // Unlabeled corner icon inside dialog accepted, outside dialog rejected
    expect(testCorner({ inDialog: true })).toBe(true);
    expect(testCorner({ inDialog: false })).toBeUndefined();
    // Non-corner position (bottom half) rejected
    expect(testCorner({ text: '×', btnPos: makeRect(460, 220, 28, 28) })).toBeUndefined();
  });

  it('classifies visible media/code cards (<canvas>, <svg>, <pre>) and ignores hidden/collapsed/tiny media', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    const canvasCard = doc.el('div', { rect: makeRect(20, 20, 300, 180) });
    canvasCard.append(doc.el('canvas', { rect: makeRect(30, 30, 200, 100) }));

    const preCard = doc.el('div', { rect: makeRect(340, 20, 300, 180) });
    preCard.append(doc.el('pre', { rect: makeRect(350, 30, 240, 80) }));

    // SVG hidden inside computed matrix(0,0,0,0,0,0) wrapper must NOT mark card as media card
    const hiddenSvgCard = doc.el('div', { rect: makeRect(20, 220, 300, 180) });
    const collapsed = doc.el('div', { style: { transform: 'matrix(0, 0, 0, 0, 0, 0)' }, rect: makeRect(30, 230, 200, 100) });
    collapsed.append(doc.el('svg', { rect: makeRect(30, 230, 200, 100) }));
    hiddenSvgCard.append(collapsed);

    // Tiny 16x16 icon SVG does NOT mark card as media/chart card
    const kpiCard = doc.el('div', { rect: makeRect(340, 220, 300, 180) });
    kpiCard.append(doc.el('svg', { rect: makeRect(356, 236, 16, 16) }));

    doc.body.append(canvasCard, preCard, hiddenSvgCard, kpiCard);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      expect(resolveMediaOrCodeCard(ctx, makeCand(canvasCard, 'card'))).toBe(true);
      expect(resolveMediaOrCodeCard(ctx, makeCand(preCard, 'card'))).toBe(true);
      expect(resolveMediaOrCodeCard(ctx, makeCand(hiddenSvgCard, 'card'))).toBeUndefined();
      expect(resolveMediaOrCodeCard(ctx, makeCand(kpiCard, 'card'))).toBeUndefined();
    });
  });
});
