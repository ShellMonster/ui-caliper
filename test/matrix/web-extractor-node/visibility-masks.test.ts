import { describe, expect, it } from 'vitest';
import {
  createExtractorContext,
  type CandidateElement,
} from '../../../src/adapters/web/extractor/page/context.js';
import { collectOpticalOcclusionMasks } from '../../../src/adapters/web/extractor/page/visibility/masks.js';
import { toBoxRect } from '../../../src/adapters/web/page-shared/realm.js';
import { makeRect, MockDocument, withMockDom } from './_helpers.js';

describe('visibility/masks: optical occlusion masks and collateral foreground ratio fallback', () => {
  it('emits optical occlusion masks for fixed/sticky foreground overlays and deduplicates identical intersections', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    const btn = doc.el('button', { id: 'covered-btn', text: 'Submit', rect: makeRect(100, 100, 120, 40) });
    const card = doc.el('div', { id: 'clean-card', rect: makeRect(300, 100, 200, 100) });
    const switchCtrl = doc.el('button', { id: 'sw-skip', rect: makeRect(550, 100, 40, 20) });

    // Opaque sticky header covering top half of btn (y = 80..120 -> intersection 100..220 x 100..120 = 50% area >= 5%)
    const stickyBar = doc.el('div', {
      id: 'sticky-hdr',
      rect: makeRect(0, 80, 1280, 40),
      style: { position: 'sticky', backgroundColor: 'rgb(255, 255, 255)' },
    });

    doc.body.append(btn, card, switchCtrl, stickyBar);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const cands: CandidateElement[] = [
        { el: btn as unknown as HTMLElement, kind: 'control', subKind: 'button', rect: toBoxRect(btn.rect) },
        { el: card as unknown as HTMLElement, kind: 'card', subKind: 'card', hasDistinctSurface: true, rect: toBoxRect(card.rect) },
        { el: switchCtrl as unknown as HTMLElement, kind: 'control', subKind: 'button', controlTag: 'switch', rect: toBoxRect(switchCtrl.rect) },
      ];
      const idMap = new WeakMap<HTMLElement, string>([
        [btn as unknown as HTMLElement, 'A-1'],
        [card as unknown as HTMLElement, 'A-2'],
        [switchCtrl as unknown as HTMLElement, 'A-3'],
      ]);
      const res = collectOpticalOcclusionMasks(ctx, cands, idMap, (x, y) => {
        if (x >= 100 && x <= 220 && y <= 120) return [stickyBar as unknown as Element, btn as unknown as Element];
        return [card as unknown as Element];
      });

      // switchCtrl is excluded from optical probe candidates; btn and card are probed
      expect(res.probedOpticalAtomIds).toEqual(['A-1', 'A-2']);
      expect(res.opticalOcclusions).toHaveLength(1);
      expect(res.opticalOcclusions[0]).toMatchObject({
        left: 100,
        top: 100,
        right: 220,
        bottom: 120,
        width: 120,
        height: 20,
      });
    });
  });

  it('routes occlusion to opticalOccludedRatioByEl when masking would collaterally blot a foreground candidate', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    const backBtn = doc.el('button', { id: 'back-btn', text: 'Back', rect: makeRect(100, 100, 120, 40) });
    const floatingPanel = doc.el('div', {
      id: 'float-panel',
      rect: makeRect(80, 90, 200, 120),
      style: { position: 'fixed', backgroundColor: 'rgb(255, 255, 255)' },
    });
    const frontBtn = doc.el('button', { id: 'front-btn', text: 'Front', rect: makeRect(110, 105, 100, 32) });
    floatingPanel.append(frontBtn);
    doc.body.append(backBtn, floatingPanel);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const cands: CandidateElement[] = [
        { el: backBtn as unknown as HTMLElement, kind: 'control', subKind: 'button', rect: toBoxRect(backBtn.rect) },
        { el: frontBtn as unknown as HTMLElement, kind: 'control', subKind: 'button', rect: toBoxRect(frontBtn.rect) },
      ];
      const idMap = new WeakMap<HTMLElement, string>([
        [backBtn as unknown as HTMLElement, 'A-back'],
        [frontBtn as unknown as HTMLElement, 'A-front'],
      ]);
      const res = collectOpticalOcclusionMasks(ctx, cands, idMap, (x, y) => {
        if (x >= 80 && x <= 280 && y >= 90 && y <= 210) {
          return [floatingPanel as unknown as Element, backBtn as unknown as Element];
        }
        return [];
      });

      // Because frontBtn lives inside floatingPanel and overlaps backBtn's intersection box,
      // masks are withheld to protect frontBtn and backBtn gets opticalOccludedRatioByEl = 1!
      expect(res.opticalOcclusions).toHaveLength(0);
      expect(res.opticalOccludedRatioByEl.get(backBtn as unknown as HTMLElement)).toBe(1);
    });
  });
});
