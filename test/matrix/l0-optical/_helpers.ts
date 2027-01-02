import { expect } from 'vitest';
import type {
  MacOSAdaptResult,
  MacOSAXNodeSnapshot,
  MacOSCaptureResponse,
  MacOSCaptureSnapshot,
} from '../../../src/adapters/macos/types.js';
import { createPixelImage, encodePng, type PixelImage } from '../../../src/core/png-codec.js';
import type { RailGridAnalysis } from '../../../src/core/types/analysis.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { ExtractedPageContext } from '../../../src/core/types/observation.js';

export type RgbTuple = readonly [number, number, number];

export function box(left: number, top: number, width: number, height: number): BoxRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    midX: left + width / 2,
    midY: top + height / 2,
  };
}

/**
 * Independent W3C WCAG 2.1 relative luminance & contrast ratio calculation
 * (never imports `src/core/optical/*` internals to compute test expectations).
 */
export function independentWcagContrast(fg: RgbTuple, bg: RgbTuple): number {
  const lin = (channel: number): number => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const lum = (rgb: RgbTuple): number => 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
  const l1 = lum(fg);
  const l2 = lum(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/**
 * Lightweight, deterministic in-memory RGBA canvas for high-precision synthetic pixel scenes
 * supporting rounded rectangles, borders, anti-aliased strokes, gradients, soft shadows,
 * and enclosed hollow glyphs (`O`/`8`/`0`).
 */
export class PixelCanvas {
  readonly image: PixelImage;
  readonly scale: number;

  constructor(logicalWidth: number, logicalHeight: number, scale = 2, bg: RgbTuple = [248, 250, 252]) {
    this.scale = scale;
    this.image = createPixelImage(
      Math.round(logicalWidth * scale),
      Math.round(logicalHeight * scale),
      [bg[0], bg[1], bg[2], 255],
    );
  }

  setPixelPx(px: number, py: number, rgb: RgbTuple, alpha = 1): void {
    const x = Math.floor(px);
    const y = Math.floor(py);
    if (x < 0 || y < 0 || x >= this.image.width || y >= this.image.height) return;
    const idx = (y * this.image.width + x) * 4;
    const a = Math.max(0, Math.min(1, alpha));
    if (a >= 0.999) {
      this.image.data[idx] = rgb[0];
      this.image.data[idx + 1] = rgb[1];
      this.image.data[idx + 2] = rgb[2];
      this.image.data[idx + 3] = 255;
      return;
    }
    this.image.data[idx] = Math.round(this.image.data[idx] * (1 - a) + rgb[0] * a);
    this.image.data[idx + 1] = Math.round(this.image.data[idx + 1] * (1 - a) + rgb[1] * a);
    this.image.data[idx + 2] = Math.round(this.image.data[idx + 2] * (1 - a) + rgb[2] * a);
    this.image.data[idx + 3] = 255;
  }

  fillRect(x: number, y: number, w: number, h: number, rgb: RgbTuple, alpha = 1): void {
    const s = this.scale;
    const x0 = Math.round(x * s);
    const y0 = Math.round(y * s);
    const x1 = Math.round((x + w) * s);
    const y1 = Math.round((y + h) * s);
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        this.setPixelPx(px, py, rgb, alpha);
      }
    }
  }

  fillRoundedRect(
    x: number,
    y: number,
    w: number,
    h: number,
    radius: number,
    fill: RgbTuple,
    border?: { readonly color: RgbTuple; readonly width?: number },
  ): void {
    const s = this.scale;
    const x0 = Math.round(x * s);
    const y0 = Math.round(y * s);
    const x1 = Math.round((x + w) * s);
    const y1 = Math.round((y + h) * s);
    const r = Math.min(radius * s, (x1 - x0) / 2, (y1 - y0) / 2);
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const hx = (x1 - x0) / 2;
    const hy = (y1 - y0) / 2;
    const bw = (border?.width ?? 1) * s;

    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const qx = Math.abs(px + 0.5 - cx) - (hx - r);
        const qy = Math.abs(py + 0.5 - cy) - (hy - r);
        const sd = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
        if (sd > 0.5) continue;
        const cov = sd < -0.5 ? 1 : 0.5 - sd;
        if (border && sd >= -bw) {
          this.setPixelPx(px, py, border.color, cov);
        } else {
          this.setPixelPx(px, py, fill, cov);
        }
      }
    }
  }

  fillLinearGradientH(x: number, y: number, w: number, h: number, leftRgb: RgbTuple, rightRgb: RgbTuple): void {
    const s = this.scale;
    const x0 = Math.round(x * s);
    const y0 = Math.round(y * s);
    const x1 = Math.round((x + w) * s);
    const y1 = Math.round((y + h) * s);
    const span = Math.max(1, x1 - x0 - 1);
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const t = (px - x0) / span;
        const rgb: RgbTuple = [
          Math.round(leftRgb[0] + (rightRgb[0] - leftRgb[0]) * t),
          Math.round(leftRgb[1] + (rightRgb[1] - leftRgb[1]) * t),
          Math.round(leftRgb[2] + (rightRgb[2] - leftRgb[2]) * t),
        ];
        this.setPixelPx(px, py, rgb, 1);
      }
    }
  }

  /**
   * Draws a soft multi-ring drop shadow around a card (modern elevation without stroke border).
   */
  drawSoftDropShadow(
    x: number,
    y: number,
    w: number,
    h: number,
    spread = 3,
    offsetY = 1,
    peakAlpha = 0.22,
    shadowRgb: RgbTuple = [15, 23, 42],
  ): void {
    const s = this.scale;
    const pad = Math.ceil(spread * s) + Math.ceil(Math.abs(offsetY) * s) + 2;
    const rx0 = x * s;
    const ry0 = (y + offsetY) * s;
    const rx1 = (x + w) * s;
    const ry1 = (y + offsetY + h) * s;
    const maxDist = Math.max(1, spread * s);
    const bx0 = Math.max(0, Math.floor(rx0 - pad));
    const by0 = Math.max(0, Math.floor(ry0 - pad));
    const bx1 = Math.min(this.image.width, Math.ceil(rx1 + pad));
    const by1 = Math.min(this.image.height, Math.ceil(ry1 + pad));
    for (let py = by0; py < by1; py++) {
      for (let px = bx0; px < bx1; px++) {
        const dx = Math.max(rx0 - (px + 0.5), 0, px + 0.5 - rx1);
        const dy = Math.max(ry0 - (py + 0.5), 0, py + 0.5 - ry1);
        const dist = Math.hypot(dx, dy);
        if (dist <= 0 || dist > maxDist) continue;
        const falloff = 1 - dist / maxDist;
        this.setPixelPx(px, py, shadowRgb, peakAlpha * falloff * falloff);
      }
    }
  }

  /**
   * Draws a crisp bar of glyph-like strokes with optional 1px anti-aliased horizontal edges.
   */
  drawTextBand(
    x: number,
    y: number,
    w: number,
    h: number,
    rgb: RgbTuple,
    options: { readonly aaEdgeAlpha?: number; readonly descenderTail?: boolean } = {},
  ): void {
    this.fillRect(x, y, w, h, rgb, 1);
    if (options.aaEdgeAlpha !== undefined && options.aaEdgeAlpha > 0) {
      const s = this.scale;
      const y0 = Math.round(y * s);
      const y1 = Math.round((y + h) * s);
      const leftPx = Math.round(x * s) - 1;
      const rightPx = Math.round((x + w) * s);
      for (let py = y0; py < y1; py++) {
        this.setPixelPx(leftPx, py, rgb, options.aaEdgeAlpha);
        this.setPixelPx(rightPx, py, rgb, options.aaEdgeAlpha);
      }
    }
    if (options.descenderTail) {
      this.fillRect(x + w - 4, y + h, 3, 3, rgb, 1);
    }
  }

  /**
   * Draws enclosed hollow ring glyphs (`O`, `8`, `0`) with open background counters inside.
   */
  drawHollowGlyphRow(
    x: number,
    y: number,
    count: number,
    glyphW: number,
    glyphH: number,
    gap: number,
    stroke: number,
    fg: RgbTuple,
    counterBg: RgbTuple,
    figureEight = false,
  ): void {
    for (let i = 0; i < count; i++) {
      const gx = x + i * (glyphW + gap);
      this.fillRect(gx, y, glyphW, glyphH, fg);
      this.fillRect(gx + stroke, y + stroke, glyphW - 2 * stroke, glyphH - 2 * stroke, counterBg);
      if (figureEight) {
        this.fillRect(gx + stroke, y + Math.floor(glyphH / 2) - 1, glyphW - 2 * stroke, stroke, fg);
      }
    }
  }

  /**
   * Draws a right-pointing play triangle `▶` inside `(x, y, w, h)` for eccentric icon centroid tests.
   */
  drawRightTriangle(x: number, y: number, w: number, h: number, rgb: RgbTuple): void {
    const s = this.scale;
    const x0 = Math.round(x * s);
    const y0 = Math.round(y * s);
    const pw = Math.round(w * s);
    const ph = Math.round(h * s);
    const midY = y0 + ph / 2;
    for (let py = y0; py < y0 + ph; py++) {
      const distFromMid = Math.abs(py + 0.5 - midY) / (ph / 2);
      const maxX = x0 + Math.round(pw * (1 - distFromMid));
      for (let px = x0; px < maxX; px++) {
        this.setPixelPx(px, py, rgb, 1);
      }
    }
  }

  toPng(): Buffer {
    return encodePng(this.image);
  }
}

