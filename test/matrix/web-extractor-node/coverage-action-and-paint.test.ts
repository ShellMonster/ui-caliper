import { describe, expect, it } from 'vitest';
import {
  collectActionWitnesses,
  MAX_ACTION_WITNESSES,
} from '../../../src/adapters/web/extractor/page/coverage/action.js';
import {
  collectPaintWitnesses,
  MAX_COVER_CANDIDATES,
  MAX_COVER_RAYS,
} from '../../../src/adapters/web/extractor/page/coverage/paint.js';
import {
  buildScopeDomIndex,
  createSharedCoverageBudget,
} from '../../../src/adapters/web/extractor/page/coverage/safe-proto.js';
import { makeRect, makeStyle, MockComment, MockDocument, MockText, withMockDom } from './_helpers.js';

const SOLID_BORDER = {
  borderTopWidth: '1px', borderRightWidth: '1px', borderBottomWidth: '1px', borderLeftWidth: '1px',
  borderTopStyle: 'solid', borderRightStyle: 'solid', borderBottomStyle: 'solid', borderLeftStyle: 'solid',
  borderTopColor: 'rgb(203, 213, 225)', borderRightColor: 'rgb(203, 213, 225)',
  borderBottomColor: 'rgb(203, 213, 225)', borderLeftColor: 'rgb(203, 213, 225)',
};

