import type { OpticalOcclusionIndex } from '../evidence/occlusion.js';
import { intersectBoxRects, median, round2 } from '../geometry.js';
import type { PixelImage } from '../png-codec.js';
import type { VisualAtom } from '../types/atom.js';
import type { BoxRect } from '../types/bounds.js';
import type { DarkSurfaceGlarePatch, DarkSurfaceGlareResult } from '../types/glare.js';

export const MAX_GLARE_ROIS = 32;
export const MAX_GLARE_ROI_DIM_PX = 128;
export const MAX_GLARE_TOTAL_PIXELS = 524_288;
export const DARK_CANVAS_MAX_DOMINANT_LUMINANCE = 0.07;
export const DARK_CANVAS_MIN_DARK_RATIO = 0.55;
export const MIN_GLARE_ERODED_CORE_AREA_LOGICAL_SQ = 225;

// Precomputed sRGB -> linear LUT for exact WCAG relative luminance with zero per-pixel Math.pow()
const SRGB_LINEAR_LUT = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const s = i / 255;
  SRGB_LINEAR_LUT[i] = s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

// Reusable module-level typed workspaces (< 160 KiB total, zero per-call heap allocation)
const WORKSPACE_STRIDE = MAX_GLARE_ROI_DIM_PX + 1;
const WORKSPACE_CELLS = MAX_GLARE_ROI_DIM_PX * MAX_GLARE_ROI_DIM_PX;
const SHARED_INTEGRAL = new Int32Array(WORKSPACE_STRIDE * WORKSPACE_STRIDE);
const SHARED_ERODED = new Uint8Array(WORKSPACE_CELLS);
const SHARED_VISITED = new Uint8Array(WORKSPACE_CELLS);
const SHARED_QUEUE = new Uint32Array(WORKSPACE_CELLS);

function fastLuminance(r: number, g: number, b: number): number {
  return 0.2126 * SRGB_LINEAR_LUT[r] + 0.7152 * SRGB_LINEAR_LUT[g] + 0.0722 * SRGB_LINEAR_LUT[b];
}

export interface AnalyzeDarkSurfaceGlareInput {
  readonly screenshot?: PixelImage;
  readonly atoms: readonly VisualAtom[];
  readonly viewport: { readonly width: number; readonly height: number };
  readonly scaleFactor: number;
  readonly occlusionIndex?: OpticalOcclusionIndex;
}

function sampleCanvasDarkness(image: PixelImage): {
  readonly dominantLuminance: number;
  readonly darkRatio: number;
} {
  const { width, height, data } = image;
  if (width <= 0 || height <= 0) return { dominantLuminance: 1, darkRatio: 0 };
  const cols = Math.min(16, width);
  const rows = Math.min(16, height);
  const lums: number[] = [];
  let darkCount = 0;
  for (let r = 0; r < rows; r++) {
    const py = Math.min(height - 1, Math.floor(((r + 0.5) * height) / rows));
    for (let c = 0; c < cols; c++) {
      const px = Math.min(width - 1, Math.floor(((c + 0.5) * width) / cols));
      const idx = (py * width + px) * 4;
      const lum = fastLuminance(data[idx], data[idx + 1], data[idx + 2]);
      lums.push(lum);
      if (lum <= 0.08) darkCount++;
    }
  }
  return {
    dominantLuminance: round2(median(lums)),
    darkRatio: round2(darkCount / Math.max(1, lums.length)),
  };
}

