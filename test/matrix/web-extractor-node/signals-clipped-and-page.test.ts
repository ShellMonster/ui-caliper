import { describe, expect, it } from 'vitest';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { ContainerOverflowSignal } from '../../../src/core/types/signals.js';
import { createExtractorContext } from '../../../src/adapters/web/extractor/page/context.js';
import type { SampleResult } from '../../../src/adapters/web/extractor/page/sample.js';
import { collectSilentClips } from '../../../src/adapters/web/extractor/page/signals/clipped.js';
import { collectPageSignals } from '../../../src/adapters/web/extractor/page/signals/page.js';
import type { VisibilityResult } from '../../../src/adapters/web/extractor/page/visibility/cull.js';
import { toBoxRect } from '../../../src/adapters/web/page-shared/realm.js';
import { makeRect, makeStyle, MockDocument, MockElement, MockText, withMockDom } from './_helpers.js';

function makeSample(doc: MockDocument, signalNodes: MockElement[]): SampleResult {
  return {
    signalNodes: signalNodes as unknown as HTMLElement[],
    traversable: new WeakSet<Element>(signalNodes as unknown as Element[]),
    noticeContent: new Map(),
    transientBanners: [],
    separatorRects: [],
    parentNoticeScope: () => null,
    select: <T extends Element = HTMLElement>(sel: string, limit: number, root?: Element) => {
      const scope = (root as unknown as MockElement) ?? doc.body;
      return scope.querySelectorAll(sel).slice(0, limit) as unknown as T[];
    },
  } as unknown as SampleResult;
}

