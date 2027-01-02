import { describe, expect, it } from 'vitest';
import {
  collectChartWitnesses,
  MAX_PLOT_WITNESSES,
} from '../../../src/adapters/web/extractor/page/coverage/chart.js';
import {
  composeAffine,
  discoverReadableFrames,
  mapRectWithAffine,
  MAX_FRAME_DEPTH,
  MAX_VISIBLE_FRAMES,
} from '../../../src/adapters/web/extractor/page/coverage/frames.js';
import {
  buildRootScope,
  collectCoverageAcrossScopes,
  mapWitnessWithMatrix,
} from '../../../src/adapters/web/extractor/page/coverage/index.js';
import {
  collectRecallFacts,
  detectModalOverlayRoot,
  hasBlockingModalBackdropEnhanced,
  shouldRejectSegmentedTrackForButtons,
} from '../../../src/adapters/web/extractor/page/coverage/recall.js';
import {
  buildRealmSelector,
  buildScopeDomIndex,
  createSharedCoverageBudget,
  extractFourCornerRadii,
  parseCornerRadiusPair,
} from '../../../src/adapters/web/extractor/page/coverage/safe-proto.js';
import { makeRect, makeStyle, MockDocument, MockText, withMockDom } from './_helpers.js';

describe('coverage/chart: plot witnesses, tick/legend exclusion boxes, empty states, and clipping', () => {
  it('collects SVG and canvas plot witnesses with border/padding subtraction, tick exclusions, and empty-state status', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // 1. Canvas chart with DOM numeric ticks & legend (empty: 'no')
    const fig1 = doc.el('figure', { id: 'chart-rev', rect: makeRect(20, 20, 360, 220) });
    const canvas = doc.el('canvas', {
      id: 'rev-canvas',
      rect: makeRect(40, 40, 300, 160),
      style: { borderLeftWidth: '2px', borderTopWidth: '2px', paddingLeft: '4px', paddingTop: '4px' },
    });
    const tick1 = doc.el('span', { text: '100k', rect: makeRect(20, 40, 28, 14) });
    const tick2 = doc.el('span', { text: '2026-01', rect: makeRect(60, 205, 48, 14) });
    const legendItem = doc.el('li', { text: 'Direct Sales', rect: makeRect(200, 205, 80, 14) });
    fig1.append(canvas, tick1, tick2, legendItem);

    // 2. SVG chart with empty state text ('暂无数据' -> empty: 'yes')
    const fig2 = doc.el('section', { id: 'chart-empty', attrs: { 'data-chart': 'true' }, rect: makeRect(420, 20, 360, 220) });
    const svg = doc.el('svg', { id: 'empty-svg', rect: makeRect(440, 40, 300, 160) });
    svg.append(
      doc.el('text', { text: '0', rect: makeRect(445, 180, 12, 12) }),
      doc.el('text', { text: '50', rect: makeRect(445, 110, 18, 12) }),
      doc.el('text', { text: '暂无数据', rect: makeRect(550, 110, 60, 16) }),
    );
    fig2.append(svg);

    // 3. Loading chart ([role="progressbar"] -> empty: 'unknown')
    const fig3 = doc.el('div', { id: 'chart-load', attrs: { 'data-chart-plot': 'true' }, rect: makeRect(20, 280, 360, 200) });
    const loadCanvas = doc.el('canvas', { id: 'load-canvas', rect: makeRect(40, 300, 240, 120) });
    fig3.append(loadCanvas, doc.el('div', { attrs: { role: 'progressbar' }, rect: makeRect(100, 340, 40, 40) }));

    // 4. Clipped canvas inside narrow overflow:hidden parent -> skipped
    const clipParent = doc.el('div', { rect: makeRect(420, 280, 150, 120), style: { overflowX: 'hidden', overflowY: 'hidden' } });
    const clippedCanvas = doc.el('canvas', { id: 'clipped-canvas', attrs: { 'data-chart-plot': 'true' }, rect: makeRect(420, 280, 300, 120) });
    clipParent.append(clippedCanvas);

    doc.body.append(fig1, fig2, fig3, clipParent);

    withMockDom(doc, () => {
      const budget = createSharedCoverageBudget();
      const cache = doc.makeCache();
      const domIndex = buildScopeDomIndex(doc.body as unknown as Element, doc as unknown as Document, budget);
      const res = collectChartWitnesses({
        root: doc.body as unknown as Element, doc: doc as unknown as Document, vw: 1280, vh: 800,
        scopeId: 'root', frameId: 'f0', cache, domIndex, budget,
      });
      expect(MAX_PLOT_WITNESSES).toBe(8);
      expect(res.truncated).toBe(false);
      expect(res.witnesses).toHaveLength(3);

      expect(res.witnesses[0].axis).toBe('dom');
      expect(res.witnesses[0].ticks).toBe(2);
      expect(res.witnesses[0].legend).toBe(true);
      expect(res.witnesses[0].empty).toBe('no');
      expect(res.witnesses[0].exclude).toHaveLength(2);
      expect(res.witnesses[0].plot.left).toBe(46); // 40 + borderLeft 2 + paddingLeft 4
      expect(res.witnesses[0].plot.top).toBe(46);

      expect(res.witnesses[1].axis).toBe('svg');
      expect(res.witnesses[1].empty).toBe('yes');

      expect(res.witnesses[2].axis).toBe('explicit');
      expect(res.witnesses[2].empty).toBe('unknown');
    });
  });
});

