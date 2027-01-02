import { describe, expect, it } from 'vitest';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import { createExtractorContext } from '../../../src/adapters/web/extractor/page/context.js';
import type { SampleResult } from '../../../src/adapters/web/extractor/page/sample.js';
import { collectTransientChromeOcclusions } from '../../../src/adapters/web/extractor/page/signals/transient-occlusion.js';
import type { VisibilityResult } from '../../../src/adapters/web/extractor/page/visibility/cull.js';
import { toBoxRect } from '../../../src/adapters/web/page-shared/realm.js';
import { makeRect, MockDocument, MockElement, withMockDom } from './_helpers.js';

describe('signals/transient-occlusion: non-modal toast/snackbar occlusion of bottom-bar, top-bar, and FAB chrome', () => {
  it('detects transient snackbar visually and hit-ray occluding bottom-bar CTA and FAB chrome', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // Persistent bottom bar with Save button
    const bottomBar = doc.el('div', { rect: makeRect(0, 728, 1280, 72), style: { position: 'fixed', zIndex: '10' } });
    const saveBtn = doc.el('button', { id: 'bottom-save', text: 'Save', rect: makeRect(1040, 744, 120, 40) });
    bottomBar.append(saveBtn);

    // Floating FAB button
    const fab = doc.el('button', {
      id: 'help-fab', text: '?', rect: makeRect(1180, 720, 56, 56),
      style: { position: 'fixed', zIndex: '10' },
    });

    // Live fixed snackbar banner painted ABOVE (z-index: 50) overlapping saveBtn
    const snackbar = doc.el('div', {
      id: 'undo-toast',
      text: 'Item archived',
      attrs: { role: 'status' },
      rect: makeRect(980, 736, 260, 48),
      style: { position: 'fixed', zIndex: '50', backgroundColor: 'rgb(15, 23, 42)' },
    });

    doc.body.append(bottomBar, fab, snackbar);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const sample = {
        transientBanners: [],
        signalNodes: [bottomBar, saveBtn, fab, snackbar] as unknown as HTMLElement[],
        select: <T extends Element = HTMLElement>(sel: string, limit: number) =>
          doc.body.querySelectorAll(sel).slice(0, limit) as unknown as T[],
      } as unknown as SampleResult;
      const vis = {
        candidateElements: [
          { el: saveBtn as unknown as HTMLElement, kind: 'control', subKind: 'button', rect: toBoxRect(saveBtn.rect) },
          { el: fab as unknown as HTMLElement, kind: 'control', subKind: 'button', rect: toBoxRect(fab.rect) },
        ],
        getHitElementsAt: (x: number, y: number) =>
          x >= 980 && y >= 736 ? [snackbar as unknown as Element, saveBtn as unknown as Element] : [],
      } as unknown as VisibilityResult;
      const atoms: VisualAtom[] = [
        { id: 'A-save', kind: 'control', subKind: 'button', tag: 'button', label: 'button "Save"', selector: '#bottom-save', regionId: 'footer', rect: toBoxRect(saveBtn.rect), ancestorAtomIds: [] },
        { id: 'A-fab', kind: 'control', subKind: 'button', tag: 'button', isFloatingTool: true, label: 'button "?"', selector: '#help-fab', regionId: 'main', rect: toBoxRect(fab.rect), ancestorAtomIds: [] },
      ];

      const res = collectTransientChromeOcclusions(ctx, sample, vis, atoms);
      expect(res.transientBanners).toHaveLength(1);
      expect(res.transientBanners[0].selector).toBe('#undo-toast');
      expect(res.transientChromeOcclusions).toHaveLength(2);
      expect(res.transientChromeOcclusions[0]).toMatchObject({
        bannerSelector: '#undo-toast',
        chromeSelector: '#bottom-save',
        chromeKind: 'bottom-bar',
        visuallyOccluded: true,
        hitIntercepted: true,
        sameFrameVerified: true,
      });
      expect(res.transientChromeOcclusions[1]).toMatchObject({
        chromeSelector: '#help-fab',
        chromeKind: 'fab',
        visuallyOccluded: true,
        hitIntercepted: true,
      });
    });
  });

  it('suppresses transient occlusion reporting when a fullscreen modal scrim is active and respects pointer-events:none', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const scrim = doc.el('div', {
      rect: makeRect(0, 0, 1280, 800),
      style: { position: 'fixed', zIndex: '40', backgroundColor: 'rgba(0, 0, 0, 0.5)' },
    });
    const topBtn = doc.el('button', { id: 'top-cta', text: 'Menu', rect: makeRect(20, 16, 80, 36), style: { position: 'fixed', zIndex: '10' } });
    const toast = doc.el('div', {
      id: 'pe-toast', text: 'Saved', attrs: { role: 'status' },
      rect: makeRect(10, 10, 200, 44),
      style: { position: 'fixed', zIndex: '60', backgroundColor: 'rgb(15, 23, 42)', pointerEvents: 'none' },
    });
    doc.body.append(scrim, topBtn, toast);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const baseVis = {
        candidateElements: [
          { el: topBtn as unknown as HTMLElement, kind: 'control', subKind: 'button', rect: toBoxRect(topBtn.rect) },
        ],
        getHitElementsAt: () => [scrim as unknown as Element],
      } as unknown as VisibilityResult;
      const atoms: VisualAtom[] = [
        { id: 'A-top', kind: 'control', subKind: 'button', tag: 'button', inPageHeader: true, label: 'button "Menu"', selector: '#top-cta', regionId: 'header', rect: toBoxRect(topBtn.rect), ancestorAtomIds: [] },
      ];

      // Active fullscreen scrim suppresses occlusions while still recording sidecar banner
      const withScrim = collectTransientChromeOcclusions(
        ctx,
        {
          transientBanners: [{ el: toast as unknown as HTMLElement, rect: toBoxRect(toast.rect), style: toast.styleObj }],
          signalNodes: [scrim, topBtn] as unknown as HTMLElement[],
          select: () => [] as unknown as HTMLElement[],
        } as unknown as SampleResult,
        baseVis,
        atoms,
      );
      expect(withScrim.transientBanners).toHaveLength(1);
      expect(withScrim.transientBanners[0].pointerEventsNone).toBe(true);
      expect(withScrim.transientChromeOcclusions).toHaveLength(0);

      // Without scrim, pointer-events:none toast still reports visual occlusion with hitIntercepted=false!
      const noScrim = collectTransientChromeOcclusions(
        ctx,
        {
          transientBanners: [{ el: toast as unknown as HTMLElement, rect: toBoxRect(toast.rect), style: toast.styleObj }],
          signalNodes: [topBtn] as unknown as HTMLElement[],
          select: () => [] as unknown as HTMLElement[],
        } as unknown as SampleResult,
        { ...baseVis, getHitElementsAt: () => [topBtn as unknown as Element] },
        atoms,
      );
      expect(noScrim.transientChromeOcclusions).toHaveLength(1);
      expect(noScrim.transientChromeOcclusions[0].visuallyOccluded).toBe(true);
      expect(noScrim.transientChromeOcclusions[0].hitIntercepted).toBe(false);
      expect(noScrim.transientChromeOcclusions[0].chromeKind).toBe('top-bar');
    });
  });
});