describe('coverage/action: priority queue, Item 687 colorRgb/cssBgRgb SSOT, prose/clear/placeholder filters', () => {
  it('prioritizes borderless action links over walled buttons and populates uniform colorRgb and cssBgRgb', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });

    const walledBtn = doc.el('button', {
      id: 'btn-walled',
      rect: makeRect(20, 20, 120, 36),
      style: { ...SOLID_BORDER, backgroundColor: 'rgb(37, 99, 235)', color: 'rgb(255, 255, 255)', fontSize: '14px', fontWeight: '600' },
    });
    walledBtn.append(new MockText('Save Changes', { clientRects: [makeRect(32, 29, 96, 18)] }));

    const ghostLink = doc.el('a', {
      id: 'lnk-ghost',
      attrs: { href: '/reset' },
      rect: makeRect(160, 26, 90, 24),
      style: { color: 'rgb(30, 64, 175)', fontSize: '14px', fontWeight: '500' },
    });
    ghostLink.append(new MockText('Reset All', { clientRects: [makeRect(164, 29, 70, 18)] }));

    doc.body.append(walledBtn, ghostLink);

    withMockDom(doc, () => {
      const budget = createSharedCoverageBudget();
      const cache = doc.makeCache();
      const domIndex = buildScopeDomIndex(doc.body as unknown as Element, doc as unknown as Document, budget);
      // With maxWitnesses: 1, high-priority ghost link claims the slot before walled <button>!
      const capped = collectActionWitnesses({
        doc: doc as unknown as Document, vw: 1280, vh: 800, scopeId: 'root', frameId: 'f0',
        cache, domIndex, budget, maxWitnesses: 1,
      });
      expect(MAX_ACTION_WITNESSES).toBe(160);
      expect(capped.truncated).toBe(true);
      expect(capped.witnesses).toHaveLength(1);
      expect(capped.witnesses[0].subject.selector).toBe('#lnk-ghost');
      expect(capped.witnesses[0].wall).toBe(false);
      expect(capped.witnesses[0].colorRgb).toEqual([30, 64, 175]);
      expect(capped.witnesses[0].cssBgRgb).toEqual([255, 255, 255]);

      // Uncapped collects both in original DOM order
      const budget2 = createSharedCoverageBudget();
      const full = collectActionWitnesses({
        doc: doc as unknown as Document, vw: 1280, vh: 800, scopeId: 'root', frameId: 'f0',
        cache, domIndex, budget: budget2,
      });
      expect(full.witnesses.map((w) => w.subject.selector)).toEqual(['#btn-walled', '#lnk-ghost']);
      expect(full.witnesses[0].colorRgb).toEqual([255, 255, 255]);
      expect(full.witnesses[0].cssBgRgb).toEqual([37, 99, 235]);
    });
  });

  it('excludes inline prose links, neutral field-placeholder triggers, clear glyphs, and occluded actions while keeping chromatic CTAs', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });

    // 1. Inline prose link inside <p> with >=10 sibling chars (comments ignored) -> excluded
    const proseP = doc.el('p', { rect: makeRect(20, 20, 400, 24) });
    proseP.append(new MockComment('marker'), new MockText('Read our detailed '), doc.el('a', {
      id: 'prose-link', attrs: { href: '/docs' }, rect: makeRect(140, 20, 60, 20),
    }).append(new MockText('docs', { clientRects: [makeRect(140, 22, 40, 16)] })));

    // 2. Neutral bordered combobox placeholder trigger -> excluded
    const comboTrig = doc.el('button', {
      id: 'combo-placeholder',
      attrs: { role: 'combobox', 'aria-haspopup': 'listbox' },
      rect: makeRect(20, 60, 180, 36),
      style: { ...SOLID_BORDER, backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(148, 163, 184)', justifyContent: 'space-between' },
    });
    comboTrig.append(new MockText('Select status', { clientRects: [makeRect(32, 69, 90, 18)] }));

    // 3. Chromatic danger bordered CTA button (left-aligned) -> MUST be kept!
    const dangerBtn = doc.el('button', {
      id: 'danger-cta',
      rect: makeRect(220, 60, 140, 36),
      style: {
        borderTopWidth: '1px', borderRightWidth: '1px', borderBottomWidth: '1px', borderLeftWidth: '1px',
        borderTopStyle: 'solid', borderRightStyle: 'solid', borderBottomStyle: 'solid', borderLeftStyle: 'solid',
        borderTopColor: 'rgb(220, 38, 38)', borderRightColor: 'rgb(220, 38, 38)',
        borderBottomColor: 'rgb(220, 38, 38)', borderLeftColor: 'rgb(220, 38, 38)',
        backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(220, 38, 38)', textAlign: 'left',
      },
    });
    dangerBtn.append(new MockText('Delete Item', { clientRects: [makeRect(232, 69, 90, 18)] }));

    // 4. Single clear glyph '×' button -> excluded
    const dismissBtn = doc.el('button', { id: 'btn-dismiss', rect: makeRect(380, 60, 28, 28) });
    dismissBtn.append(new MockText('×', { clientRects: [makeRect(388, 65, 12, 18)] }));

    // 5. Action hidden behind solid non-overlay sibling -> excluded
    const coveredBtn = doc.el('button', { id: 'btn-covered', rect: makeRect(20, 120, 110, 36) });
    coveredBtn.append(new MockText('Hidden Action', { clientRects: [makeRect(30, 129, 90, 18)] }));
    const opaqueCover = doc.el('div', {
      id: 'opaque-cover', rect: makeRect(20, 120, 120, 40),
      style: { backgroundColor: 'rgb(255, 255, 255)', position: 'relative' },
    });

    // 6. Button with leading icon overlapping left of text -> trims line rect cleanly outside icon!
    const iconBtn = doc.el('button', { id: 'btn-with-icon', rect: makeRect(20, 180, 140, 36) });
    const iconImg = doc.el('img', { rect: makeRect(28, 190, 16, 16) });
    iconBtn.append(iconImg, new MockText('Export', { clientRects: [makeRect(28, 189, 80, 18)] }));

    doc.body.append(proseP, comboTrig, dangerBtn, dismissBtn, coveredBtn, opaqueCover, iconBtn);
    doc.hitMap = (_x, y) => (y >= 120 && y <= 160 ? [opaqueCover as unknown as Element, coveredBtn as unknown as Element] : []);

    withMockDom(doc, () => {
      const budget = createSharedCoverageBudget();
      const cache = doc.makeCache();
      const domIndex = buildScopeDomIndex(doc.body as unknown as Element, doc as unknown as Document, budget);
      const res = collectActionWitnesses({
        doc: doc as unknown as Document, vw: 1280, vh: 800, scopeId: 'root', frameId: 'f0', cache, domIndex, budget,
      });
      expect(res.witnesses.map((w) => w.subject.selector)).toEqual(['#danger-cta', '#btn-with-icon']);
      // Line rect on #btn-with-icon trimmed past icon right edge (28 + 16 = 44)
      expect(res.witnesses[1].lines[0].left).toBe(44);
      expect(res.witnesses[1].lines[0].width).toBe(64);
    });
  });

  it('uses conservative minFontSize when mixed spans cross WCAG large-text threshold (24px)', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });
    const mixedBtn = doc.el('button', { id: 'btn-mixed-wcag', rect: makeRect(20, 20, 180, 44), style: { fontSize: '14px' } });
    const smallSpan = doc.el('span', { style: { fontSize: '14px', fontWeight: '400' } });
    smallSpan.append(new MockText('Save', { clientRects: [makeRect(30, 32, 40, 18)] }));
    const bigSpan = doc.el('span', { style: { fontSize: '26px', fontWeight: '700' } });
    bigSpan.append(new MockText('NOW', { clientRects: [makeRect(78, 28, 60, 26)] }));
    mixedBtn.append(smallSpan, bigSpan);
    doc.body.append(mixedBtn);

    withMockDom(doc, () => {
      const budget = createSharedCoverageBudget();
      const cache = doc.makeCache();
      const domIndex = buildScopeDomIndex(doc.body as unknown as Element, doc as unknown as Document, budget);
      const res = collectActionWitnesses({
        doc: doc as unknown as Document, vw: 1280, vh: 800, scopeId: 'root', frameId: 'f0', cache, domIndex, budget,
      });
      expect(res.witnesses).toHaveLength(1);
      expect(res.witnesses[0].size).toBe(14);
      expect(res.witnesses[0].weight).toBe(400);
    });
  });
});

