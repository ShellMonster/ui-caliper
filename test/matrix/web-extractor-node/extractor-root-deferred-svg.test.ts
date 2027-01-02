import { describe, expect, it } from 'vitest';
import { createExtractorContext } from '../../../src/adapters/web/extractor/page/context.js';
import {
  runDeferredVisibilityPass,
  VISIBILITY_DEFERRED_LIMIT,
} from '../../../src/adapters/web/extractor/page/deferred.js';
import { resolveExtractionRoot } from '../../../src/adapters/web/extractor/page/root.js';
import { createSvgIslandVisitor } from '../../../src/adapters/web/extractor/page/svg-islands.js';
import { makeRect, MockDocument, MockElement, withMockDom } from './_helpers.js';

describe('extractor/root: explicit rootSelector, modal auto-scoping, backdrop scrims, and stacking order', () => {
  it('returns an early empty DomExtractResult when explicit rootSelector misses or throws, and scopes to explicit modal roots', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const modal = doc.el('div', {
      id: 'active-modal',
      attrs: { role: 'dialog', 'aria-modal': 'true' },
      rect: makeRect(390, 200, 500, 360),
    });
    doc.body.append(modal);

    withMockDom(doc, () => {
      const missCtx = createExtractorContext({ rootSelector: '#does-not-exist', frameId: 'f-miss' });
      const missRes = resolveExtractionRoot(missCtx);
      expect(missRes).not.toBeNull();
      expect(missRes!.frameId).toBe('f-miss');
      expect(missRes!.atoms).toEqual([]);
      expect(missRes!.stats.stopReason).toBe('complete');

      const hitCtx = createExtractorContext({ rootSelector: '#active-modal' });
      expect(resolveExtractionRoot(hitCtx)).toBeNull();
      expect(hitCtx.rootScope).toBe(modal as unknown as HTMLElement);
      expect(hitCtx.hasExplicitRoot).toBe(true);
      expect(hitCtx.scopedToModal).toBe(true);
    });
  });

  it('auto-scopes to topmost native :modal / inert-main / scrim-backed dialogs while rejecting edge banners and aria-modal="false"', () => {
    // 1. Cookie edge banner at bottom with aria-modal="true" (no scrim) must NOT steal rootScope!
    const docBanner = new MockDocument({ vw: 1280, vh: 800 });
    docBanner.body.append(
      docBanner.el('div', {
        id: 'cookie-banner',
        attrs: { role: 'dialog', 'aria-modal': 'true' },
        rect: makeRect(0, 700, 1280, 100), // bottom >= vh-40, top >= 0.45*vh
      }),
    );
    withMockDom(docBanner, () => {
      const ctx = createExtractorContext();
      expect(resolveExtractionRoot(ctx)).toBeNull();
      expect(ctx.rootScope).toBe(docBanner.body as unknown as HTMLElement);
      expect(ctx.scopedToModal).toBe(false);
    });

    // 2. Two stacked native <dialog :modal> elements: topmost hit by elementsFromPoint wins!
    const docStack = new MockDocument({ vw: 1280, vh: 800 });
    const lowerDlg = docStack.el('dialog', {
      id: 'dlg-lower',
      pseudos: [':modal'],
      rect: makeRect(340, 200, 600, 400),
      style: { zIndex: '10' },
    });
    const upperDlg = docStack.el('dialog', {
      id: 'dlg-upper',
      pseudos: [':modal'],
      rect: makeRect(340, 200, 600, 400),
      style: { zIndex: '20' },
    });
    docStack.body.append(lowerDlg, upperDlg);
    docStack.hitMap = () => [upperDlg as unknown as Element, lowerDlg as unknown as Element];

    withMockDom(docStack, () => {
      const ctx = createExtractorContext();
      expect(resolveExtractionRoot(ctx)).toBeNull();
      expect(ctx.rootScope).toBe(upperDlg as unknown as HTMLElement);
      expect(ctx.scopedToModal).toBe(true);

      // With excludeOverlays=true, always stays on document.body
      const exclCtx = createExtractorContext({ excludeOverlays: true });
      expect(resolveExtractionRoot(exclCtx)).toBeNull();
      expect(exclCtx.rootScope).toBe(docStack.body as unknown as HTMLElement);
      expect(exclCtx.scopedToModal).toBe(false);
    });

    // 3. Backdrop scrim covering >=80% viewport promotes off-center dialog to modal root; aria-modal="false" stays ignored
    const docScrim = new MockDocument({ vw: 1280, vh: 800 });
    const scrim = docScrim.el('div', {
      id: 'scrim',
      rect: makeRect(0, 0, 1280, 800),
      style: { position: 'fixed', backgroundColor: 'rgba(0, 0, 0, 0.5)' },
    });
    const sideDrawer = docScrim.el('div', {
      id: 'scrim-drawer',
      attrs: { role: 'dialog', 'aria-modal': 'true' },
      rect: makeRect(880, 0, 400, 800),
    });
    const nonModal = docScrim.el('div', {
      id: 'non-modal',
      attrs: { role: 'dialog', 'aria-modal': 'false' },
      rect: makeRect(100, 100, 900, 600),
      style: { zIndex: '999' },
    });
    docScrim.body.append(scrim, sideDrawer, nonModal);
    docScrim.hitMap = () => [scrim as unknown as Element];

    withMockDom(docScrim, () => {
      const ctx = createExtractorContext();
      expect(resolveExtractionRoot(ctx)).toBeNull();
      expect(ctx.rootScope).toBe(sideDrawer as unknown as HTMLElement);
      expect(ctx.scopedToModal).toBe(true);
    });
  });
});

