import { makeBoxRect, round2 } from '../../src/core/geometry.js';
import { createPixelImage, type PixelImage } from '../../src/core/png-codec.js';
import type { VisualAtom } from '../../src/core/types/atom.js';
import type { BoxRect } from '../../src/core/types/bounds.js';
import type { LayoutFinding } from '../../src/core/types/l0/finding.js';

/** Deterministic Mulberry32 PRNG for reproducible property runs and minimal counterexamples. */
export function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

export function shuffleDeterministic<T>(items: readonly T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

export function rotateArray<T>(items: readonly T[], offset: number): T[] {
  if (items.length === 0) return [];
  const shift = ((offset % items.length) + items.length) % items.length;
  return [...items.slice(shift), ...items.slice(0, shift)];
}

/**
 * Property runner with deterministic seed reporting and minimal counterexample shrinking
 * (greedy 1-minimal delta debugging for array witnesses).
 */
export function runProperty<T>(options: {
  readonly name: string;
  readonly seed: number;
  readonly trials: number;
  readonly generate: (rng: () => number, trial: number) => T;
  readonly check: (sample: T) => string | null;
  readonly shrink?: (sample: T) => readonly T[];
  readonly summarize?: (sample: T) => unknown;
}): void {
  const rng = createPrng(options.seed);
  for (let trial = 0; trial < options.trials; trial++) {
    const sample = options.generate(rng, trial);
    const reason = options.check(sample);
    if (reason === null) continue;

    let minimal = sample;
    let minimalReason = reason;
    if (options.shrink) {
      let improved = true;
      let steps = 0;
      while (improved && steps < 32) {
        improved = false;
        steps++;
        for (const candidate of options.shrink(minimal)) {
          const candReason = options.check(candidate);
          if (candReason !== null) {
            minimal = candidate;
            minimalReason = candReason;
            improved = true;
            break;
          }
        }
      }
    }
    const summary = options.summarize ? options.summarize(minimal) : minimal;
    throw new Error(
      `Property "${options.name}" failed (seed=${options.seed}, trial=${trial}): ${minimalReason}\nMinimal counterexample: ${JSON.stringify(summary)}`,
    );
  }
}

export function shrinkArrayCandidates<T>(items: readonly T[], minLen = 1): T[][] {
  if (items.length <= minLen) return [];
  const candidates: T[][] = [];
  if (items.length >= minLen * 2) {
    const half = Math.floor(items.length / 2);
    candidates.push(items.slice(0, half), items.slice(half));
  }
  for (let i = 0; i < items.length && candidates.length < 16; i++) {
    candidates.push([...items.slice(0, i), ...items.slice(i + 1)]);
  }
  return candidates;
}

export function box(left: number, top: number, width: number, height: number): BoxRect {
  return makeBoxRect(left, top, left + width, top + height);
}

export function makeAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: `item ${id}`,
    selector: `#${id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    rect: box(left, top, width, height),
    ...overrides,
  };
}

export function translateBox(rect: BoxRect, dx: number, dy: number): BoxRect {
  return makeBoxRect(rect.left + dx, rect.top + dy, rect.right + dx, rect.bottom + dy);
}

export function mirrorBoxX(rect: BoxRect, viewportWidth: number): BoxRect {
  return makeBoxRect(
    viewportWidth - rect.right,
    rect.top,
    viewportWidth - rect.left,
    rect.bottom,
  );
}

/** Canonical, order-independent signature of L0 findings for metamorphic comparisons. */
export function canonicalFindingSignatures(findings: readonly LayoutFinding[]): string[] {
  return findings
    .map((f) =>
      JSON.stringify([
        f.rule,
        f.axis,
        f.severity,
        f.subject.id,
        f.anchor.id,
        round2(f.deltaPx),
        f.spacingMetrics?.kind ?? null,
        f.spacingMetrics?.direction ?? null,
        f.spacingMetrics?.measuredPx !== undefined ? round2(f.spacingMetrics.measuredPx) : null,
      ]),
    )
    .sort();
}

export function fillPixelRect(
  img: PixelImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgba: readonly [number, number, number, number],
): void {
  const lx = Math.max(0, Math.floor(x0));
  const ly = Math.max(0, Math.floor(y0));
  const rx = Math.min(img.width, Math.ceil(x1));
  const ry = Math.min(img.height, Math.ceil(y1));
  for (let y = ly; y < ry; y++) {
    for (let x = lx; x < rx; x++) {
      const idx = (y * img.width + x) * 4;
      img.data[idx] = rgba[0];
      img.data[idx + 1] = rgba[1];
      img.data[idx + 2] = rgba[2];
      img.data[idx + 3] = rgba[3];
    }
  }
}

export function renderSyntheticPillImage(options: {
  readonly widthLogical: number;
  readonly heightLogical: number;
  readonly scaleFactor: number;
  readonly pillRect: BoxRect;
  readonly inkRect: BoxRect;
  readonly bgRgba?: readonly [number, number, number, number];
  readonly pillRgba?: readonly [number, number, number, number];
  readonly inkRgba?: readonly [number, number, number, number];
}): PixelImage {
  const s = options.scaleFactor;
  const img = createPixelImage(
    Math.round(options.widthLogical * s),
    Math.round(options.heightLogical * s),
    options.bgRgba ?? [226, 232, 240, 255],
  );
  fillPixelRect(
    img,
    Math.round(options.pillRect.left * s),
    Math.round(options.pillRect.top * s),
    Math.round(options.pillRect.right * s),
    Math.round(options.pillRect.bottom * s),
    options.pillRgba ?? [24, 58, 122, 255],
  );
  // Draw distinct glyph-like vertical bars inside inkRect so optical ink-run detector
  // recognizes text strokes rather than rejecting a single flat solid block.
  const glyphW = Math.max(2, Math.round(4 * s));
  const glyphStep = Math.max(4, Math.round(8 * s));
  const inkL = Math.round(options.inkRect.left * s);
  const inkR = Math.round(options.inkRect.right * s);
  const inkT = Math.round(options.inkRect.top * s);
  const inkB = Math.round(options.inkRect.bottom * s);
  const inkColor = options.inkRgba ?? [255, 255, 255, 255];
  for (let gx = inkL; gx < inkR; gx += glyphStep) {
    fillPixelRect(img, gx, inkT, Math.min(inkR, gx + glyphW), inkB, inkColor);
  }
  return img;
}
