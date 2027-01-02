import { describe, expect, it } from 'vitest';
import { createExtractorContext } from '../../../src/adapters/web/extractor/page/context.js';
import { projectAtoms } from '../../../src/adapters/web/extractor/page/project/atom.js';
import { createTextReader } from '../../../src/adapters/web/extractor/page/read/text.js';
import type { CandidateElement, SampleResult } from '../../../src/adapters/web/extractor/page/sample.js';
import type { ResolvedScopeIndex } from '../../../src/adapters/web/extractor/page/scopes.js';
import type { VisibilityResult } from '../../../src/adapters/web/extractor/page/visibility/cull.js';
import { toBoxRect } from '../../../src/adapters/web/page-shared/realm.js';
import { makeRect, makeStyle, MockDocument, MockElement, withMockDom } from './_helpers.js';

function makeCand(
  el: MockElement,
  kind: CandidateElement['kind'],
  subKind?: CandidateElement['subKind'],
  extra: Partial<CandidateElement> = {},
): CandidateElement {
  return {
    el: el as unknown as HTMLElement,
    kind,
    subKind,
    rect: toBoxRect(el.rect),
    ...extra,
  } as CandidateElement;
}

function withAtomDom<T>(doc: MockDocument, fn: () => T): T {
  (doc as unknown as { childNodes: unknown[] }).childNodes = [doc.documentElement];
  return withMockDom(doc, () => {
    const g = globalThis as Record<string, unknown>;
    const prevDoc = g.Document;
    const prevInp = g.HTMLInputElement;
    const prevTa = g.HTMLTextAreaElement;
    const prevBtn = g.HTMLButtonElement;
    g.Document = MockDocument;
    g.HTMLInputElement = MockElement;
    g.HTMLTextAreaElement = MockElement;
    g.HTMLButtonElement = MockElement;
    try {
      return fn();
    } finally {
      g.Document = prevDoc;
      g.HTMLInputElement = prevInp;
      g.HTMLTextAreaElement = prevTa;
      g.HTMLButtonElement = prevBtn;
    }
  });
}