export function makeControlAtom(
  id: string,
  rect: BoxRect,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: `button "${overrides.text ?? id}"`,
    text: overrides.text ?? id,
    selector: `#${id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    hasDistinctSurface: true,
    isPillCandidate: true,
    fontSizePx: 14,
    fontWeight: 500,
    rect,
    ...overrides,
  };
}

export function makeCardAtom(
  id: string,
  rect: BoxRect,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'card',
    subKind: 'card',
    tag: 'section',
    label: `card "${id}"`,
    selector: `#${id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    hasDistinctSurface: true,
    rect,
    ...overrides,
  };
}

export function expectOpticalEvaluated(analysis: RailGridAnalysis, minEvaluated = 1): void {
  expect(analysis.coverage?.optical.executed).toBe(true);
  expect(analysis.coverage?.optical.evaluated).toBeGreaterThanOrEqual(minEvaluated);
  expect(analysis.coverage?.optical.insufficientEvidence).toBe(0);
}

export function makeDocContext(width: number, height: number, scaleFactor = 2): ExtractedPageContext {
  return {
    key: {
      ordinal: 0,
      requested: 'https://matrix.example/',
      effective: 'https://matrix.example/',
      platform: 'web',
      profile: 'desktop',
      width,
      height,
      scheme: 'light',
      motion: 'no-preference',
      step: 0,
      fold: 0,
      scrollX: 0,
      scrollY: 0,
      layerPath: [],
    },
    generation: 1,
    frameId: 'doc:0',
    unit: 'px',
    scaleFactor,
    scopes: [
      {
        id: 'doc:0',
        kind: 'document',
        compareGroup: 'main',
        transform: [1, 0, 0, 1, 0, 0],
        clip: box(0, 0, width, height),
      },
    ],
    atoms: [],
    targets: { state: 'measured', data: [], truncated: false },
    witnesses: { state: 'measured', data: [], truncated: false },
    masks: { state: 'measured', data: [], truncated: false },
    styles: { state: 'not-run', reason: 'test' },
    workspace: { state: 'not-run', reason: 'test' },
    stats: {},
  };
}

