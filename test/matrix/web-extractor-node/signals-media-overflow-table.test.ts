import { describe, expect, it } from 'vitest';
import type { ContainerOverflowSignal } from '../../../src/core/types/signals.js';
import { createExtractorContext } from '../../../src/adapters/web/extractor/page/context.js';
import type { SampleResult } from '../../../src/adapters/web/extractor/page/sample.js';
import { collectImageSignals } from '../../../src/adapters/web/extractor/page/signals/media.js';
import { collectProtrusionOverflows } from '../../../src/adapters/web/extractor/page/signals/overflow.js';
import { collectTableColumnDrifts } from '../../../src/adapters/web/extractor/page/signals/table.js';
import type { VisibilityResult } from '../../../src/adapters/web/extractor/page/visibility/cull.js';
import { makeRect, MockDocument, MockElement, MockText, withMockDom } from './_helpers.js';

function makeSampleForDoc(doc: MockDocument, traversableEls: MockElement[] = []): SampleResult {
  const traversable = new WeakSet<Element>(traversableEls as unknown as Element[]);
  return {
    traversable,
    parentNoticeScope: () => null,
    select: <T extends Element = HTMLElement>(sel: string, limit: number, root?: Element) => {
      const scope = (root as unknown as MockElement) ?? doc.body;
      return scope.querySelectorAll(sel).slice(0, limit) as unknown as T[];
    },
  } as unknown as SampleResult;
}

describe('signals/media: broken images, aspect-ratio distortion, object-fit/SVG exemptions, and opaque cover skip', () => {
  it('detects broken and distorted images while exempting object-fit:cover, SVGs, lazy offscreen, and covered broken imgs', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // 1. Broken visible image
    const broken = doc.el('img', { id: 'img-broken', attrs: { src: '/missing.png' }, rect: makeRect(20, 20, 120, 80) });
    broken.complete = true;
    broken.naturalWidth = 0;
    broken.currentSrc = 'https://app.example.test/missing.png';

    // 2. Broken image covered by an opaque sibling card -> skipped!
    const coveredBroken = doc.el('img', { id: 'img-covered', attrs: { src: '/broken2.png' }, rect: makeRect(200, 20, 120, 80) });
    coveredBroken.complete = true;
    coveredBroken.naturalWidth = 0;
    coveredBroken.currentSrc = 'https://app.example.test/broken2.png';
    const coverCard = doc.el('div', { rect: makeRect(190, 10, 140, 100), style: { backgroundColor: 'rgb(255, 255, 255)' } });

    // 3. Stretched aspect ratio (natural 100x100 = 1.0, rendered 200x100 = 2.0 => factor 2.0 >= 1.18)
    const stretched = doc.el('img', { id: 'img-stretch', attrs: { src: '/photo.jpg' }, rect: makeRect(20, 140, 200, 100) });
    stretched.naturalWidth = 100;
    stretched.naturalHeight = 100;
    stretched.currentSrc = 'https://app.example.test/photo.jpg';

    // 4. Same stretched box with object-fit: cover -> healthy!
    const coveredFit = doc.el('img', {
      id: 'img-cover-fit', attrs: { src: '/photo2.jpg' }, rect: makeRect(240, 140, 200, 100),
      style: { objectFit: 'cover' },
    });
    coveredFit.naturalWidth = 100;
    coveredFit.naturalHeight = 100;
    coveredFit.currentSrc = 'https://app.example.test/photo2.jpg';

    // 5. Stretched SVG image -> healthy (SVG exempt)!
    const svgImg = doc.el('img', { id: 'img-svg', attrs: { src: '/logo.svg' }, rect: makeRect(460, 140, 200, 60) });
    svgImg.naturalWidth = 100;
    svgImg.naturalHeight = 100;
    svgImg.currentSrc = 'https://app.example.test/logo.svg';

    doc.body.append(broken, coveredBroken, coverCard, stretched, coveredFit, svgImg);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const vis = {
        candidateElements: [],
        getHitElementsAt: (x: number) =>
          x >= 190 && x <= 330 ? [coverCard as unknown as Element, coveredBroken as unknown as Element] : [broken as unknown as Element],
      } as unknown as VisibilityResult;
      const res = collectImageSignals(ctx, makeSampleForDoc(doc), vis);
      expect(res.imagesTruncated).toBe(false);
      expect(res.distortedImages.map((d) => [d.selector, d.broken, d.aspectRatioFactor])).toEqual([
        ['#img-broken', true, 0],
        ['#img-stretch', false, 2],
      ]);
      expect(res.healthyImages.map((h) => h.selector)).toEqual(['#img-cover-fit', '#img-svg']);
    });
  });
});