function isEligibleSmallDecorativeIconSlot(
  atom: VisualAtom,
  viewport: { readonly width: number; readonly height: number },
): boolean {
  if (atom.isDisabled || atom.isUnpaintedOverlay || atom.isMediaOrCodeCard) return false;
  const tagLower = atom.tag.toLowerCase();
  if (tagLower === 'canvas' || tagLower === 'video' || tagLower === 'iframe') return false;
  if (atom.kind === 'card' || atom.kind === 'table' || atom.kind === 'heading') return false;
  if (atom.subKind === 'field' || atom.subKind === 'segmented') return false;

  // Exclude text-bearing solid primary CTAs and pills (white primary CTA is legitimate on dark themes).
  const hasVisibleText = Boolean((atom.text ?? '').trim());
  const isPositiveIconIdentity =
    atom.isGraphicControl === true ||
    atom.controlTag === 'icon-button' ||
    atom.isCircularControl === true ||
    atom.role === 'img' ||
    /^(img|svg|icon|imageview|image)$/.test(tagLower);

  if (!isPositiveIconIdentity) return false;
  if (hasVisibleText && atom.isGraphicControl !== true && atom.controlTag !== 'icon-button') {
    return false;
  }

  const r = atom.visualRect ?? atom.rect;
  if (
    !Number.isFinite(r.left) ||
    !Number.isFinite(r.top) ||
    !Number.isFinite(r.right) ||
    !Number.isFinite(r.bottom) ||
    !Number.isFinite(r.width) ||
    !Number.isFinite(r.height)
  ) {
    return false;
  }
  if (r.width < 16 || r.height < 16 || r.width > 72 || r.height > 72) return false;
  if (r.left < 0 || r.top < 0 || r.right > viewport.width || r.bottom > viewport.height) {
    return false;
  }
  return true;
}

function boxIoU(a: BoxRect, b: BoxRect): number {
  const inter = intersectBoxRects(a, b);
  if (!inter) return 0;
  const ia = inter.width * inter.height;
  const ua = a.width * a.height + b.width * b.height - ia;
  return ua > 0 ? ia / ua : 0;
}

function isQrOrBarcodePattern(
  data: Uint8Array | Uint8ClampedArray,
  imgW: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
): boolean {
  const lineFracs = [0.2, 0.35, 0.5, 0.65, 0.8];
  const transitions: number[] = [];
  let darkPixels = 0;
  let brightPixels = 0;
  let sampled = 0;

  for (const f of lineFracs) {
    const py = y0 + Math.min(h - 1, Math.floor(h * f));
    let prevBright: boolean | undefined;
    let trans = 0;
    for (let lx = 0; lx < w; lx++) {
      const idx = (py * imgW + (x0 + lx)) * 4;
      const lum = fastLuminance(data[idx], data[idx + 1], data[idx + 2]);
      sampled++;
      const isB = lum >= 0.65;
      const isD = lum <= 0.1;
      if (isB) brightPixels++;
      if (isD) darkPixels++;
      if (isB || isD) {
        if (prevBright !== undefined && prevBright !== isB) trans++;
        prevBright = isB;
      }
    }
    transitions.push(trans);
  }
  for (const f of lineFracs) {
    const px = x0 + Math.min(w - 1, Math.floor(w * f));
    let prevBright: boolean | undefined;
    let trans = 0;
    for (let ly = 0; ly < h; ly++) {
      const idx = ((y0 + ly) * imgW + px) * 4;
      const lum = fastLuminance(data[idx], data[idx + 1], data[idx + 2]);
      const isB = lum >= 0.65;
      const isD = lum <= 0.1;
      if (isB || isD) {
        if (prevBright !== undefined && prevBright !== isB) trans++;
        prevBright = isB;
      }
    }
    transitions.push(trans);
  }

  const darkRatio = darkPixels / Math.max(1, sampled);
  const brightRatio = brightPixels / Math.max(1, sampled);
  const medTrans = median(transitions);
  return darkRatio >= 0.14 && brightRatio >= 0.25 && medTrans >= 8;
}

function isOuterRingDark(
  data: Uint8Array | Uint8ClampedArray,
  imgW: number,
  imgH: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  ringOffset: number,
): boolean {
  let dark = 0;
  let total = 0;
  const stepX = Math.max(1, Math.floor(w / 4));
  const stepY = Math.max(1, Math.floor(h / 4));
  const topY = y0 - ringOffset;
  const botY = y0 + h - 1 + ringOffset;
  const leftX = x0 - ringOffset;
  const rightX = x0 + w - 1 + ringOffset;

  const probe = (px: number, py: number) => {
    if (px < 0 || py < 0 || px >= imgW || py >= imgH) return;
    const idx = (py * imgW + px) * 4;
    total++;
    if (fastLuminance(data[idx], data[idx + 1], data[idx + 2]) <= 0.12) dark++;
  };

  for (let x = x0; x < x0 + w; x += stepX) {
    probe(x, topY);
    probe(x, botY);
  }
  for (let y = y0; y < y0 + h; y += stepY) {
    probe(leftX, y);
    probe(rightX, y);
  }
  return total >= 4 && dark / total >= 0.55;
}