export function unwrapMacSnapshot(result: MacOSAdaptResult): MacOSCaptureSnapshot {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.message);
  return result.snapshot;
}

export function makeMacNode(
  id: string,
  role: string,
  roleCategory: MacOSAXNodeSnapshot['roleCategory'],
  frame: BoxRect,
  overrides: Partial<MacOSAXNodeSnapshot> = {},
): MacOSAXNodeSnapshot {
  return {
    id,
    parentId: overrides.parentId ?? 'ax-win',
    depth: overrides.depth ?? 1,
    role,
    subrole: overrides.subrole ?? null,
    roleCategory,
    title: overrides.title ?? null,
    label: overrides.label ?? null,
    value: overrides.value ?? null,
    valueRedacted: overrides.valueRedacted ?? false,
    identifier: overrides.identifier ?? id,
    enabled: overrides.enabled ?? true,
    focused: overrides.focused ?? false,
    selected: overrides.selected ?? false,
    inTitlebar: overrides.inTitlebar ?? false,
    inToolbar: overrides.inToolbar ?? false,
    inNavigation: overrides.inNavigation ?? false,
    frameGlobalPt: frame,
    frameLocalPt: frame,
    clippedLocalPt: overrides.clippedLocalPt ?? frame,
    isClippedByWindow: overrides.isClippedByWindow ?? false,
    ...(overrides.isOpaque !== undefined ? { isOpaque: overrides.isOpaque } : {}),
    ...(overrides.visualFrameLocalPt ? { visualFrameLocalPt: overrides.visualFrameLocalPt } : {}),
    ...(overrides.typography ? { typography: overrides.typography } : {}),
    children: overrides.children ?? [],
  };
}