describe('signals/clipped: silent overflow clipping, intentional truncation exemptions, and Probe D nav clips', () => {
  it('captures silent right/bottom clips and Probe D nav-link clips while exempting ellipsis, line-clamp, and gradient fades', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // 1. Silent right clip (overflow-x: hidden, no ellipsis, scrollWidth 160 > clientWidth 100)
    const clippedCell = doc.el('td', {
      id: 'td-silent',
      rect: makeRect(20, 20, 100, 32),
      style: { overflowX: 'hidden' },
    });
    clippedCell.clientWidth = 100;
    clippedCell.scrollWidth = 160;
    clippedCell.append(new MockText('VeryLongAccountIdentifier', { clientRects: [makeRect(20, 26, 155, 18)] }));

    // 2. Intentional text-overflow: ellipsis -> exempt from right clip!
    const ellipsisCell = doc.el('td', {
      id: 'td-ellipsis',
      rect: makeRect(140, 20, 100, 32),
      style: { overflowX: 'hidden', textOverflow: 'ellipsis' },
    });
    ellipsisCell.clientWidth = 100;
    ellipsisCell.scrollWidth = 160;
    ellipsisCell.append(new MockText('TruncatedProperly', { clientRects: [makeRect(140, 26, 155, 18)] }));

    // 3. Intentional -webkit-line-clamp: 2 -> exempt from bottom clip!
    const clampedP = doc.el('p', {
      id: 'p-clamped',
      rect: makeRect(20, 70, 200, 36),
      style: { overflowY: 'hidden', webkitLineClamp: '2' },
    });
    clampedP.clientHeight = 36;
    clampedP.scrollHeight = 72;
    clampedP.append(new MockText('Two lines clamped cleanly'));

    // 4. Intentional gradient mask fade -> exempt!
    const fadedDiv = doc.el('div', {
      id: 'div-faded',
      rect: makeRect(20, 120, 120, 32),
      style: { overflowX: 'hidden', maskImage: 'linear-gradient(to right, black 80%, transparent)' },
    });
    fadedDiv.clientWidth = 120;
    fadedDiv.scrollWidth = 180;
    fadedDiv.append(new MockText('Faded ticker content'));

    // 5. Silent bottom clip on <p> (scrollHeight 64 > clientHeight 32, measured text bottom 196 > 192)
    const clippedBot = doc.el('p', {
      id: 'p-bot-clip',
      rect: makeRect(20, 160, 200, 32),
      style: { overflowY: 'hidden' },
    });
    clippedBot.clientHeight = 32;
    clippedBot.scrollHeight = 64;
    clippedBot.append(new MockText('Line one and line two', {
      clientRects: [makeRect(20, 164, 180, 16), makeRect(20, 184, 160, 16)],
    }));

    // 6. Probe D: top-bar nav-link partially clipped past enclosing overflow-x:hidden <nav> (clipRight = 400 < vw)
    const navBar = doc.el('nav', {
      id: 'top-nav-clip',
      rect: makeRect(20, 220, 380, 44),
      style: { overflowX: 'hidden' },
    });
    navBar.clientWidth = 380;
    navBar.offsetWidth = 380;
    const clippedNavLink = doc.el('a', {
      id: 'nav-cut-link',
      text: 'Analytics',
      attrs: { href: '/analytics' },
      rect: makeRect(350, 228, 90, 28), // left=350 < 400-4, right=440 > 400+2 -> overflowPx=40!
    });
    navBar.append(clippedNavLink);

    doc.body.append(clippedCell, ellipsisCell, clampedP, fadedDiv, clippedBot, navBar);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const overflows: ContainerOverflowSignal[] = [];
      const vis = {
        candidateElements: [
          { el: clippedNavLink as unknown as HTMLElement, kind: 'control', subKind: 'nav-link', rect: toBoxRect(clippedNavLink.rect) },
        ],
        getHitElementsAt: () => [],
      } as unknown as VisibilityResult;
      const atoms: VisualAtom[] = [
        { id: 'A-nav', kind: 'control', subKind: 'nav-link', tag: 'a', label: 'a "Analytics"', selector: '#nav-cut-link', regionId: 'nav', rect: toBoxRect(clippedNavLink.rect), ancestorAtomIds: [] },
      ];
      const signalNodes = [clippedCell, ellipsisCell, clampedP, fadedDiv, clippedBot];
      const res = collectSilentClips(ctx, makeSample(doc, signalNodes), vis, atoms, overflows, (s) => overflows.push(s));

      expect(res.clipScanned).toBe(5);
      expect(overflows.map((o) => [o.offenderSelector, o.direction, o.overflowPx])).toEqual([
        ['#td-silent', 'right', 60],
        ['#p-bot-clip', 'bottom', 32],
        ['#nav-cut-link', 'right', 40],
      ]);
    });
  });

  it('aggregates horizontal page overflow, docked sidebar, resolvedScopes, and scopedToModal in collectPageSignals', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    doc.documentElement.scrollWidth = 1340; // +60px horizontal overflow
    const sidebar = doc.el('aside', { id: 'side-rail', rect: makeRect(0, 0, 220, 760) });
    const offender = doc.el('div', { id: 'wide-offender', text: 'Oversized chart', rect: makeRect(900, 120, 440, 80) });
    doc.body.append(sidebar, offender);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      ctx.scopedToModal = true;
      const vis = {
        candidateElements: [],
        getHitElementsAt: () => [],
        fixedOverlayRootSet: new Set(),
        getFixedOverlayGroupId: () => undefined,
      } as unknown as VisibilityResult;
      const scopeIndex = {
        resolvedScopes: [{ token: 'selector:#side-rail', state: 'matched' as const, rect: toBoxRect(sidebar.rect), direction: 'ltr' as const, selector: '#side-rail' }],
        getScopeTokensForElement: () => undefined,
      };
      const res = collectPageSignals(ctx, makeSample(doc, [sidebar, offender]), vis, [], scopeIndex);

      expect(res.pageMeta).toBeDefined();
      expect(res.pageMeta!.horizontalOverflowPx).toBe(60);
      expect(res.pageMeta!.horizontalOverflowSelector).toBe('#wide-offender');
      expect(res.pageMeta!.hasDockedSidebar).toBe(true);
      expect(res.pageMeta!.scopedToModal).toBe(true);
      expect(res.pageMeta!.resolvedScopes).toHaveLength(1);
    });
  });
});