describe('coverage/frames: affine composition, 4-tier stable frame identity, depth/frame caps, and skips', () => {
  it('composes affine matrices, flips coordinates on scaleX(-1), and records skips for cross-origin/rotated/depth/limit', () => {
    const composed = composeAffine([2, 0, 0, 2, 10, 20], [0.5, 0, 0, 0.5, 5, 10]);
    expect(composed).toEqual([1, 0, 0, 1, 20, 40]);

    const flipped = mapRectWithAffine(
      { left: 10, top: 20, right: 50, bottom: 60, width: 40, height: 40, midX: 30, midY: 40 },
      [-1, 0, 0, 1, 100, 0],
    );
    expect(flipped.left).toBe(50);
    expect(flipped.right).toBe(90);

    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const parentScope = buildRootScope(1280, 800, 'root');

    // Frame 1: same-origin readable with data-testid -> stable tid token
    const childDoc1 = new MockDocument({ vw: 400, vh: 300 });
    childDoc1.body.append(childDoc1.el('h1', { text: 'Sub Panel' }));
    const f1 = doc.el('iframe', { attrs: { 'data-testid': 'embed-a' }, rect: makeRect(40, 50, 400, 300) });
    f1.contentDocument = childDoc1;
    f1.contentWindow = childDoc1.defaultView;

    // Frame 2: cross-origin (contentDocument === null)
    const fCross = doc.el('iframe', { id: 'cross-frame', rect: makeRect(460, 50, 300, 200) });

    // Frame 3: rotated iframe -> skipped as 'rotated-or-perspective'
    const fRot = doc.el('iframe', { id: 'rot-frame', rect: makeRect(40, 370, 300, 200), style: { rotate: '12deg' } });

    // Frame 4: hidden tiny iframe -> skipped as 'hidden'
    const fTiny = doc.el('iframe', { id: 'tiny-frame', rect: makeRect(40, 600, 10, 10) });

    // Frame 5 & 6: duplicate srcdoc skeletons disambiguated with ~2 suffix
    const childDoc2 = new MockDocument({ vw: 300, vh: 200 });
    childDoc2.body.append(childDoc2.el('button', { text: 'Submit token=abc1234567890123 user@example.com' }));
    const fSrcdoc1 = doc.el('iframe', { attrs: { srcdoc: '<button>Submit</button>' }, rect: makeRect(460, 370, 300, 200) });
    fSrcdoc1.contentDocument = childDoc2;
    fSrcdoc1.contentWindow = childDoc2.defaultView;
    const fSrcdoc2 = doc.el('iframe', { attrs: { srcdoc: '<button>Submit</button>' }, rect: makeRect(780, 370, 300, 200) });
    fSrcdoc2.contentDocument = childDoc2;
    fSrcdoc2.contentWindow = childDoc2.defaultView;

    doc.body.append(f1, fCross, fRot, fTiny, fSrcdoc1, fSrcdoc2);

    withMockDom(doc, () => {
      const budget = createSharedCoverageBudget();
      const cache = doc.makeCache();
      const domIndex = buildScopeDomIndex(doc.body as unknown as Element, doc as unknown as Document, budget);
      const res = discoverReadableFrames({
        parentScope, vw: 1280, vh: 800, cache, domIndex, budget, depth: 0, maxDepth: MAX_FRAME_DEPTH, maxFrames: MAX_VISIBLE_FRAMES,
      });
      expect(res.frames).toHaveLength(3);
      expect(res.frames[0].scope.id).toBe('root/frame:tid-embed-a');
      expect(res.frames[0].scope.transform).toEqual([1, 0, 0, 1, 40, 50]);
      expect(res.frames[1].scope.id).toMatch(/^root\/frame:srcdoc-[0-9a-f]{16}$/);
      expect(res.frames[2].scope.id).toBe(`${res.frames[1].scope.id}~2`);
      expect(res.skips.map((s) => s.reason)).toEqual(['cross-origin', 'rotated-or-perspective', 'hidden']);

      // At depth === MAX_FRAME_DEPTH (2), further frames are skipped as 'depth-limit'
      const budgetDeep = createSharedCoverageBudget();
      const deepRes = discoverReadableFrames({
        parentScope, vw: 1280, vh: 800, cache, domIndex, budget: budgetDeep, depth: MAX_FRAME_DEPTH,
      });
      expect(deepRes.frames).toHaveLength(0);
      expect(deepRes.truncated).toBe(true);
      expect(deepRes.skips.every((s) => s.reason === 'depth-limit')).toBe(true);
    });
  });
});

