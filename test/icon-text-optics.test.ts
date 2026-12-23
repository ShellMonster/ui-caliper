import { describe, expect, it } from 'vitest';
import { analyzePillOpticalAlignment } from '../src/core/optical/analyze.js';
import type { PillOpticalOptions } from '../src/core/optical/primitives.js';
import { createPixelImage } from '../src/core/png-codec.js';
import type { VisualAtom } from '../src/core/types/atom.js';

interface Button {
  badge?: string;
  ascender?: boolean;
  iconWidth?: number;
  iconX?: number;
  leading?: boolean;
  words?: boolean;
  textX?: number;
  textY?: number;
  textHeight?: number;
  wrapped?: boolean;
  fontSize?: number;
}

// Exact 2x ink projections. Two words have a larger break than the icon gap.
function measure(buttons: Button[], options: PillOpticalOptions = {}) {
  const image = createPixelImage(800, 200, [255, 255, 255, 255]);
  const atoms = buttons.map((button, index): VisualAtom => {
    const {
      iconWidth = 0, iconX = 20, words, textX = iconWidth ? 31.5 : 22,
      textY = 0, textHeight = 10, fontSize = 13,
    } = button;
    const left = button.wrapped ? 12 : 12 + index * 120;
    const top = button.wrapped ? 56 : 12;
    const width = 100;
    const height = 32;
    const midY = top + height / 2;
    const block = (x: number, y: number, w: number, h: number, shade = 30) => {
      for (let row = (midY + y - h / 2) * 2; row < (midY + y + h / 2) * 2; row++) {
        const start = (row * image.width + (left + x) * 2) * 4;
        for (let i = start; i < start + w * 8; i += 4) {
          image.data[i] = image.data[i + 1] = image.data[i + 2] = shade;
        }
      }
    };
    block(0, 0, width, height, 225);
    if (iconWidth) block(iconX - iconWidth / 2, 0, iconWidth, iconWidth);
    block(textX, textY, words ? 26 : 56, textHeight);
    if (words) block(textX + 31, textY, 25, textHeight);
    if (button.ascender) block(textX, textY - textHeight / 2 - 1, 2, 2);
    const id = String(index + 1);
    const text = button.badge ?? (words ? 'Open Menu' : 'Select');
    return {
      id, kind: 'control', subKind: 'button', tag: 'button', text, label: text,
      ...(button.badge ? { controlTag: 'pill', subKind: 'pill' as const } : {}),
      selector: '#' + id, regionId: 'toolbar', ancestorAtomIds: [],
      hasLeadingIcon: button.leading, hasTrailingIcon: false, fontSizePx: fontSize,
      rect: { left, top, width, height, right: left + width, bottom: top + height,
        midX: left + width / 2, midY },
    };
  });
  const result = analyzePillOpticalAlignment(atoms, image, 2, 'px', options);
  expect(result.measurements).toHaveLength(buttons.length);
  return {
    metrics: result.measurements.map(m => m.metrics),
    subjects: (rule: string) => result.findings.filter(f => f.rule === rule).map(f => f.subject.id),
  };
}

