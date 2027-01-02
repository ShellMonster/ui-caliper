import { describe, expect, it } from 'vitest';
import {
  isSegmentedTrack,
  tryClassifySegmented,
} from '../../../src/adapters/web/extractor/page/classify/segment.js';
import {
  createExtractorContext,
  type CandidateElement,
} from '../../../src/adapters/web/extractor/page/context.js';
import { makeRect, makeStyle, MockDocument, withMockDom } from './_helpers.js';

const B1 = {
  borderTopWidth: '1px', borderBottomWidth: '1px', borderLeftWidth: '1px', borderRightWidth: '1px',
  borderTopStyle: 'solid', borderBottomStyle: 'solid', borderLeftStyle: 'solid', borderRightStyle: 'solid',
  borderTopColor: 'rgb(203, 213, 225)', borderBottomColor: 'rgb(203, 213, 225)',
  borderLeftColor: 'rgb(203, 213, 225)', borderRightColor: 'rgb(203, 213, 225)',
};

function makeBtnTrack(
  doc: MockDocument,
  opts: {
    w: number; h?: number; radius?: number; gapX?: number; vDiff?: number;
    role?: string; count?: number; childW?: number; style?: Record<string, string>;
    childAttrs?: Record<string, string>; activeBg?: string; activeRadius?: number;
  },
) {
  const h = opts.h ?? 34;
  const count = opts.count ?? 2;
  const gapX = opts.gapX ?? 0;
  const vDiff = opts.vDiff ?? 0;
  const childW = opts.childW ?? Math.floor((opts.w - gapX * (count - 1)) / count);
  const track = doc.el('div', {
    attrs: opts.role ? { role: opts.role } : {},
    rect: makeRect(20, 20, opts.w, h),
    style: { ...B1, borderRadius: `${opts.radius ?? 4}px`, ...(opts.style ?? {}) },
  });
  for (let i = 0; i < count; i++) {
    const x = 20 + i * (childW + gapX);
    const y = 20 + (i === 1 ? vDiff : 0);
    const bg = i === 0 && opts.activeBg ? opts.activeBg : 'rgba(0, 0, 0, 0)';
    track.append(doc.el('button', {
      text: `B${i}`,
      attrs: opts.childAttrs ?? {},
      rect: makeRect(x, y, childW, h - 4),
      style: { backgroundColor: bg, borderRadius: `${opts.activeRadius ?? 4}px` },
    }));
  }
  doc.body.append(track);
  return track;
}

function makeLinkPillTrack(
  doc: MockDocument,
  opts: {
    w: number; h?: number; radius?: number; gapX?: number; vDiff?: number;
    count?: number; childW?: number; activeRadius?: number;
  },
) {
  const h = opts.h ?? 34;
  const count = opts.count ?? 2;
  const gapX = opts.gapX ?? 4;
  const vDiff = opts.vDiff ?? 0;
  const childW = opts.childW ?? 70;
  const track = doc.el('div', {
    rect: makeRect(20, 20, opts.w, h),
    style: { backgroundColor: 'rgb(241, 245, 249)', borderRadius: `${opts.radius ?? 6}px` },
  });
  for (let i = 0; i < count; i++) {
    track.append(doc.el('a', {
      text: `L${i}`,
      attrs: { href: `#${i}` },
      rect: makeRect(24 + i * (childW + gapX), 24 + (i === 1 ? vDiff : 0), childW, 26),
      style: i === 0
        ? { backgroundColor: 'rgb(255, 255, 255)', borderRadius: `${opts.activeRadius ?? 4}px` }
        : { backgroundColor: 'rgba(0, 0, 0, 0)' },
    }));
  }
  doc.body.append(track);
  return track;
}

function makeStepper(doc: MockDocument, w: number, h: number, midText: string) {
  const el = doc.el('div', { rect: makeRect(20, 20, w, h), style: { ...B1, borderRadius: '4px' } });
  el.append(
    doc.el('button', { text: '-', rect: makeRect(20, 20, 32, h) }),
    doc.el('span', { text: midText, rect: makeRect(52, 20, Math.max(10, w - 64), h) }),
    doc.el('button', { text: '+', rect: makeRect(20 + w - 32, 20, 32, h) }),
  );
  doc.body.append(el);
  return el;
}