describe('extractor/deferred and svg-islands: deferred visibility replay and SVG foreignObject HTML islands', () => {
  it('replays deferred branches including shadowRoots under MAX_SHADOW_DEPTH and honors early stop', () => {
    const doc = new MockDocument();
    const hostA = doc.el('div', { id: 'host-a' });
    const srA = hostA.attachShadow();
    const hostB = doc.el('div', { id: 'host-b' });
    const srB = hostB.attachShadow();
    const hostC = doc.el('div', { id: 'host-c' });

    const visited: Array<[unknown, number]> = [];
    let stop = false;
    runDeferredVisibilityPass(
      [
        { el: hostA as unknown as Element, shadowDepth: 2 },
        { el: hostB as unknown as Element, shadowDepth: 6 }, // at MAX_SHADOW_DEPTH -> skips shadowRoot!
        { el: hostC as unknown as Element, shadowDepth: 0 },
      ],
      () => stop,
      (root, depth) => {
        visited.push([root, depth]);
        if (root === (hostB as unknown as Node)) stop = true;
      },
    );

    expect(VISIBILITY_DEFERRED_LIMIT).toBe(256);
    expect(visited).toEqual([
      [srA, 3],
      [hostA, 2],
      [hostB, 6], // hostC skipped because stop became true!
    ]);
  });

  it('visits visible <foreignObject> HTML islands, skips hidden/overlay/empty ones, and defers visibility:hidden islands', () => {
    const doc = new MockDocument();
    const svg = doc.el('svg', { id: 'chart-svg', rect: makeRect(0, 0, 400, 300) });
    svg.namespaceURI = 'http://www.w3.org/2000/svg';

    const visFo = doc.el('foreignObject', { id: 'fo-vis', rect: makeRect(20, 20, 120, 40) });
    visFo.append(doc.el('button', { id: 'fo-btn', text: 'Zoom' }));

    const emptyFo = doc.el('foreignObject', { id: 'fo-empty' });
    const hiddenFo = doc.el('foreignObject', { id: 'fo-hidden', style: { visibility: 'hidden' } });
    hiddenFo.append(doc.el('span', { text: 'Revealed child', style: { visibility: 'visible' } }));

    const noneGroup = doc.el('g', { style: { display: 'none' } });
    const noneFo = doc.el('foreignObject', { id: 'fo-none' });
    noneFo.append(doc.el('span', { text: 'Dead' }));
    noneGroup.append(noneFo);

    const overlayFo = doc.el('foreignObject', { id: 'fo-overlay', attrs: { role: 'dialog' } });
    overlayFo.append(doc.el('button', { text: 'Modal' }));

    svg.append(visFo, emptyFo, hiddenFo, noneGroup, overlayFo);
    doc.body.append(svg);

    const makeNodeList = (list: MockElement[]) => ({
      length: list.length,
      item: (i: number) => (list[i] ?? null) as unknown as Element | null,
    });
    const attachNsLookup = (node: MockElement, items: MockElement[]) => {
      (node as unknown as { getElementsByTagNameNS: () => ReturnType<typeof makeNodeList> }).getElementsByTagNameNS = () =>
        makeNodeList(items);
    };
    attachNsLookup(svg, [visFo, emptyFo, hiddenFo, noneFo, overlayFo]);
    for (const f of [visFo, emptyFo, hiddenFo, noneFo, overlayFo]) attachNsLookup(f, []);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const walked: string[] = [];
      const deferred: Array<{ el: Element; shadowDepth: number }> = [];
      const visitSvg = createSvgIslandVisitor({
        ctx,
        isStopped: () => false,
        claimVisit: () => true,
        isCheckingVisibility: () => false,
        shouldExcludeOverlay: (el) => el.getAttribute('role') === 'dialog',
        deferred,
        walkRoot: (root) => walked.push((root as unknown as MockElement).id),
      });

      visitSvg(svg as unknown as SVGSVGElement, 1);
      expect(walked).toEqual(['fo-vis']);
      expect(deferred.map((d) => [(d.el as unknown as MockElement).id, d.shadowDepth])).toEqual([['fo-hidden', 1]]);
    });
  });
});
