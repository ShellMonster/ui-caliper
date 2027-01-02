import { describe, expect, it } from 'vitest';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import { createExtractorContext } from '../../../src/adapters/web/extractor/page/context.js';
import type { CandidateElement, SampleResult } from '../../../src/adapters/web/extractor/page/sample.js';
import { collectOccludedControls } from '../../../src/adapters/web/extractor/page/signals/occlusion.js';
import type { VisibilityResult } from '../../../src/adapters/web/extractor/page/visibility/cull.js';
import { toBoxRect } from '../../../src/adapters/web/page-shared/realm.js';
import { makeRect, MockDocument, MockElement, withMockDom } from './_helpers.js';

function makeSample(doc: MockDocument, bars: MockElement[]): SampleResult {
  return {
    select: () => bars as unknown as HTMLElement[],
  } as unknown as SampleResult;
}

describe('signals/occlusion: sticky/fixed bar occlusion, heading textLineRects union, paint-order, and caps', () => {
  it('detects sticky-header and fixed-overlay occlusion, uses heading textLineRects, and exempts pointer-events:none headings painted above', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    const stickyHdr = doc.el('header', {
      id: 'sticky-top',
      text: 'Top Bar',
      rect: makeRect(0, 0, 1280, 64),
      style: { position: 'sticky', top: '0px', backgroundColor: 'rgb(255, 255, 255)', zIndex: '10' },
    });
    const fixedFoot = doc.el('div', {
      id: 'fixed-banner',
      text: 'Bottom Bar',
      rect: makeRect(0, 720, 1280, 80),
      style: { position: 'fixed', bottom: '0px', backgroundColor: 'rgb(15, 23, 42)', zIndex: '5' },
    });
    // Transparent or overlay-pruned bars must be excluded
    const transparentBar = doc.el('nav', {
      id: 'ghost-bar',
      rect: makeRect(0, 0, 1280, 64),
      style: { position: 'fixed', backgroundColor: 'rgba(0,0,0,0)' },
    });
    const modalBar = doc.el('div', {
      id: 'modal-bar',
      attrs: { role: 'dialog' },
      rect: makeRect(0, 0, 1280, 64),
      style: { position: 'fixed', backgroundColor: 'rgb(255,255,255)' },
    });

    // 1. Control button occluded by stickyHdr (top=40..76 overlaps 0..64 -> depth=24)
    const occBtn = doc.el('button', { id: 'occ-btn', text: 'Create', rect: makeRect(40, 40, 120, 36) });

    // 2. Heading whose outer box overlaps stickyHdr, but tight textLineRects is BELOW stickyHdr (y=70..94) -> NOT occluded!
    const safeHeading = doc.el('h2', { id: 'safe-h2', text: 'Section', rect: makeRect(200, 40, 300, 60) });

    // 3. Pointer-events:none heading painted ABOVE fixedFoot (zIndex 20 > 5) -> exempted via comparePaintOrder!
    const aboveHeading = doc.el('h3', {
      id: 'above-h3',
      text: 'Watermark',
      rect: makeRect(40, 730, 220, 32),
      style: { position: 'relative', zIndex: '20', pointerEvents: 'none' },
    });

    // 4. Control inside stickyHdr itself -> descendant exempted
    const hdrBtn = doc.el('button', { id: 'hdr-btn', text: 'Menu', rect: makeRect(20, 14, 80, 36) });
    stickyHdr.append(hdrBtn);

    // 5. Control overlapping fixedFoot (y=700..740 -> depth=20)
    const footBtn = doc.el('button', { id: 'foot-btn', text: 'Next', rect: makeRect(400, 700, 100, 40) });

    doc.body.append(stickyHdr, fixedFoot, transparentBar, modalBar, occBtn, safeHeading, aboveHeading, footBtn);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const cands: CandidateElement[] = [
        { el: occBtn as unknown as HTMLElement, kind: 'control', subKind: 'button', rect: toBoxRect(occBtn.rect) } as CandidateElement,
        { el: safeHeading as unknown as HTMLElement, kind: 'heading', rect: toBoxRect(safeHeading.rect) } as CandidateElement,
        { el: aboveHeading as unknown as HTMLElement, kind: 'heading', rect: toBoxRect(aboveHeading.rect) } as CandidateElement,
        { el: hdrBtn as unknown as HTMLElement, kind: 'control', subKind: 'button', rect: toBoxRect(hdrBtn.rect) } as CandidateElement,
        { el: footBtn as unknown as HTMLElement, kind: 'control', subKind: 'button', rect: toBoxRect(footBtn.rect) } as CandidateElement,
      ];
      const atoms: VisualAtom[] = cands.map((c, idx) => ({
        id: `A-${idx}`,
        kind: c.kind,
        subKind: c.subKind,
        tag: c.el.tagName.toLowerCase(),
        label: c.el.id,
        selector: `#${c.el.id}`,
        regionId: 'r1',
        rect: c.rect,
        ancestorAtomIds: [],
        ...(c.el === (safeHeading as unknown as HTMLElement)
          ? { textLineRects: [toBoxRect(makeRect(200, 70, 120, 24))] }
          : {}),
      }));
      const vis = {
        candidateElements: cands,
        fixedOverlayRootSet: new Set(),
        getFixedOverlayGroupId: () => undefined,
        getHitElementsAt: (_x: number, y: number) =>
          y < 100 ? [stickyHdr as unknown as Element, occBtn as unknown as Element] : [fixedFoot as unknown as Element, footBtn as unknown as Element],
      } as unknown as VisibilityResult;

      const res = collectOccludedControls(ctx, makeSample(doc, [stickyHdr, fixedFoot, transparentBar, modalBar]), vis, atoms);
      expect(res.map((s) => [s.occludedSelector, s.occluderSelector, s.reason, s.overlapDepthPx])).toEqual([
        ['#occ-btn', '#sticky-top', 'sticky-header', 24],
        ['#foot-btn', '#fixed-banner', 'fixed-overlay', 20],
      ]);
    });
  });

  it('ranks top-12 largest bars and enforces MAX_OCCLUDED_CONTROLS (12) cap', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const bars: MockElement[] = [];
    for (let i = 0; i < 14; i++) {
      // Bar 0 is huge (1280x100), bars 1..13 are smaller
      const b = doc.el('div', {
        id: `bar-${i}`,
        rect: makeRect(0, 0, i === 0 ? 1280 : 400 + i * 10, i === 0 ? 100 : 30),
        style: { position: 'fixed', backgroundColor: 'rgb(255, 255, 255)' },
      });
      bars.push(b);
      doc.body.append(b);
    }

    const cands: CandidateElement[] = [];
    const atoms: VisualAtom[] = [];
    for (let i = 0; i < 16; i++) {
      const btn = doc.el('button', { id: `btn-${i}`, text: `B${i}`, rect: makeRect(20 + i * 60, 40, 50, 40) });
      doc.body.append(btn);
      cands.push({ el: btn as unknown as HTMLElement, kind: 'control', subKind: 'button', rect: toBoxRect(btn.rect) } as CandidateElement);
      atoms.push({
        id: `A-${i}`, kind: 'control', subKind: 'button', tag: 'button', label: `B${i}`, selector: `#btn-${i}`,
        regionId: 'r1', rect: toBoxRect(btn.rect), ancestorAtomIds: [],
      });
    }

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const vis = {
        candidateElements: cands,
        fixedOverlayRootSet: new Set(),
        getFixedOverlayGroupId: () => undefined,
        getHitElementsAt: () => [bars[0] as unknown as Element],
      } as unknown as VisibilityResult;

      const res = collectOccludedControls(ctx, makeSample(doc, bars), vis, atoms);
      expect(res).toHaveLength(12);
      expect(res[0].occluderSelector).toBe('#bar-0');
    });
  });
});