export function wrapMacCapture(
  width: number,
  height: number,
  scaleFactor: number,
  children: readonly MacOSAXNodeSnapshot[],
): MacOSCaptureResponse {
  const winBox = box(0, 0, width, height);
  const phys = { width: Math.round(width * scaleFactor), height: Math.round(height * scaleFactor) };
  return {
    schemaVersion: '1.0.0',
    platform: 'macos',
    unit: 'pt',
    status: 'ok',
    capturedAt: '2026-06-01T00:00:00.000Z',
    request: {
      pid: 4200,
      bundleId: 'com.matrix.demo',
      windowId: 101,
      windowTitle: null,
      geometryOnly: false,
      screenshotOutPath: null,
      maxDepth: 24,
      maxNodes: 2000,
      timeoutMs: 10_000,
      redactInputValues: true,
    },
    permissions: { accessibility: true, screenRecording: true },
    display: {
      displayId: 1,
      boundsGlobalPt: winBox,
      visibleBoundsGlobalPt: winBox,
      backingScaleFactor: scaleFactor,
      isMain: true,
      physicalSizePx: phys,
    },
    displays: [],
    window: {
      windowId: 101,
      pid: 4200,
      bundleId: 'com.matrix.demo',
      appName: 'MatrixApp',
      title: 'Matrix Window',
      role: 'AXWindow',
      subrole: 'AXStandardWindow',
      isMain: true,
      isFocused: true,
      frameGlobalPt: winBox,
      frameLocalPt: winBox,
      visibleFrameGlobalPt: winBox,
      visibleFrameLocalPt: winBox,
      isClippedByDisplay: false,
      contentRectLocalPt: winBox,
      titlebarHeightPt: 0,
      toolbarHeightPt: 0,
      coordinateSpace: {
        globalOriginPt: { x: 0, y: 0 },
        localOriginPt: { x: 0, y: 0 },
        globalYAxis: 'down',
        scaleFactor,
      },
    },
    screenshot: {
      status: 'captured',
      filePath: null,
      format: 'png',
      physicalSizePx: phys,
      logicalSizePt: { width, height },
      contentRectLocalPt: winBox,
      scaleFactor,
      failureReason: null,
    },
    root: makeMacNode('ax-win', 'AXWindow', 'window', winBox, {
      parentId: null,
      depth: 0,
      title: 'Matrix Window',
      children,
    }),
    stats: {
      nodesVisited: 1 + children.length,
      nodesEmitted: 1 + children.length,
      prunedHiddenCount: 0,
      prunedOffscreenCount: 0,
      prunedDepthCount: 0,
      prunedNodeCapCount: 0,
      redactedValueCount: 0,
      maxDepthReached: 4,
      truncated: false,
      truncationReason: null,
      elapsedMs: 1,
    },
    warnings: [],
    error: null,
  };
}