describe('icon and text ink in compact controls', () => {
  const wide = { iconWidth: 18 };
  const narrow = { iconWidth: 12 };
  const gap = 'icon-text-gap-drift';
  const row = 'pill-group-text-padding-drift';

  it.each([true, undefined])('isolates a close leading mark before multiple words (prior %s)', leading => {
    const label = { ...wide, words: true, leading };
    const peer = { ...wide, textY: -1 };
    const centered = measure([label, peer]);
    expect(centered.metrics[0]).toMatchObject({
      iconTextGap: 2.5, textLeftInset: 31.5, topGap: 11, bottomGap: 11, leftGap: 11,
    });
    expect(centered.subjects(row)).toEqual([]);
    const shifted = measure([{ ...label, textY: 3 }, peer]);
    expect(shifted.metrics[0].iconTextMidYDelta).toBe(3);
    expect(shifted.subjects('icon-text-misalign')).toEqual(['1']);
    expect(shifted.subjects('pill-text-vertical-asymmetry')).toEqual(['1']);
    expect(shifted.subjects(row)).toEqual([]);
  });

  it('uses icon priors to distinguish compact marks from ordinary initials', () => {
    const compact = { iconWidth: 10, textX: 27.5, words: true };
    const { metrics } = measure([
      { ...wide, leading: false, words: true },
      compact,
      { ...compact, leading: true },
    ]);
    expect(metrics.map(m => m.iconTextGap)).toEqual([undefined, undefined, 2.5]);
    expect(metrics.map(m => m.textLeftInset)).toEqual([11, 15, 27.5]);
  });

  it.each([false, true])('keeps raw gaps across contour widths and catches displaced labels (wrapped %s)', wrapped => {
    const { metrics, subjects } = measure([wide, wide, { ...narrow, wrapped }]);
    expect(metrics.map(m => m.iconTextGap)).toEqual([2.5, 2.5, 5.5]);
    expect(subjects(gap)).toEqual([]);
    const moved = measure([wide, wide, { ...narrow, textX: 36.5, wrapped }]);
    expect(moved.subjects(gap)).toEqual(['3']);
  });

  it('tolerates small numeric badge offsets but keeps genuine vertical drift', () => {
    const badge = { badge: '74ms', textHeight: 14, leading: false };
    expect(measure([{ ...badge, textY: -1 }]).subjects('pill-text-vertical-asymmetry')).toEqual([]);
    expect(measure([{ ...badge, textY: -3 }]).subjects('pill-text-vertical-asymmetry')).toEqual(['1']);
  });

  it('never lowers the configured centroid threshold for a short numeric badge', () => {
    const badge = { badge: '74ms', textY: -2, textHeight: 14, leading: false, ascender: true };
    const rule = 'pill-text-vertical-asymmetry';
    const result = measure([badge], { minAsymmetry: 5 });
    expect(result.metrics[0]).toMatchObject({ asymmetry: -6, inkCentroidOffsetY: -2 });
    expect(result.subjects(rule)).toEqual([]);
    expect(measure([badge]).subjects(rule)).toEqual(['1']);
  });

  it('allows a one-pixel contour shift only with fixed outer edges and labels', () => {
    const other = { iconWidth: 16, iconX: 19 };
    expect(measure([wide, other]).subjects(gap)).toEqual([]);
    expect(measure([wide, { ...other, textX: 35 }]).subjects(gap)).toEqual(['2']);
  });

  it('requires matching centers and type size, and retains combined-content asymmetry', () => {
    expect(measure([wide, wide, { ...narrow, iconX: 18 }]).subjects(gap)).toEqual(['3']);
    expect(measure([wide, wide, { ...narrow, fontSize: 16 }]).subjects(gap)).toEqual(['3']);
    const moved = measure([wide, wide, { ...wide, iconX: 25, textX: 36.5 }]);
    expect(moved.subjects(gap)).toEqual([]);
    expect(moved.subjects('pill-text-horizontal-asymmetry')).toEqual(['3']);
  });

  it('checks two-item slots and respects a stricter configured gap threshold', () => {
    expect(measure([wide, { iconWidth: 10 }]).subjects(gap)).toEqual([]);
    expect(measure([wide, { iconWidth: 10, textX: 34 }]).subjects(gap)).toEqual(['2']);
    const strict = measure([wide, wide, { ...narrow, textX: 32.5 }], { iconGapDriftMin: 1 });
    expect(strict.subjects(gap)).toEqual(['3']);
  });

  it('confirms vertical drift for shorter glyphs while retaining ordinary text comparisons', () => {
    const tall = { textHeight: 12, leading: false };
    const short = { textHeight: 6, leading: false };
    const options = { minAsymmetry: 8 };
    const result = measure([tall, { ...short, textY: 1 }, { ...short, textY: 2 }], options);
    expect(result.metrics.map(m => m.topGap)).toEqual([10, 14, 15]);
    expect(result.subjects(row)).toEqual(['3']);
    expect(measure([tall, { ...tall, textY: 2 }], options).subjects(row)).toEqual(['2']);
  });

  it.each([29, 27])('keeps fused ink out of row anchors without inventing a gap at x=%i', textX => {
    const result = measure([{ ...wide, leading: true, textX }, { textY: -1 }]);
    expect(result.metrics[0].iconTextGap).toBeUndefined();
    expect(result.metrics[0].leftGap).toBe(11);
    expect(result.subjects(row)).toEqual([]);
    expect(result.subjects(gap)).toEqual([]);
  });
});