describe('project/atom: full VisualAtom projection, orientedQuad, sweepSessionId identity, hoisted fields, and accname', () => {
  it('projects orientedQuad, sweep domNodeId (unique id, data-testid, shadow-scoped, duplicate fallback), hoisted field names, and focus/occlusion metadata', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(17, 24, 39)' });

    // 1. Rotated 90deg badge -> orientedQuad computed around (midX, midY)
    const rotBadge = doc.el('span', {
      id: 'rot-badge',
      text: 'NEW',
      rect: makeRect(40, 40, 60, 20), // cx=70, cy=50, hw=30, hh=10
      style: { transform: 'matrix(0, 1, -1, 0, 0, 0)', backgroundColor: 'rgb(37, 99, 235)', color: 'rgb(255, 255, 255)' },
    });

    // 2. Primary button with unique data-testid, uniform opaque text style, focused, & scopeTokens
    const primaryBtn = doc.el('button', {
      attrs: { 'data-testid': 'save-cta' },
      text: 'Save Changes',
      rect: makeRect(40, 100, 140, 36),
      style: { backgroundColor: 'rgb(37, 99, 235)', color: 'rgb(255, 255, 255)', fontSize: '15px', fontWeight: '600' },
    });

    // 3. Duplicate ID elements fall back from id:dup-btn to WeakMap el:EL-*
    const dupA = doc.el('button', { id: 'dup-btn', text: 'First', rect: makeRect(200, 100, 80, 36) });
    const dupB = doc.el('button', { id: 'dup-btn', text: 'Second', rect: makeRect(290, 100, 80, 36) });

    // 4. Shadow-DOM button gets sr:EL-*:id:sh-go scoped domNodeId
    const shHost = doc.el('div', { id: 'sh-host', rect: makeRect(40, 160, 200, 44) });
    const sr = shHost.attachShadow();
    const shBtn = doc.el('button', { id: 'sh-go', text: 'Run', rect: makeRect(44, 164, 80, 36) });
    sr.append(shBtn);

    // 5. Hoisted field shell wrapping inner <input placeholder="Search...">
    const fieldShell = doc.el('div', { id: 'search-shell', rect: makeRect(40, 220, 260, 40) });
    const innerInput = doc.el('input', { attrs: { placeholder: 'Search workspace' }, rect: makeRect(48, 224, 240, 32) });
    fieldShell.append(innerInput);

    // 6. ARIA heading with strict level=3 and an unlabeled icon-only button
    const ariaH3 = doc.el('div', {
      id: 'aria-h3',
      text: 'Billing',
      attrs: { role: 'heading', 'aria-level': '3' },
      rect: makeRect(40, 280, 200, 28),
      style: { fontSize: '20px', fontWeight: '700', lineHeight: '28px' },
    });
    const bareIconBtn = doc.el('button', { id: 'bare-icon', rect: makeRect(260, 280, 32, 32) });
    bareIconBtn.append(doc.el('svg', { rect: makeRect(268, 288, 16, 16) }));

    doc.body.append(rotBadge, primaryBtn, dupA, dupB, shHost, fieldShell, ariaH3, bareIconBtn);

    withAtomDom(doc, () => {
      const ctx = createExtractorContext({ sweepSessionId: 'sweep-alpha-1' });
      const cands: CandidateElement[] = [
        makeCand(rotBadge, 'control', 'pill', { hasDistinctSurface: true }),
        makeCand(primaryBtn, 'control', 'button', { hasDistinctSurface: true }),
        makeCand(dupA, 'control', 'button'),
        makeCand(dupB, 'control', 'button'),
        makeCand(shBtn, 'control', 'button'),
        makeCand(fieldShell, 'control', 'field', {
          primaryControlEl: innerInput as unknown as HTMLElement,
          hasDistinctSurface: true,
        }),
        makeCand(ariaH3, 'heading'),
        makeCand(bareIconBtn, 'control', 'button', { controlTag: 'icon-button' }),
      ];
      const elToAtomId = new WeakMap<HTMLElement, string>();
      cands.forEach((c, i) => elToAtomId.set(c.el, `A-${i + 1}`));

      const sample = {
        candidateElements: cands,
        navLists: new Map(),
        navItemSelector: 'li',
      } as unknown as SampleResult;
      const vis = {
        candidateElements: cands,
        elToAtomId,
        getHitElementsAt: () => [],
        opticalOccludedRatioByEl: new WeakMap([[primaryBtn as unknown as HTMLElement, 0.25]]),
        deepActiveEl: primaryBtn as unknown as Element,
        getFixedOverlayGroupId: () => undefined,
      } as unknown as VisibilityResult;
      const scopeIndex: ResolvedScopeIndex = {
        resolvedScopes: [],
        getScopeTokensForElement: (el) => (el === (primaryBtn as unknown as Element) ? ['scope:toolbar'] : undefined),
      };

      const atoms = projectAtoms(ctx, sample, vis, createTextReader(ctx), scopeIndex);
      expect(atoms).toHaveLength(8);

      // 1. Rotated badge: 90deg matrix(0,1,-1,0) maps (-30,-10) -> (10,-30) around (70,50) => (80,20)
      expect(atoms[0].orientedQuad).toEqual([80, 20, 80, 80, 60, 80, 60, 20]);
      expect(atoms[0].domNodeId).toBe('id:rot-badge');

      // 2. Primary button: testid identity, uniform text style, focused, occlusion ratio, scopeTokens
      expect(atoms[1].domNodeId).toBe('test:save-cta');
      expect(atoms[1].textColorRgb).toEqual([255, 255, 255]);
      expect(atoms[1].fontSizePx).toBe(15);
      expect(atoms[1].fontWeight).toBe(600);
      expect(atoms[1].isActiveElement).toBe(true);
      expect(atoms[1].opticalOccludedRatio).toBe(0.25);
      expect(atoms[1].scopeTokens).toEqual(['scope:toolbar']);

      // 3. Duplicate IDs fall back to distinct el:EL-* tokens
      expect(atoms[2].domNodeId).toMatch(/^el:EL-\d+$/);
      expect(atoms[3].domNodeId).toMatch(/^el:EL-\d+$/);
      expect(atoms[2].domNodeId).not.toBe(atoms[3].domNodeId);

      // 4. Shadow DOM scoped ID
      expect(atoms[4].domNodeId).toMatch(/^sr:EL-\d+:id:sh-go$/);

      // 5. Hoisted field placeholder label
      expect(atoms[5].label).toContain('Search workspace');
      expect(atoms[5].isPlaceholder).toBe(true);

      // 6. Strict ARIA heading level=3 & icon-only accessibleNameState='empty'
      expect(atoms[6].headingLevel).toBe(3);
      expect(atoms[7].accessibleNameState).toBe('empty');

      // Re-running with the SAME sweepSessionId preserves WeakMap identity for dupA
      const atomsAgain = projectAtoms(ctx, sample, vis, createTextReader(ctx), scopeIndex);
      expect(atomsAgain[2].domNodeId).toBe(atoms[2].domNodeId);
    });
  });

  it('fails closed on incomplete buttonContent text style and resets sweep identity store on new sessionId', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    doc.body.styleObj = makeStyle({ backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(17, 24, 39)' });
    const btn = doc.el('button', {
      text: 'Partial',
      rect: makeRect(20, 20, 100, 36),
      style: { backgroundColor: 'rgb(37, 99, 235)', color: 'rgb(255, 255, 255)' },
    });
    doc.body.append(btn);

    withAtomDom(doc, () => {
      const cand = makeCand(btn, 'control', 'button', {
        buttonContent: { text: 'Partial', icons: [], complete: false, textNodes: [], iconTextHint: undefined },
      });
      const sample = { candidateElements: [cand], navLists: new Map(), navItemSelector: 'li' } as unknown as SampleResult;
      const vis = {
        candidateElements: [cand],
        elToAtomId: new WeakMap([[btn as unknown as HTMLElement, 'A-1']]),
        getHitElementsAt: () => [],
        opticalOccludedRatioByEl: new WeakMap(),
        deepActiveEl: null,
        getFixedOverlayGroupId: () => undefined,
      } as unknown as VisibilityResult;

      const ctx1 = createExtractorContext({ sweepSessionId: 'sweep-reset-A' });
      const a1 = projectAtoms(ctx1, sample, vis, createTextReader(ctx1))[0];
      expect(a1.textColorRgb).toBeUndefined(); // incomplete buttonContent fails closed!
      expect(a1.domNodeId).toBe('el:EL-1');

      const ctx2 = createExtractorContext({ sweepSessionId: 'sweep-reset-B' });
      const a2 = projectAtoms(ctx2, sample, vis, createTextReader(ctx2))[0];
      expect(a2.domNodeId).toBe('el:EL-1'); // new session resets counter cleanly
    });
  });
});
