import { describe, expect, it } from 'vitest';
import { createExtractorContext } from '../../../src/adapters/web/extractor/page/context.js';
import {
  extractTextLineRects,
  measureHeadingVisualBelowGap,
  measurePrecedingFlowTextSpan,
  resolveRightAlignedText,
} from '../../../src/adapters/web/extractor/page/project/text-lines.js';
import type { CandidateElement } from '../../../src/adapters/web/extractor/page/sample.js';
import { toBoxRect } from '../../../src/adapters/web/page-shared/realm.js';
import { makeRect, makeStyle, MockDocument, MockElement, MockText, withMockDom } from './_helpers.js';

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

describe('project/text-lines: right-aligned labels, heading visual below gap, text/icon line rects, and preceding flow text', () => {
  it('resolves right-aligned labels/headings via self flex/grid, parent flex-end/text-align, and blocks overflowing children', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // 1. Self text-align: right label with range textRightPx
    const rightLbl = doc.el('label', {
      rect: makeRect(20, 20, 120, 24),
      style: { textAlign: 'right' },
    });
    rightLbl.append(new MockText('Amount', { clientRects: [makeRect(80, 22, 58, 18)] }));

    // 2. Parent flex row justify-content: flex-end aligning child button flush to parent innerRight
    const flexEndRow = doc.el('div', {
      rect: makeRect(20, 60, 300, 44),
      style: { display: 'flex', justifyContent: 'flex-end', paddingRight: '12px' },
    });
    const alignedBtn = doc.el('button', { text: 'Save', rect: makeRect(228, 64, 80, 36) }); // innerRight=308, right=308 -> gap=0
    flexEndRow.append(alignedBtn);

    // 3. Overflowing child past parent innerRight must NOT be marked right-aligned
    const tightBox = doc.el('div', {
      rect: makeRect(20, 120, 100, 32),
      style: { textAlign: 'right', paddingRight: '8px' },
    });
    const overflowLbl = doc.el('label', {
      text: 'TooWideLabel',
      rect: makeRect(20, 124, 140, 20), // right=160 > innerRight=112 + 0.5
      style: { textAlign: 'right' },
    });
    tightBox.append(overflowLbl);

    // 4. Self flex-end & grid justifySelf: end
    const selfFlexBtn = doc.el('button', {
      text: 'Go',
      rect: makeRect(20, 170, 90, 32),
      style: { display: 'flex', justifyContent: 'flex-end' },
    });
    const selfGridHeading = doc.el('h2', {
      text: 'Summary',
      rect: makeRect(20, 210, 140, 28),
      style: { justifySelf: 'end' },
    });

    doc.body.append(rightLbl, flexEndRow, tightBox, selfFlexBtn, selfGridHeading);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const r1 = resolveRightAlignedText(ctx, makeCand(rightLbl, 'heading', 'label'), ctx.getStyle(rightLbl as unknown as Element));
      expect(r1.isRightAlignedText).toBe(true);
      expect(r1.textRightPx).toBe(140);

      const r2 = resolveRightAlignedText(ctx, makeCand(alignedBtn, 'control', 'button'), ctx.getStyle(alignedBtn as unknown as Element));
      expect(r2.isRightAlignedText).toBe(true);

      const r3 = resolveRightAlignedText(ctx, makeCand(overflowLbl, 'heading', 'label'), ctx.getStyle(overflowLbl as unknown as Element));
      expect(r3.isRightAlignedText).toBeUndefined();

      expect(resolveRightAlignedText(ctx, makeCand(selfFlexBtn, 'control', 'button'), ctx.getStyle(selfFlexBtn as unknown as Element)).isRightAlignedText).toBe(true);
      expect(resolveRightAlignedText(ctx, makeCand(selfGridHeading, 'heading'), ctx.getStyle(selfGridHeading as unknown as Element)).isRightAlignedText).toBe(true);
      // Field subKind short-circuits immediately
      expect(resolveRightAlignedText(ctx, makeCand(selfFlexBtn, 'control', 'field'), ctx.getStyle(selfFlexBtn as unknown as Element))).toEqual({
        isRightAlignedText: undefined,
        textRightPx: undefined,
      });
    });
  });

  it('measures heading visual below gap across sibling paragraph, painted bar-chart strip, nested child, and text sibling', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // 1. Heading followed by visible <p> 14px below (skipping hidden script/div)
    const sec1 = doc.el('div', { rect: makeRect(20, 20, 400, 120) });
    const h1 = doc.el('h2', { text: 'Overview', rect: makeRect(20, 20, 200, 28) }); // bottom = 48
    const hiddenDiv = doc.el('div', { text: 'Ignored', rect: makeRect(20, 50, 200, 20), style: { display: 'none' } });
    const p1 = doc.el('p', { text: 'Body copy', rect: makeRect(20, 62, 300, 20) }); // gap = 14
    sec1.append(h1, hiddenDiv, p1);

    // 2. Heading followed by container with painted child strip (>=2 colored bars)
    const sec2 = doc.el('div', { rect: makeRect(20, 160, 400, 120) });
    const h2 = doc.el('h3', { text: 'Traffic', rect: makeRect(20, 160, 180, 24) }); // bottom = 184
    const chartBox = doc.el('div', { rect: makeRect(20, 196, 200, 60) }); // gap = 12
    chartBox.append(
      doc.el('div', { rect: makeRect(24, 210, 12, 40), style: { backgroundColor: 'rgb(37, 99, 235)' } }),
      doc.el('div', { rect: makeRect(44, 200, 12, 50), style: { backgroundColor: 'rgb(16, 185, 129)' } }),
    );
    sec2.append(h2, chartBox);

    // 3. Heading wrapped inside a title <div>; climbs 1 level to find sibling text node 10px below
    const sec3 = doc.el('div', { rect: makeRect(20, 300, 400, 100) });
    const hWrap = doc.el('div', { rect: makeRect(20, 300, 200, 24) });
    const h3 = doc.el('h3', { text: 'Notes', rect: makeRect(20, 300, 180, 24) }); // bottom = 324
    hWrap.append(h3);
    const directText = new MockText('Inline subtitle', { clientRects: [makeRect(20, 334, 140, 18)] }); // gap = 10
    sec3.append(hWrap, directText);

    doc.body.append(sec1, sec2, sec3);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      expect(measureHeadingVisualBelowGap(ctx, makeCand(h1, 'heading'))).toBe(14);
      expect(measureHeadingVisualBelowGap(ctx, makeCand(h2, 'heading'))).toBe(12);
      expect(measureHeadingVisualBelowGap(ctx, makeCand(h3, 'heading'))).toBe(10);
      expect(measureHeadingVisualBelowGap(ctx, makeCand(p1, 'control'))).toBeUndefined();
    });
  });

  it('extracts multi-line heading rects, transparent icon-button child rects (respecting painted pseudos), and preceding flow text span', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // 1. Multi-line heading merging two fragments on line 1 and keeping line 2 separate
    const multiH = doc.el('h1', { rect: makeRect(20, 20, 260, 56) });
    multiH.append(new MockText('Hello world second line', {
      clientRects: [
        makeRect(20, 20, 90, 24),
        makeRect(114, 21, 70, 24), // same line (|21-20|<=4) -> merges [20..184]
        makeRect(20, 50, 120, 24), // line 2
      ],
    }));

    // 2. Transparent icon-button with <svg> child -> returns child rect; painted ::before shadow suppresses child extraction
    const iconBtn = doc.el('button', { rect: makeRect(20, 100, 36, 36) });
    iconBtn.append(doc.el('svg', { rect: makeRect(28, 108, 20, 20) }));

    const pseudoBtn = doc.el('button', { rect: makeRect(70, 100, 36, 36) });
    pseudoBtn.pseudoStyles['::before'] = makeStyle({
      content: '""',
      boxShadow: '0 0 0 2px oklch(0.5 0.1 200 / 0.8)',
    });
    pseudoBtn.append(doc.el('svg', { rect: makeRect(78, 108, 20, 20) }));

    // 3. Horizontal flex row with preceding text span before action button
    const row = doc.el('div', { rect: makeRect(40, 160, 420, 44), style: { display: 'flex' } });
    const descSpan = doc.el('span', { text: 'Two-factor auth enabled', rect: makeRect(40, 170, 180, 20) }); // right = 220 -> span = 180
    const rowBtn = doc.el('button', { text: 'Manage', rect: makeRect(240, 164, 80, 34) });
    row.append(descSpan, rowBtn);

    doc.body.append(multiH, iconBtn, pseudoBtn, row);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const lines = extractTextLineRects(ctx, makeCand(multiH, 'heading'), ctx.getStyle(multiH as unknown as Element))!;
      expect(lines).toHaveLength(2);
      expect(lines[0]).toMatchObject({ left: 20, right: 184, width: 164 });
      expect(lines[1]).toMatchObject({ left: 20, top: 50, width: 120 });

      const iconRects = extractTextLineRects(
        ctx,
        makeCand(iconBtn, 'control', 'button', { controlTag: 'icon-button', hasDistinctSurface: false }),
        ctx.getStyle(iconBtn as unknown as Element),
      )!;
      expect(iconRects).toHaveLength(1);
      expect(iconRects[0]).toMatchObject({ left: 28, top: 108, width: 20, height: 20 });

      // Painted ::before suppresses inner child rect fallback
      expect(
        extractTextLineRects(
          ctx,
          makeCand(pseudoBtn, 'control', 'button', { controlTag: 'icon-button', hasDistinctSurface: false }),
          ctx.getStyle(pseudoBtn as unknown as Element),
        ),
      ).toBeUndefined();

      const spanPx = measurePrecedingFlowTextSpan(
        ctx,
        makeCand(rowBtn, 'control', 'button'),
        ctx.getStyle(rowBtn as unknown as Element),
        new WeakMap(),
        false,
        false,
        false,
      );
      expect(spanPx).toBe(180);
    });
  });
});