/**
 * Pure bounded local-ROI dark-surface glare detector (zero `node:*`, zero full-frame BFS).
 *
 * Hard safety & performance budgets:
 * - Auto-verified dark canvas gate (`dominantLuminance <= 0.07` & `darkRatio >= 0.55`).
 * - Positive icon/avatar slot identity only (excludes primary CTAs, photos, QR/barcodes, charts, canvas).
 * - Hard caps: `<= 32` non-duplicate ROIs, each `<= 128×128` physical pixels, cumulative `<= 524,288` px.
 * - Uses 2D binary integral image for O(1) square erosion + pre-allocated `Uint32Array` 4-connected BFS queue.
 */
export function analyzeDarkSurfaceGlare(
  input: AnalyzeDarkSurfaceGlareInput,
): DarkSurfaceGlareResult {
  const { screenshot, atoms, viewport, scaleFactor, occlusionIndex } = input;
  if (
    typeof scaleFactor !== 'number' ||
    !Number.isFinite(scaleFactor) ||
    scaleFactor <= 0 ||
    !Number.isFinite(viewport.width) ||
    viewport.width <= 0 ||
    !Number.isFinite(viewport.height) ||
    viewport.height <= 0
  ) {
    return {
      state: 'skipped',
      skipReason: 'invalid-scale-factor',
      canvasDominantLuminance: 1,
      canvasDarkRatio: 0,
      roisEvaluated: 0,
      roisTruncated: 0,
      totalPixelsProcessed: 0,
      patches: [],
    };
  }
  if (!screenshot) {
    return {
      state: 'skipped',
      skipReason: 'missing-screenshot',
      canvasDominantLuminance: 1,
      canvasDarkRatio: 0,
      roisEvaluated: 0,
      roisTruncated: 0,
      totalPixelsProcessed: 0,
      patches: [],
    };
  }

  const canvas = sampleCanvasDarkness(screenshot);
  if (
    canvas.dominantLuminance > DARK_CANVAS_MAX_DOMINANT_LUMINANCE ||
    canvas.darkRatio < DARK_CANVAS_MIN_DARK_RATIO
  ) {
    return {
      state: 'skipped',
      skipReason: 'not-dark-canvas',
      canvasDominantLuminance: canvas.dominantLuminance,
      canvasDarkRatio: canvas.darkRatio,
      roisEvaluated: 0,
      roisTruncated: 0,
      totalPixelsProcessed: 0,
      patches: [],
    };
  }

  // Filter positive-identity small icon/avatar slots & deduplicate overlapping ROIs
  const candidates: Array<{ readonly atom: VisualAtom; readonly rect: BoxRect }> = [];
  let roisTruncated = 0;

  for (const atom of atoms) {
    if (!isEligibleSmallDecorativeIconSlot(atom, viewport)) continue;
    const rect = atom.visualRect ?? atom.rect;
    if (occlusionIndex && occlusionIndex.evaluate(rect).occluded) continue;
    if (candidates.some((c) => boxIoU(c.rect, rect) >= 0.5)) continue;
    if (candidates.length >= MAX_GLARE_ROIS) {
      roisTruncated++;
      continue;
    }
    candidates.push({ atom, rect });
  }

  if (candidates.length === 0) {
    return {
      state: 'skipped',
      skipReason: 'no-eligible-icon-slots',
      canvasDominantLuminance: canvas.dominantLuminance,
      canvasDarkRatio: canvas.darkRatio,
      roisEvaluated: 0,
      roisTruncated,
      totalPixelsProcessed: 0,
      patches: [],
    };
  }

  // Reuse pre-allocated typed workspaces (< 160 KiB total, zero per-call heap churn, zero Array.shift)
  const integral = SHARED_INTEGRAL;
  const eroded = SHARED_ERODED;
  const visited = SHARED_VISITED;
  const queue = SHARED_QUEUE;

  const { data, width: imgW, height: imgH } = screenshot;
  const erosionRadiusPx = Math.max(1, Math.min(12, Math.round(2.5 * scaleFactor)));
  const kernelSide = erosionRadiusPx * 2 + 1;
  const kernelNeed = kernelSide * kernelSide;
  const outerRingOffset = Math.max(2, Math.round(3 * scaleFactor));

  let roisEvaluated = 0;
  let totalPixelsProcessed = 0;
  const patches: DarkSurfaceGlarePatch[] = [];

  for (const { atom, rect } of candidates) {
    const x0 = Math.max(0, Math.floor(rect.left * scaleFactor));
    const y0 = Math.max(0, Math.floor(rect.top * scaleFactor));
    const x1 = Math.min(imgW, Math.ceil(rect.right * scaleFactor));
    const y1 = Math.min(imgH, Math.ceil(rect.bottom * scaleFactor));
    const w = x1 - x0;
    const h = y1 - y0;
    if (w < kernelSide || h < kernelSide) continue;
    if (w > MAX_GLARE_ROI_DIM_PX || h > MAX_GLARE_ROI_DIM_PX) {
      roisTruncated++;
      continue;
    }
    const roiPixels = w * h;
    if (totalPixelsProcessed + roiPixels > MAX_GLARE_TOTAL_PIXELS) {
      roisTruncated++;
      continue;
    }

    roisEvaluated++;
    totalPixelsProcessed += roiPixels;

    // 1. Build 2D binary integral image + natural-photo color check in single O(w*h) scan
    const stride = w + 1;
    integral.fill(0, 0, stride);
    let brightCount = 0;
    let colorfulOrMidtone = 0;
    let borderBright = 0;
    let borderTotal = 0;
    const borderMargin = Math.max(1, Math.round(2 * scaleFactor));

    for (let ly = 0; ly < h; ly++) {
      let rowSum = 0;
      const py = y0 + ly;
      const prevRowOff = ly * stride;
      const curRowOff = (ly + 1) * stride;
      integral[curRowOff] = 0;
      const onVertBorder = ly < borderMargin || ly >= h - borderMargin;
      let idx = (py * imgW + x0) * 4;
      for (let lx = 0; lx < w; lx++, idx += 4) {
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
        const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
        const diff = maxC - minC;
        const isBright =
          maxC >= 220 &&
          diff * 100 <= maxC * 14 &&
          (minC >= 222 || fastLuminance(r, g, b) >= 0.72);
        if (isBright) {
          brightCount++;
          rowSum++;
        } else if (diff * 100 > maxC * 22) {
          colorfulOrMidtone++;
        } else if (maxC > 100) {
          const lum = fastLuminance(r, g, b);
          if (lum > 0.14 && lum < 0.7) colorfulOrMidtone++;
        }
        if (onVertBorder || lx < borderMargin || lx >= w - borderMargin) {
          borderTotal++;
          if (isBright) borderBright++;
        }
        integral[curRowOff + lx + 1] = integral[prevRowOff + lx + 1] + rowSum;
      }
    }

    const brightRatio = brightCount / roiPixels;
    if (brightRatio < 0.2) continue;

    // Exclude colorful photos/portraits lacking a flat white sticker border
    const borderBrightRatio = borderBright / Math.max(1, borderTotal);
    if (colorfulOrMidtone / roiPixels >= 0.45 && borderBrightRatio < 0.72) continue;

    // Exclude QR codes / barcodes (a nearly solid white sticker >= 85% bright cannot be a QR code)
    if (brightRatio < 0.85 && isQrOrBarcodePattern(data, imgW, x0, y0, w, h)) continue;

    // Verify surrounding outer ring is dark (not inside a deliberate light card island)
    if (!isOuterRingDark(data, imgW, imgH, x0, y0, w, h, outerRingOffset)) continue;

    // 2. O(1)-per-pixel square morphological erosion via 2D integral image
    const yStart = erosionRadiusPx;
    const yEnd = h - erosionRadiusPx;
    const xStart = erosionRadiusPx;
    const xEnd = w - erosionRadiusPx;
    const interiorPixels = (yEnd - yStart) * (xEnd - xStart);
    const minCorePx = Math.ceil(MIN_GLARE_ERODED_CORE_AREA_LOGICAL_SQ * scaleFactor * scaleFactor);
    if (interiorPixels < minCorePx) continue;

    let maxComponentPx = 0;
    if (brightCount === roiPixels) {
      // Every pixel in the ROI is bright-low-sat -> entire interior passes erosion as 1 component.
      maxComponentPx = interiorPixels;
    } else {
      eroded.fill(0, 0, roiPixels);
      let erodedTotal = 0;

      for (let ly = yStart; ly < yEnd; ly++) {
        const topRow = (ly - erosionRadiusPx) * stride;
        const botRow = (ly + erosionRadiusPx + 1) * stride;
        const outRow = ly * w;
        for (let lx = xStart; lx < xEnd; lx++) {
          const leftCol = lx - erosionRadiusPx;
          const rightCol = lx + erosionRadiusPx + 1;
          const sum =
            integral[botRow + rightCol] -
            integral[topRow + rightCol] -
            integral[botRow + leftCol] +
            integral[topRow + leftCol];
          if (sum === kernelNeed) {
            eroded[outRow + lx] = 1;
            erodedTotal++;
          }
        }
      }

      if (erodedTotal < minCorePx) continue;
      if (erodedTotal === interiorPixels) {
        maxComponentPx = erodedTotal;
      } else {
        // 3. 4-connected BFS with pre-allocated Uint32Array queue (mark visited on enqueue)
        visited.fill(0, 0, roiPixels);
        for (let ly = yStart; ly < yEnd; ly++) {
          const rowOff = ly * w;
          for (let lx = xStart; lx < xEnd; lx++) {
            const startPos = rowOff + lx;
            if (eroded[startPos] === 0 || visited[startPos] !== 0) continue;
            let head = 0;
            let tail = 0;
            visited[startPos] = 1;
            queue[tail++] = startPos;
            while (head < tail) {
              const pos = queue[head++];
              const cx = pos % w;
              if (cx > 0) {
                const n = pos - 1;
                if (eroded[n] === 1 && visited[n] === 0) {
                  visited[n] = 1;
                  queue[tail++] = n;
                }
              }
              if (cx + 1 < w) {
                const n = pos + 1;
                if (eroded[n] === 1 && visited[n] === 0) {
                  visited[n] = 1;
                  queue[tail++] = n;
                }
              }
              if (pos >= w) {
                const n = pos - w;
                if (eroded[n] === 1 && visited[n] === 0) {
                  visited[n] = 1;
                  queue[tail++] = n;
                }
              }
              if (pos + w < roiPixels) {
                const n = pos + w;
                if (eroded[n] === 1 && visited[n] === 0) {
                  visited[n] = 1;
                  queue[tail++] = n;
                }
              }
            }
            if (tail > maxComponentPx) maxComponentPx = tail;
          }
        }
      }
    }

    const coreAreaLogicalSq = round2(maxComponentPx / (scaleFactor * scaleFactor));
    if (coreAreaLogicalSq >= MIN_GLARE_ERODED_CORE_AREA_LOGICAL_SQ) {
      patches.push({
        atomId: atom.id,
        selector: atom.selector,
        ...(atom.label ? { label: atom.label } : {}),
        rect,
        roiPhysicalPixels: roiPixels,
        erodedCoreAreaLogicalSq: coreAreaLogicalSq,
        brightPixelRatio: round2(brightRatio),
      });
    }
  }

  return {
    state: 'measured',
    canvasDominantLuminance: canvas.dominantLuminance,
    canvasDarkRatio: canvas.darkRatio,
    roisEvaluated,
    roisTruncated,
    totalPixelsProcessed,
    patches,
  };
}