describe('classify/segment knife-edges: selection, surface chrome, tilesTrack, button rows, steppers, and link pills', () => {
  it('verifies shouldRejectSegmentedTrackForButtons guard, aria-selected without tablist, border/shadow chrome, and tryClassify false path', () => {
    const doc = new MockDocument();
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });

    // Submit button paired with plain button where only submit has distinct bg:
    // without shouldRejectSegmentedTrackForButtons, hasSelection() would see 1 active bg and return true!
    const submitPair = doc.el('div', {
      rect: makeRect(20, 20, 200, 34),
      style: { ...B1, borderRadius: '4px', backgroundColor: 'rgb(241, 245, 249)' },
    });
    submitPair.append(
      doc.el('button', { text: 'Cancel', rect: makeRect(20, 20, 100, 34), style: { backgroundColor: 'rgb(241, 245, 249)' } }),
      doc.el('button', { text: 'Submit', attrs: { type: 'submit' }, rect: makeRect(120, 20, 100, 34), style: { backgroundColor: 'rgb(37, 99, 235)', borderRadius: '4px' } }),
    );

    // Non-tablist track whose children all carry aria-selected (no distinct active bg) -> passes via L33!
    const ariaOnly = makeBtnTrack(doc, { w: 180, radius: 4, childAttrs: { 'aria-selected': 'false' } });

    // Border width knife-edges: 0.9px fails (< 1px), 1px passes
    const thinTop = makeBtnTrack(doc, { w: 180, role: 'tablist', style: { borderTopWidth: '0.9px', backgroundColor: 'rgba(0,0,0,0)' } });
    const thinBot = makeBtnTrack(doc, { w: 180, role: 'tablist', style: { borderBottomWidth: '0.9px', backgroundColor: 'rgba(0,0,0,0)' } });

    // Shadow-only track (no border, no bg, overflow:hidden clips): boxShadow.length === 4 fails vs 5 passes
    const shadow4 = makeBtnTrack(doc, {
      w: 180, role: 'tablist',
      style: { borderTopWidth: '0px', borderBottomWidth: '0px', backgroundColor: 'rgba(0,0,0,0)', overflowX: 'hidden', boxShadow: '1234' },
    });
    const shadow5 = makeBtnTrack(doc, {
      w: 180, role: 'tablist',
      style: { borderTopWidth: '0px', borderBottomWidth: '0px', backgroundColor: 'rgba(0,0,0,0)', overflowX: 'hidden', boxShadow: '12345' },
    });

    doc.body.append(submitPair);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      expect(isSegmentedTrack(ctx, submitPair as unknown as HTMLElement, submitPair.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, ariaOnly as unknown as HTMLElement, ariaOnly.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, thinTop as unknown as HTMLElement, thinTop.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, thinBot as unknown as HTMLElement, thinBot.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, shadow4 as unknown as HTMLElement, shadow4.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, shadow5 as unknown as HTMLElement, shadow5.rect)).toBe(true);

      const segSet = new Set<HTMLElement>();
      const seen = new Set<HTMLElement>();
      const cands: CandidateElement[] = [];
      expect(tryClassifySegmented(ctx, submitPair as unknown as HTMLElement, submitPair.rect, segSet, seen, cands)).toBe(false);
      expect(cands).toHaveLength(0);
    });
  });

  it('locks button-row knife-edges (radius 3/4, width 480/481, gapX -3/-2/2/3, vDiff 4/5) and tilesTrack (12/13, 0.89/0.90, 0-width)', () => {
    const doc = new MockDocument();
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });

    const r3 = makeBtnTrack(doc, { w: 200, radius: 3, role: 'tablist' });
    const r4 = makeBtnTrack(doc, { w: 200, radius: 4, role: 'tablist' });
    // Non-tiling (childW=100 * 2 = 200 < 0.9 * 480) isolates rect.width <= 480 knife-edge!
    const w480 = makeBtnTrack(doc, { w: 480, radius: 4, role: 'tablist', childW: 100 });
    const w481 = makeBtnTrack(doc, { w: 481, radius: 4, role: 'tablist', childW: 100 });
    const gapNeg3 = makeBtnTrack(doc, { w: 200, radius: 4, role: 'tablist', gapX: -3 });
    const gapNeg2 = makeBtnTrack(doc, { w: 200, radius: 4, role: 'tablist', gapX: -2 });
    const gapPos2 = makeBtnTrack(doc, { w: 200, radius: 4, role: 'tablist', gapX: 2 });
    const gapPos3 = makeBtnTrack(doc, { w: 200, radius: 4, role: 'tablist', gapX: 3 });
    const vDiff4 = makeBtnTrack(doc, { w: 200, radius: 4, role: 'tablist', vDiff: 4 });
    const vDiff5 = makeBtnTrack(doc, { w: 200, radius: 4, role: 'tablist', vDiff: 5 });

    // tilesTrack exact knife-edges (width=600 > 480)
    const tile12 = makeBtnTrack(doc, { w: 600, radius: 4, role: 'tablist', count: 12, childW: 50 });
    const tile13 = makeBtnTrack(doc, { w: 600, radius: 4, role: 'tablist', count: 13, childW: 46 });
    const tile90 = makeBtnTrack(doc, { w: 600, radius: 4, role: 'tablist', count: 6, childW: 90 }); // sum = 540 === 0.9 * 600
    const tile89 = makeBtnTrack(doc, { w: 600, radius: 4, role: 'tablist', count: 6, childW: 89 }); // sum = 534 < 540
    const tileZeroW = doc.el('div', { attrs: { role: 'tablist' }, rect: makeRect(20, 20, 600, 34), style: { ...B1, borderRadius: '4px' } });
    tileZeroW.append(
      doc.el('button', { text: 'A', rect: makeRect(20, 20, 600, 34) }),
      doc.el('button', { text: 'B', rect: makeRect(620, 20, 0, 34) }),
    );
    doc.body.append(tileZeroW);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      expect(isSegmentedTrack(ctx, r3 as unknown as HTMLElement, r3.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, r4 as unknown as HTMLElement, r4.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, w480 as unknown as HTMLElement, w480.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, w481 as unknown as HTMLElement, w481.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, gapNeg3 as unknown as HTMLElement, gapNeg3.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, gapNeg2 as unknown as HTMLElement, gapNeg2.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, gapPos2 as unknown as HTMLElement, gapPos2.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, gapPos3 as unknown as HTMLElement, gapPos3.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, vDiff4 as unknown as HTMLElement, vDiff4.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, vDiff5 as unknown as HTMLElement, vDiff5.rect)).toBe(false);

      expect(isSegmentedTrack(ctx, tile12 as unknown as HTMLElement, tile12.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, tile13 as unknown as HTMLElement, tile13.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, tile90 as unknown as HTMLElement, tile90.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, tile89 as unknown as HTMLElement, tile89.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, tileZeroW as unknown as HTMLElement, tileZeroW.rect)).toBe(false);
    });
  });

  it('locks stepper knife-edges (w 180/181, h 42/43, text 6/7) and rounded link-pill knife-edges (r 5/6, activeR 3.9/4, w 320/321, count 5/6, gap -3/-2/12/13, vDiff 6/7)', () => {
    const doc = new MockDocument();
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });

    const stW180 = makeStepper(doc, 180, 34, '123456');
    const stW181 = makeStepper(doc, 181, 34, '123456');
    const stH42 = makeStepper(doc, 140, 42, '123456');
    const stH43 = makeStepper(doc, 140, 43, '123456');
    const stTxt7 = makeStepper(doc, 140, 34, '1234567');

    const lpR5 = makeLinkPillTrack(doc, { w: 200, radius: 5 });
    const lpR6 = makeLinkPillTrack(doc, { w: 200, radius: 6 });
    const lpActR3 = makeLinkPillTrack(doc, { w: 200, radius: 6, activeRadius: 3.9 });
    const lpActR4 = makeLinkPillTrack(doc, { w: 200, radius: 6, activeRadius: 4 });
    // Non-tiling (2 * 70 = 140 < 0.9 * 320) isolates rect.width <= 320!
    const lpW320 = makeLinkPillTrack(doc, { w: 320, radius: 6, childW: 70 });
    const lpW321 = makeLinkPillTrack(doc, { w: 321, radius: 6, childW: 70 });
    const lpCnt5 = makeLinkPillTrack(doc, { w: 320, radius: 6, count: 5, childW: 50 });
    const lpCnt6 = makeLinkPillTrack(doc, { w: 320, radius: 6, count: 6, childW: 45 });
    const lpGapNeg3 = makeLinkPillTrack(doc, { w: 200, radius: 6, gapX: -3 });
    const lpGapNeg2 = makeLinkPillTrack(doc, { w: 200, radius: 6, gapX: -2 });
    const lpGap12 = makeLinkPillTrack(doc, { w: 200, radius: 6, gapX: 12 });
    const lpGap13 = makeLinkPillTrack(doc, { w: 200, radius: 6, gapX: 13 });
    const lpV6 = makeLinkPillTrack(doc, { w: 200, radius: 6, vDiff: 6 });
    const lpV7 = makeLinkPillTrack(doc, { w: 200, radius: 6, vDiff: 7 });

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      expect(isSegmentedTrack(ctx, stW180 as unknown as HTMLElement, stW180.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, stW181 as unknown as HTMLElement, stW181.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, stH42 as unknown as HTMLElement, stH42.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, stH43 as unknown as HTMLElement, stH43.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, stTxt7 as unknown as HTMLElement, stTxt7.rect)).toBe(false);

      expect(isSegmentedTrack(ctx, lpR5 as unknown as HTMLElement, lpR5.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, lpR6 as unknown as HTMLElement, lpR6.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, lpActR3 as unknown as HTMLElement, lpActR3.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, lpActR4 as unknown as HTMLElement, lpActR4.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, lpW320 as unknown as HTMLElement, lpW320.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, lpW321 as unknown as HTMLElement, lpW321.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, lpCnt5 as unknown as HTMLElement, lpCnt5.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, lpCnt6 as unknown as HTMLElement, lpCnt6.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, lpGapNeg3 as unknown as HTMLElement, lpGapNeg3.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, lpGapNeg2 as unknown as HTMLElement, lpGapNeg2.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, lpGap12 as unknown as HTMLElement, lpGap12.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, lpGap13 as unknown as HTMLElement, lpGap13.rect)).toBe(false);
      expect(isSegmentedTrack(ctx, lpV6 as unknown as HTMLElement, lpV6.rect)).toBe(true);
      expect(isSegmentedTrack(ctx, lpV7 as unknown as HTMLElement, lpV7.rect)).toBe(false);
    });
  });
});
