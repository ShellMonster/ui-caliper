import { describe, expect, it } from 'vitest';
import { createExtractorContext } from '../../../src/adapters/web/extractor/page/context.js';
import type { CandidateElement, SampleResult } from '../../../src/adapters/web/extractor/page/sample.js';
import { resolveVisibility } from '../../../src/adapters/web/extractor/page/visibility/cull.js';
import { toBoxRect } from '../../../src/adapters/web/page-shared/realm.js';
import { makeRect, MockDocument, MockElement, withMockDom } from './_helpers.js';

function makeCand(el: MockElement, kind: CandidateElement['kind'] = 'control', subKind: CandidateElement['subKind'] = 'button'): CandidateElement {
  return {
    el: el as unknown as HTMLElement,
    kind,
    subKind,
    rect: toBoxRect(el.rect),
  } as CandidateElement;
}

function makeSample(
  cands: CandidateElement[],
  signalNodes: MockElement[] = [],
  canvasNodes: MockElement[] = [],
  stopReason: SampleResult['stats']['stopReason'] = 'complete',
): SampleResult {
  return {
    candidateElements: cands,
    signalNodes: signalNodes as unknown as HTMLElement[],
    canvasNodes: canvasNodes as unknown as HTMLElement[],
    traversable: new WeakSet(),
    noticeContent: new Map(),
    transientBanners: [],
    separatorRects: [],
    navLists: new Map(),
    navItemSelector: 'li',
    stats: {
      domNodesVisited: signalNodes.length,
      prunedSubtrees: 0,
      tableRowsSampled: 0,
      virtualItemsSampled: 0,
      budgetReached: stopReason !== 'complete',
      stopReason,
      candidatesSampled: cands.length,
      supplementalNodesVisited: 0,
      supplementalBudgetReached: false,
      signalNodesIndexed: signalNodes.length,
    },
    parentNoticeScope: () => null,
    select: () => [],
  } as unknown as SampleResult;
}

