import { describe, expect, it } from 'vitest';
import { createExtractorContext } from '../../../src/adapters/web/extractor/page/context.js';
import type { SampleResult } from '../../../src/adapters/web/extractor/page/sample.js';
import {
  canDescendShadow,
  shouldPruneUnassignedLightDomChild,
} from '../../../src/adapters/web/extractor/page/shadow.js';
import { collectWebTargets } from '../../../src/adapters/web/extractor/page/targets.js';
import type { VisibilityResult } from '../../../src/adapters/web/extractor/page/visibility/cull.js';
import { makeRect, MockDocument, MockElement, MockText, withMockDom } from './_helpers.js';

describe('extractor/targets: WCAG 2.2 SC 2.5.8 target sampling, inline-link exclusion, 5-ray hit tests, layers, and budgets', () => {
  it('excludes disabled/inert/inline-paragraph links, clips hitRect vs visibleRect, falls back to 4 edge rays, and tracks overlay layers', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // 1. Disabled, aria-disabled, inert, pointer-events:none, and inline paragraph link -> all skipped
    const disBtn = doc.el('button', { id: 'dis', attrs: { disabled: '' }, rect: makeRect(20, 20, 20, 20) });
    const inertWrap = doc.el('div', { attrs: { inert: '' }, rect: makeRect(20, 50, 100, 40) });
    const inertBtn = doc.el('button', { id: 'inert-b', rect: makeRect(20, 50, 20, 20) });
    inertWrap.append(inertBtn);
    const peNone = doc.el('button', { id: 'pe-none', rect: makeRect(20, 90, 20, 20), style: { pointerEvents: 'none' } });
    const para = doc.el('p', { rect: makeRect(20, 120, 300, 24) });
    para.append(new MockText('Read our '));
    const inlineA = doc.el('a', { id: 'inline-a', text: 'terms', attrs: { href: '/t' }, rect: makeRect(80, 120, 36, 18), style: { display: 'inline' } });
    para.append(inlineA);

    // 2. Partially clipped button (parent overflow:hidden clips width from 40 -> 20) records both hitRect & visibleRect
    const clipParent = doc.el('div', { rect: makeRect(20, 160, 20, 30), style: { overflowX: 'hidden', overflowY: 'hidden' } });
    const clippedBtn = doc.el('button', { id: 'clip-btn', rect: makeRect(20, 160, 40, 20) });
    clipParent.append(clippedBtn);

    // 3. Button whose center ray is covered by a blocker, but left-edge ray hits it -> survives!
    const edgeHitBtn = doc.el('button', { id: 'edge-hit', rect: makeRect(100, 160, 20, 20) });
    const blocker = doc.el('div', { id: 'blocker', rect: makeRect(105, 160, 20, 20) });

    // 4. Button inside floating menu inside open dialog -> isolated surface-0/ layer + ancestorAtomIds
    const dlg = doc.el('div', { id: 'dlg', attrs: { role: 'dialog' }, rect: makeRect(200, 200, 300, 200) });
    const outerTarget = doc.el('button', { id: 'outer-t', rect: makeRect(220, 220, 100, 40) });
    const innerTarget = doc.el('button', { id: 'inner-t', rect: makeRect(280, 228, 20, 20) });
    outerTarget.append(innerTarget);
    dlg.append(outerTarget);

    doc.body.append(disBtn, inertWrap, peNone, para, clipParent, edgeHitBtn, blocker, dlg);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const targetNodes = [disBtn, inertBtn, peNone, inlineA, clippedBtn, edgeHitBtn, outerTarget, innerTarget];
      const sample = { targetNodes: targetNodes as unknown as HTMLElement[] } as unknown as SampleResult;
      const elToAtomId = new WeakMap<HTMLElement, string>([[clippedBtn as unknown as HTMLElement, 'A-clip']]);
      const vis = {
        elToAtomId,
        getFixedOverlayGroupId: () => undefined,
        getHitElementsAt: (x: number, _y: number) => {
          if (x >= 20 && x <= 40) return [clippedBtn as unknown as Element];
          // For edgeHitBtn [100..120]: center x=110 hits blocker, left edge x=100.5 hits edgeHitBtn!
          if (x >= 100 && x <= 120) {
            return x < 103 ? [edgeHitBtn as unknown as Element] : [blocker as unknown as Element, edgeHitBtn as unknown as Element];
          }
          if (x >= 280) return [innerTarget as unknown as Element];
          return [outerTarget as unknown as Element];
        },
      } as unknown as VisibilityResult;

      const res = collectWebTargets(ctx, sample, vis);
      expect(res.webTargetsTruncated).toBeUndefined();
      expect(res.webTargets.map((t) => [t.id, t.selector])).toEqual([
        ['A-clip', '#clip-btn'],
        ['W-2', '#edge-hit'],
        ['W-3', '#outer-t'],
        ['W-4', '#inner-t'],
      ]);
      // Clipped button retains full hitRect (w=40) and clipped visibleRect (w=20)
      expect(res.webTargets[0].hitRect?.width).toBe(40);
      expect(res.webTargets[0].visibleRect?.width).toBe(20);
      // Dialog target layer isolation + nested ancestorAtomIds
      expect(res.webTargets[2].fixedOverlayGroupId).toBe('surface-0/');
      expect(res.webTargets[3].ancestorAtomIds).toEqual(['W-3']);
    });
  });

  it('truncates cleanly on maxAtoms cap and MAX_TARGET_PROBES (2560) exhaustion', () => {
    // 1. maxAtoms cap
    const docCap = new MockDocument({ vw: 1280, vh: 800 });
    const btns: MockElement[] = [];
    for (let i = 0; i < 4; i++) {
      const b = docCap.el('button', { id: `t-${i}`, rect: makeRect(20 + i * 30, 20, 20, 20) });
      btns.push(b);
      docCap.body.append(b);
    }
    withMockDom(docCap, () => {
      const ctx = createExtractorContext({ maxAtoms: 2 });
      const sample = { targetNodes: btns as unknown as HTMLElement[] } as unknown as SampleResult;
      const vis = {
        elToAtomId: new WeakMap(),
        getFixedOverlayGroupId: () => undefined,
        getHitElementsAt: (x: number) => {
          const idx = Math.floor((x - 20) / 30);
          return btns[idx] ? [btns[idx] as unknown as Element] : [];
        },
      } as unknown as VisibilityResult;
      const res = collectWebTargets(ctx, sample, vis);
      expect(res.webTargets).toHaveLength(2);
      expect(res.webTargetsTruncated).toBe(true);
    });

    // 2. 520 completely occluded buttons burn 5 rays each (512 * 5 = 2560 probes -> 513th triggers probes + 5 > 2560!)
    const docBudget = new MockDocument({ vw: 1280, vh: 800 });
    const blocker = docBudget.el('div', { id: 'wall', rect: makeRect(0, 0, 1280, 800) });
    const occludedBtns: MockElement[] = [];
    for (let i = 0; i < 520; i++) {
      const b = docBudget.el('button', { id: `o-${i}`, rect: makeRect(20, 20, 20, 20) });
      occludedBtns.push(b);
      docBudget.body.append(b);
    }
    docBudget.body.append(blocker);
    withMockDom(docBudget, () => {
      const ctx = createExtractorContext({ maxAtoms: 1200 });
      const sample = { targetNodes: occludedBtns as unknown as HTMLElement[] } as unknown as SampleResult;
      const vis = {
        elToAtomId: new WeakMap(),
        getFixedOverlayGroupId: () => undefined,
        getHitElementsAt: () => [blocker as unknown as Element],
      } as unknown as VisibilityResult;
      const res = collectWebTargets(ctx, sample, vis);
      expect(res.webTargets).toHaveLength(0);
      expect(res.webTargetsTruncated).toBe(true);
      expect(res.webTargetBudget).toEqual({ attempted: 512, probes: 2560 });
    });
  });

  it('prunes unassigned light-DOM children under shadow hosts and enforces MAX_SHADOW_DEPTH (6) descent limit', () => {
    const doc = new MockDocument();
    const host = doc.el('div', { id: 'host' });
    host.attachShadow();
    const unassigned = doc.el('span', { id: 'unassigned' });
    const slotted = doc.el('span', { id: 'slotted' });
    slotted.assignedSlot = doc.el('slot');
    host.append(unassigned, slotted);
    const plainHost = doc.el('div', { id: 'plain' });
    const plainChild = doc.el('span', { id: 'plain-c' });
    plainHost.append(plainChild);
    doc.body.append(host, plainHost);

    expect(shouldPruneUnassignedLightDomChild(unassigned as unknown as HTMLElement, doc.body as unknown as HTMLElement)).toBe(true);
    expect(shouldPruneUnassignedLightDomChild(slotted as unknown as HTMLElement, doc.body as unknown as HTMLElement)).toBe(false);
    expect(shouldPruneUnassignedLightDomChild(unassigned as unknown as HTMLElement, unassigned as unknown as HTMLElement)).toBe(false);
    expect(shouldPruneUnassignedLightDomChild(plainChild as unknown as HTMLElement, doc.body as unknown as HTMLElement)).toBe(false);

    expect(canDescendShadow(host as unknown as HTMLElement, 5)).toBe(true);
    expect(canDescendShadow(host as unknown as HTMLElement, 6)).toBe(false);
    expect(canDescendShadow(plainHost as unknown as HTMLElement, 0)).toBe(false);
  });
});