describe('signals/overflow: table row protrusion and container text protrusion detection', () => {
  it('captures table/row protrusion and visible text protrusion while ignoring out-of-flow or scrollable-clipped text', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    const card = doc.el('article', { id: 'card-ov', rect: makeRect(20, 20, 240, 120) });
    const tbl = doc.el('table', { id: 'tbl-ov', rect: makeRect(20, 20, 280, 60) }); // protrudes 40px past card right (260)
    const row = doc.el('tr', { id: 'row-ov', rect: makeRect(20, 20, 310, 30) }); // protrudes 30px past table right (300)
    tbl.append(row);

    const pBad = doc.el('p', { id: 'p-protrude', rect: makeRect(30, 90, 220, 20) });
    pBad.append(new MockText('UnbrokenLongTokenProtruding', { clientRects: [makeRect(30, 90, 260, 20)] })); // right=290 > 260 (+30)

    // Out-of-flow position:absolute tooltip text inside card MUST be ignored!
    const absTip = doc.el('span', { id: 'abs-tip', rect: makeRect(200, 90, 120, 20), style: { position: 'absolute' } });
    absTip.append(new MockText('Tooltip', { clientRects: [makeRect(200, 90, 120, 20)] }));

    card.append(tbl, pBad, absTip);
    doc.body.append(card);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      ctx.detectedCardSet.add(card as unknown as HTMLElement);
      const overflows: ContainerOverflowSignal[] = [];
      const vis = { candidateElements: [] } as unknown as VisibilityResult;
      const sample = makeSampleForDoc(doc, [card, tbl, row, pBad, absTip]);
      const res = collectProtrusionOverflows(ctx, sample, vis, overflows, (sig) => overflows.push(sig));

      expect(res.textNodesScanned).toBeGreaterThanOrEqual(1);
      expect(overflows.some((o) => o.kind === 'row-protrusion' && o.offenderSelector === '#tbl-ov' && o.overflowPx === 40)).toBe(true);
      expect(overflows.some((o) => o.kind === 'row-protrusion' && o.offenderSelector === '#row-ov' && o.overflowPx === 30)).toBe(true);
      expect(overflows.some((o) => o.kind === 'text-protrusion' && o.offenderSelector === '#p-protrude' && o.overflowPx === 30)).toBe(true);
      expect(overflows.some((o) => o.offenderSelector === '#abs-tip')).toBe(false);
    });
  });
});

describe('signals/table: table header-vs-body column drift and padding drift cancellation', () => {
  it('detects box column drift >= 2px and single-column inner padding drift while cancelling uniform padding shifts', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const g = globalThis as Record<string, unknown>;
    const prevCell = g.HTMLTableCellElement;
    g.HTMLTableCellElement = MockElement;

    try {
      const tbl = doc.el('table', { id: 'drift-tbl', rect: makeRect(20, 20, 600, 140) });
      const thead = doc.el('thead');
      const htr = doc.el('tr', { rect: makeRect(20, 20, 600, 40) });
      const th0 = doc.el('th', { text: 'Name', rect: makeRect(20, 20, 200, 40), style: { textAlign: 'left', paddingLeft: '8px' } });
      const th1 = doc.el('th', { text: 'Status', rect: makeRect(220, 20, 200, 40), style: { textAlign: 'left', paddingLeft: '8px' } });
      const th2 = doc.el('th', { text: 'Amount', rect: makeRect(420, 20, 180, 40), style: { textAlign: 'right', paddingRight: '8px' } });
      htr.append(th0, th1, th2);
      thead.append(htr);

      const tbody = doc.el('tbody');
      const btr = doc.el('tr', { rect: makeRect(20, 60, 600, 40) });
      // Col 0: box drifts right by +6px (>= 2px) -> reported!
      const td0 = doc.el('td', { text: 'Item', rect: makeRect(26, 60, 194, 40), style: { textAlign: 'left', paddingLeft: '8px' } });
      // Col 1: aligned box, paddingLeft drifts by +8px (only 1 column -> reported!)
      const td1 = doc.el('td', { text: 'OK', rect: makeRect(220, 60, 200, 40), style: { textAlign: 'left', paddingLeft: '16px' } });
      // Col 2: perfectly aligned
      const td2 = doc.el('td', { text: '$10', rect: makeRect(420, 60, 180, 40), style: { textAlign: 'right', paddingRight: '8px' } });
      btr.append(td0, td1, td2);
      tbody.append(btr);
      tbl.append(thead, tbody);
      doc.body.append(tbl);

      withMockDom(doc, () => {
        const ctx = createExtractorContext();
        const drifts = collectTableColumnDrifts(ctx, makeSampleForDoc(doc));
        expect(drifts).toHaveLength(2);
        expect(drifts[0]).toMatchObject({ columnIndex: 0, headerLabel: 'Name', leftDeltaPx: 6 });
        expect(drifts[1]).toMatchObject({ columnIndex: 1, headerLabel: 'Status', leftDeltaPx: 8, rightDeltaPx: 0 });
      });
    } finally {
      if (prevCell === undefined) delete g.HTMLTableCellElement;
      else g.HTMLTableCellElement = prevCell;
    }
  });
});