describe('coverage/paint: Item 687 Phase D #8 center-ray early-exit, solid/image front opacity, and caps', () => {
  it('early-exits on unoccluded center ray without consuming coverCandidates budget (1 ray total)', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const card = doc.el('div', { id: 'card-clean', rect: makeRect(20, 20, 300, 120) });
    const p = doc.el('p', { id: 'clean-p', rect: makeRect(30, 30, 200, 24) });
    p.append(new MockText('Unoccluded headline text', { clientRects: [makeRect(30, 32, 180, 18)] }));
    card.append(p);
    doc.body.append(card);
    doc.hitMap = () => [p as unknown as Element, card as unknown as Element];

    withMockDom(doc, () => {
      const budget = createSharedCoverageBudget();
      const cache = doc.makeCache();
      const domIndex = buildScopeDomIndex(doc.body as unknown as Element, doc as unknown as Document, budget);
      const res = collectPaintWitnesses({
        root: doc.body as unknown as Element, doc: doc as unknown as Document, win: doc.defaultView as unknown as Window,
        vw: 1280, vh: 800, scopeId: 'root', frameId: 'f0', cache, domIndex, budget,
      });
      expect(res.witnesses).toHaveLength(0);
      expect(budget.coverRays).toBe(1);
      expect(budget.coverCandidates).toBe(0);
    });
  });

  it('emits solid and decoded-alpha image cover witnesses when >= 3 dispersed rays and >= 90% line area are occluded', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const card = doc.el('section', { id: 'card-occ', rect: makeRect(20, 20, 320, 180) });

    // Case 1: solid opaque sibling occluding text
    const textA = doc.el('p', { id: 'subj-a', rect: makeRect(30, 30, 160, 24) });
    textA.append(new MockText('Covered by solid', { clientRects: [makeRect(30, 32, 140, 18)] }));
    const frontSolid = doc.el('div', {
      id: 'front-solid', rect: makeRect(25, 25, 170, 34),
      style: { backgroundColor: 'rgb(255, 255, 255)' },
    });

    // Case 2: opaque <img> front verified via decoded-alpha canvas sampling
    const textB = doc.el('p', { id: 'subj-b', rect: makeRect(30, 90, 160, 24) });
    textB.append(new MockText('Covered by image', { clientRects: [makeRect(30, 92, 140, 18)] }));
    const frontImg = doc.el('img', { id: 'front-img', rect: makeRect(25, 85, 170, 34) });
    frontImg.complete = true;
    frontImg.naturalWidth = 32;
    frontImg.naturalHeight = 32;

    // Case 3: pointer-events: none subject MUST be skipped
    const peNone = doc.el('p', { id: 'pe-none', rect: makeRect(30, 150, 160, 24), style: { pointerEvents: 'none' } });
    peNone.append(new MockText('Ignored pointer-none', { clientRects: [makeRect(30, 152, 140, 18)] }));

    card.append(textA, frontSolid, textB, frontImg, peNone);
    doc.body.append(card);

    doc.createCanvasOverride = () => ({
      width: 0,
      height: 0,
      getContext: () => ({
        drawImage: () => {},
        getImageData: (_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4).fill(255),
        }),
      }),
    });

    doc.hitMap = (_x, y) => {
      if (y < 70) return [frontSolid as unknown as Element, textA as unknown as Element];
      if (y < 130) return [frontImg as unknown as Element, textB as unknown as Element];
      return [frontSolid as unknown as Element, peNone as unknown as Element];
    };

    withMockDom(doc, () => {
      const budget = createSharedCoverageBudget();
      const cache = doc.makeCache();
      const domIndex = buildScopeDomIndex(doc.body as unknown as Element, doc as unknown as Document, budget);
      const res = collectPaintWitnesses({
        root: doc.body as unknown as Element, doc: doc as unknown as Document, win: doc.defaultView as unknown as Window,
        vw: 1280, vh: 800, scopeId: 'root', frameId: 'f0', cache, domIndex, budget,
      });
      expect(MAX_COVER_CANDIDATES).toBe(64);
      expect(MAX_COVER_RAYS).toBe(1536);
      expect(res.witnesses).toHaveLength(2);
      expect(res.witnesses[0].subject.selector).toBe('#subj-a');
      expect(res.witnesses[0].front.selector).toBe('#front-solid');
      expect(res.witnesses[0].opaque).toBe('solid');
      expect(res.witnesses[0].sameFront).toBe(5);
      expect(res.witnesses[1].subject.selector).toBe('#subj-b');
      expect(res.witnesses[1].opaque).toBe('decoded-alpha');
      expect(budget.coverCandidates).toBe(2);
    });
  });

  it('rejects fixed/dialog/semi-transparent fronts and respects maxCandidates/maxRays budget truncation', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const card = doc.el('div', { rect: makeRect(20, 20, 300, 140) });
    const p1 = doc.el('p', { rect: makeRect(30, 30, 160, 24) });
    p1.append(new MockText('Under fixed banner', { clientRects: [makeRect(30, 32, 140, 18)] }));
    const fixedFront = doc.el('div', { rect: makeRect(25, 25, 170, 34), style: { position: 'fixed', backgroundColor: 'rgb(0, 0, 0)' } });

    const p2 = doc.el('p', { rect: makeRect(30, 80, 160, 24) });
    p2.append(new MockText('Under semi scrim', { clientRects: [makeRect(30, 82, 140, 18)] }));
    const semiFront = doc.el('div', { rect: makeRect(25, 75, 170, 34), style: { backgroundColor: 'rgba(0, 0, 0, 0.5)' } });

    card.append(p1, fixedFront, p2, semiFront);
    doc.body.append(card);
    doc.hitMap = (_x, y) => (y < 65 ? [fixedFront as unknown as Element, p1 as unknown as Element] : [semiFront as unknown as Element, p2 as unknown as Element]);

    withMockDom(doc, () => {
      const budget = createSharedCoverageBudget();
      const cache = doc.makeCache();
      const domIndex = buildScopeDomIndex(doc.body as unknown as Element, doc as unknown as Document, budget);
      const res = collectPaintWitnesses({
        root: doc.body as unknown as Element, doc: doc as unknown as Document, win: doc.defaultView as unknown as Window,
        vw: 1280, vh: 800, scopeId: 'root', frameId: 'f0', cache, domIndex, budget, maxCandidates: 1,
      });
      expect(res.witnesses).toHaveLength(0);
      expect(res.truncated).toBe(true);
    });
  });
});