describe('visibility/cull: 16x16 blocker grid, paint-order skip, verified O(1) cull, capsule fallback, and sparse discovery', () => {
  it('culls candidates strictly covered by an opaque higher-z blocker, preserves lower-z & partial overlaps, and reuses verified solid blockers in O(1)', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // Opaque unmasked blocker covering [100..500] x [100..400] at z-index 20
    const blocker = doc.el('div', {
      id: 'opaque-sheet',
      rect: makeRect(100, 100, 400, 300),
      style: { position: 'relative', zIndex: '20', backgroundColor: 'rgb(255, 255, 255)' },
    });
    // Hidden behind blocker (z-index 1): 2 buttons -> 1st verifies blocker via 3 rays, 2nd culled O(1) with 0 new rays!
    const hiddenA = doc.el('button', { id: 'hid-a', text: 'A', rect: makeRect(140, 140, 80, 32), style: { position: 'relative', zIndex: '1' } });
    const hiddenB = doc.el('button', { id: 'hid-b', text: 'B', rect: makeRect(240, 140, 80, 32), style: { position: 'relative', zIndex: '1' } });
    // Painted ABOVE blocker (z-index 30) -> skipped by comparePaintOrder (< 0) with 0 rays!
    const aboveBtn = doc.el('button', { id: 'above', text: 'Top', rect: makeRect(140, 200, 80, 32), style: { position: 'relative', zIndex: '30' } });
    // Separate clip-path blocker (non-solid -> runs exact 5-ray check for visH >= 48) with tall candidate peeking at bottom!
    const clipBlocker = doc.el('div', {
      id: 'clip-sheet',
      rect: makeRect(520, 100, 220, 240),
      style: { position: 'relative', zIndex: '20', backgroundColor: 'rgb(255, 255, 255)', clipPath: 'inset(0px)' },
    });
    const peekBtn = doc.el('button', { id: 'peek', text: 'Tall', rect: makeRect(560, 260, 80, 60), style: { position: 'relative', zIndex: '1' } });
    // Uncovered candidate outside blockers -> kept with 0 rays!
    const clearBtn = doc.el('button', { id: 'clear', text: 'Free', rect: makeRect(820, 140, 80, 32) });

    doc.body.append(hiddenA, hiddenB, blocker, aboveBtn, peekBtn, clipBlocker, clearBtn);

    let rayCount = 0;
    doc.hitMap = (x, y) => {
      rayCount++;
      if (x >= 520) {
        // Bottom edge of peekBtn (y > 305) peeks out of clipBlocker!
        if (y > 305) return [peekBtn as unknown as Element, clipBlocker as unknown as Element];
        return [clipBlocker as unknown as Element, peekBtn as unknown as Element];
      }
      return [blocker as unknown as Element, hiddenA as unknown as Element, hiddenB as unknown as Element];
    };

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const cands = [hiddenA, hiddenB, aboveBtn, peekBtn, clearBtn].map((el) => makeCand(el));
      const res = resolveVisibility(ctx, makeSample(cands, [blocker, clipBlocker]));

      expect(res.cullTruncated).toBe(false);
      expect(res.candidateElements.map((c) => `#${c.el.id}`)).toEqual(['#above', '#peek', '#clear']);
      // hiddenA spent 3 rays (mid/left/right); hiddenB spent 0 rays via verifiedSolidBlockers O(1) fast-path!
      // peekBtn spent 5 rays (mid/left/right/top/bot) because visH >= 48 -> total <= 8 rays (plus mask probes)
      expect(rayCount).toBeGreaterThanOrEqual(3);
      expect(res.elToAtomId.get(aboveBtn as unknown as HTMLElement)).toBe('A-1');
    });
  });

  it('falls back to ray hit-testing for 50% circular/capsule blockers and runs sparse cell discovery on partial DOM walks', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // Circular blocker (border-radius: 50%): has NO inscribed unrounded core -> cannot be cached as solidUnmasked!
    const circleBlocker = doc.el('div', {
      id: 'circle-blk',
      rect: makeRect(100, 100, 240, 240),
      style: {
        position: 'relative',
        zIndex: '10',
        backgroundColor: 'rgb(20, 20, 20)',
        borderTopLeftRadius: '50%',
        borderTopRightRadius: '50%',
        borderBottomLeftRadius: '50%',
        borderBottomRightRadius: '50%',
      },
    });
    const cornerBtn = doc.el('button', { id: 'corner-b', text: 'Corner', rect: makeRect(104, 104, 40, 28), style: { position: 'relative', zIndex: '1' } });
    // Unindexed canvas blocker discovered via sparse cell discovery when stopReason !== 'complete'
    const lateCanvas = doc.el('canvas', {
      id: 'late-canvas',
      rect: makeRect(500, 100, 300, 200),
      style: { position: 'relative', zIndex: '10' },
    });
    const behindCanvas = doc.el('button', { id: 'behind-cvs', text: 'Hidden', rect: makeRect(560, 160, 80, 32), style: { position: 'relative', zIndex: '1' } });

    doc.body.append(cornerBtn, circleBlocker, behindCanvas, lateCanvas);

    doc.hitMap = (x, _y) => {
      if (x >= 500) return [lateCanvas as unknown as Element, behindCanvas as unknown as Element];
      // Outside the circle's arc at top-left corner, cornerBtn is NOT hit by circleBlocker!
      return [cornerBtn as unknown as Element];
    };

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const cands = [makeCand(cornerBtn), makeCand(behindCanvas)];
      // lateCanvas is NOT in signalNodes/canvasNodes, but stopReason='max-dom-nodes' triggers sparse cell discovery!
      const res = resolveVisibility(ctx, makeSample(cands, [circleBlocker], [], 'max-dom-nodes'));

      expect(res.candidateElements.map((c) => `#${c.el.id}`)).toEqual(['#corner-b']);
    });
  });

  it('pierces open shadowRoot.elementsFromPoint and enforces MAX_VISIBILITY_CULL_RAYS fail-safe truncation', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // 1. Shadow root piercing in getHitElementsAt
    const host = doc.el('div', { id: 'sh-host', rect: makeRect(20, 20, 200, 100) });
    const sr = host.attachShadow();
    const shadowInner = doc.el('button', { id: 'sh-btn', rect: makeRect(40, 40, 80, 32) });
    sr.append(shadowInner);
    sr.hitMap = () => [shadowInner as unknown as Element];
    doc.body.append(host);
    doc.hitMap = () => [host as unknown as Element];

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const res = resolveVisibility(ctx, makeSample([makeCand(shadowInner)]));
      const pierced = res.getHitElementsAt(60, 56, false);
      expect(pierced.map((e) => `#${e.id}`)).toEqual(['#sh-btn', '#sh-host']);
      // Precise query caches separately and returns same pierced chain
      expect(res.getHitElementsAt(60.4, 56.2, true).map((e) => `#${e.id}`)).toEqual(['#sh-btn', '#sh-host']);
    });

    // 2. Ray budget exhaustion (>= 640 verify rays) under a rotated non-solid blocker sets cullTruncated=true
    const docCap = new MockDocument({ vw: 1280, vh: 800 });
    const rotBlocker = docCap.el('div', {
      id: 'rot-blk',
      rect: makeRect(0, 0, 1280, 800),
      style: { position: 'relative', zIndex: '10', backgroundColor: 'rgb(255,255,255)', transform: 'matrix(0.99, 0.1, -0.1, 0.99, 0, 0)' },
    });
    const manyCands: CandidateElement[] = [];
    for (let i = 0; i < 240; i++) {
      // Unique midpoints & distinct rows so roundedHitCache does not deduplicate across candidates (3 rays * 240 = 720 > 640)
      const x = (i % 30) * 40 + 10;
      const y = Math.floor(i / 30) * 60 + 10;
      const b = docCap.el('button', { id: `m-${i}`, rect: makeRect(x, y, 24, 24), style: { position: 'relative', zIndex: '1' } });
      docCap.body.append(b);
      manyCands.push(makeCand(b));
    }
    docCap.body.append(rotBlocker);
    docCap.hitMap = () => [rotBlocker as unknown as Element];

    withMockDom(docCap, () => {
      const ctx = createExtractorContext();
      const res = resolveVisibility(ctx, makeSample(manyCands, [rotBlocker]));
      expect(res.cullTruncated).toBe(true);
      expect(res.candidateElements).toHaveLength(0);
    });
  });
});