describe('coverage/recall, safe-proto, and index: modal root detection, corner radii, and cross-frame orchestration', () => {
  it('detects centered dialogs, side drawers, edge sheets, blocking backdrops, and recall/buttonCorner facts', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });

    const backdrop = doc.el('div', {
      rect: makeRect(0, 0, 1280, 800),
      style: { position: 'fixed', backgroundColor: 'rgba(15, 23, 42, 0.5)' },
    });
    const drawer = doc.el('div', {
      id: 'edit-drawer',
      attrs: { role: 'dialog', 'aria-modal': 'true' },
      rect: makeRect(880, 0, 400, 800),
      style: { position: 'fixed', backgroundColor: 'rgb(255, 255, 255)' },
    });
    const liCard = doc.el('li', {
      id: 'li-card', rect: makeRect(900, 20, 340, 90),
      style: { backgroundColor: 'rgb(248, 250, 252)', borderRadius: '8px' },
    });
    const ta = doc.el('textarea', { id: 'notes-ta', rect: makeRect(900, 130, 340, 80) });
    const h4 = doc.el('h4', { id: 'sub-h4', text: 'Details', rect: makeRect(900, 220, 200, 24) });
    const ariaTbl = doc.el('div', { id: 'aria-grid', attrs: { role: 'table' }, rect: makeRect(900, 260, 340, 120) });
    const saveBtn = doc.el('button', {
      id: 'drawer-save', text: 'Save', rect: makeRect(900, 400, 100, 36),
      style: { backgroundColor: 'rgb(37, 99, 235)', borderRadius: '6px' },
    });
    drawer.append(liCard, ta, h4, ariaTbl, saveBtn);
    doc.body.append(backdrop, drawer);
    doc.hitMap = (x) => (x < 880 ? [backdrop as unknown as Element] : [drawer as unknown as Element]);

    withMockDom(doc, () => {
      const cache = doc.makeCache();
      expect(hasBlockingModalBackdropEnhanced(drawer as unknown as Element, doc as unknown as Document, 1280, 800, cache)).toBe(true);
      const modal = detectModalOverlayRoot(doc as unknown as Document, 1280, 800, cache);
      expect(modal.modalScope.scopedToModal).toBe(true);
      expect(modal.modalScope.modalKind).toBe('side-drawer');
      expect(modal.modalScope.hasBackdrop).toBe(true);
      expect(modal.modalElement).toBe(drawer);

      const budget = createSharedCoverageBudget();
      const domIndex = buildScopeDomIndex(drawer as unknown as Element, doc as unknown as Document, budget);
      const recall = collectRecallFacts({ scopeId: 'modal', vw: 1280, vh: 800, cache, domIndex, budget });
      expect(recall.recallFacts.map((r) => r.kind)).toEqual(['li-card', 'multiline-textarea', 'heading-h4-or-aria', 'aria-table']);
      expect(recall.buttonCorners).toHaveLength(1);
      expect(recall.buttonCorners[0].radii).toEqual({ tl: 6, tr: 6, br: 6, bl: 6 });

      // shouldRejectSegmentedTrackForButtons rejects 2 independent rounded buttons without selection roles
      const bA = doc.el('button', { rect: makeRect(0, 0, 80, 32), style: { backgroundColor: 'rgb(255,255,255)', borderRadius: '6px' } });
      const bB = doc.el('button', { rect: makeRect(80, 0, 80, 32), style: { backgroundColor: 'rgb(37,99,235)', borderRadius: '6px' } });
      const box = doc.el('div', { style: { backgroundColor: 'rgb(241,245,249)' } });
      expect(shouldRejectSegmentedTrackForButtons(box as unknown as Element, [bA, bB] as unknown as Element[], cache)).toBe(true);
    });
  });

  it('scales overlapping CSS corner radii proportionally, builds 8-level realm selectors, and orchestrates cross-frame coverage', () => {
    expect(parseCornerRadiusPair('calc(10px + 2px)', 100, 40)).toBeNull();
    expect(parseCornerRadiusPair('50% 25%', 100, 40)).toEqual({ rx: 50, ry: 10 });
    // CSS Backgrounds 3 proportional reduction: 40px radius on 40x20 box scales down by factor 20/(40+40) = 0.25 -> 10px
    const scaled = extractFourCornerRadii(makeStyle({ borderRadius: '40px' }), 40, 20);
    expect(scaled).toEqual({ tl: 10, tr: 10, br: 10, bl: 10 });

    const doc = new MockDocument({ vw: 1280, vh: 800 });
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });
    const childDoc = new MockDocument({ vw: 400, vh: 300 });
    childDoc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)' });
    const childBtn = childDoc.el('a', {
      id: 'frame-cta', attrs: { href: '/go' }, rect: makeRect(20, 30, 90, 28),
      style: { color: 'rgb(15, 23, 42)', fontSize: '14px' },
    });
    childBtn.append(new MockText('Open Link', { clientRects: [makeRect(24, 34, 72, 18)] }));
    childDoc.body.append(childBtn);

    const iframe = doc.el('iframe', { id: 'inner-f', rect: makeRect(100, 80, 400, 300) });
    iframe.contentDocument = childDoc;
    iframe.contentWindow = childDoc.defaultView;
    doc.body.append(iframe);

    withMockDom(doc, () => {
      const budget = createSharedCoverageBudget();
      const cache = doc.makeCache();
      const rootScope = buildRootScope(1280, 800, 'root');
      const result = collectCoverageAcrossScopes({
        rootScopeEl: doc.body as unknown as Element,
        doc: doc as unknown as Document,
        win: doc.defaultView as unknown as Window,
        vw: 1280, vh: 800, rootScope, frameId: 'f0', cache, budget,
        includePaint: false, includeChart: false, includeToken: false, includeSticky: false,
      });

      expect(result.scopes).toHaveLength(2);
      expect(result.scopes[1].id).toBe('root/frame:id-inner-f');
      // Child iframe action witness rect is affine-translated by (+100, +80) into root viewport!
      expect(result.witnesses).toHaveLength(1);
      expect(result.witnesses[0].kind).toBe('action');
      expect(result.witnesses[0].subject.rect.left).toBe(120);
      expect(result.witnesses[0].subject.rect.top).toBe(110);

      // mapWitnessWithMatrix drops a witness completely outside frame clip
      const outClip = { left: 0, top: 0, right: 50, bottom: 50, width: 50, height: 50, midX: 25, midY: 25 };
      expect(mapWitnessWithMatrix(result.witnesses[0], [1, 0, 0, 1, 0, 0], outClip)).toBeNull();
      expect(buildRealmSelector(iframe as unknown as Element, budget)).toBe('#inner-f');
    });
  });
});
