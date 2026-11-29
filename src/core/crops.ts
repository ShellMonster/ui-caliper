import type { BoxRect, CropRect, LayoutFinding } from './types.js';

export interface CropPlanOptions {
  /** Horizontal context padding around the union box (px). Default: 48 */
  readonly padX?: number;
  /** Vertical context padding around the union box (px). Default: 40 */
  readonly padY?: number;
  /** Extra top padding to ensure monospace redline callout labels never clip (px). Default: 24 */
  readonly extraTopPad?: number;
  /** Minimum crop width/height so tiny buttons keep enough surrounding context (px). Default: 320x140 */
  readonly minWidth?: number;
  readonly minHeight?: number;
  /** Maximum crop width/height so far-apart findings stay focused rather than full-screen (px). Default: 960x540 */
  readonly maxWidth?: number;
  readonly maxHeight?: number;
  /** Overlap ratio [0..1] above which two nearby finding crops merge into one focused capture. Default: 0.7 */
  readonly mergeOverlapRatio?: number;
  /** Hard cap on cropped screenshots captured per page. Default: 12 */
  readonly maxCropsPerPage?: number;
}

export interface PlannedFindingCrop {
  readonly id: string;
  readonly findings: readonly LayoutFinding[];
  readonly clip: CropRect;
  readonly severity: 'error' | 'warn';
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function computeClipForBox(
  union: { left: number; top: number; right: number; bottom: number },
  viewport: { width: number; height: number },
  opts: Required<CropPlanOptions>,
): CropRect | null {
  const vw = Math.floor(viewport.width);
  const vh = Math.floor(viewport.height);
  if (vw < 8 || vh < 8) return null;

  let left = union.left - opts.padX;
  let right = union.right + opts.padX;
  let top = union.top - opts.padY - opts.extraTopPad;
  let bottom = union.bottom + opts.padY;

  // Enforce minimum dimensions around center for clear visual context
  const targetMinW = Math.min(opts.minWidth, vw);
  const targetMinH = Math.min(opts.minHeight, vh);
  const curW = right - left;
  if (curW < targetMinW) {
    const grow = (targetMinW - curW) / 2;
    left -= grow;
    right += grow;
  }
  const curH = bottom - top;
  if (curH < targetMinH) {
    const grow = (targetMinH - curH) / 2;
    top -= grow;
    bottom += grow;
  }

  // Clamp into viewport while preserving width/height when possible
  const maxW = Math.min(opts.maxWidth, vw);
  const maxH = Math.min(opts.maxHeight, vh);

  let width = Math.min(maxW, Math.round(right - left));
  let height = Math.min(maxH, Math.round(bottom - top));
  let x = Math.round(left);
  let y = Math.round(top);

  if (x < 0) x = 0;
  if (y < 0) y = 0;
  if (x + width > vw) x = Math.max(0, vw - width);
  if (y + height > vh) y = Math.max(0, vh - height);
  width = Math.min(width, vw - x);
  height = Math.min(height, vh - y);

  if (width < 4 || height < 4) return null;
  return { x, y, width, height };
}

function unionRects(a: BoxRect, b: BoxRect) {
  return {
    left: Math.min(a.left, b.left),
    top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right),
    bottom: Math.max(a.bottom, b.bottom),
  };
}

function clipOverlapRatio(a: CropRect, b: CropRect): number {
  const ox = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const oy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const inter = ox * oy;
  if (inter <= 0) return 0;
  const minArea = Math.min(a.width * a.height, b.width * b.height);
  return minArea > 0 ? inter / minArea : 0;
}

/**
 * Pure, deterministic planner that turns `LayoutFinding[]` into clean, clamped,
 * deduplicated local crop regions ready for Playwright `page.screenshot({ clip })`.
 */
export function planFindingCrops(
  findings: readonly LayoutFinding[],
  viewport: { readonly width: number; readonly height: number },
  userOptions: CropPlanOptions = {},
): PlannedFindingCrop[] {
  if (findings.length === 0) return [];

  const opts: Required<CropPlanOptions> = {
    padX: clamp(userOptions.padX ?? 48, 0, 240),
    padY: clamp(userOptions.padY ?? 40, 0, 240),
    extraTopPad: clamp(userOptions.extraTopPad ?? 24, 0, 120),
    minWidth: clamp(userOptions.minWidth ?? 320, 40, 1600),
    minHeight: clamp(userOptions.minHeight ?? 140, 40, 1200),
    maxWidth: clamp(userOptions.maxWidth ?? 960, 160, 2400),
    maxHeight: clamp(userOptions.maxHeight ?? 540, 120, 1600),
    mergeOverlapRatio: clamp(userOptions.mergeOverlapRatio ?? 0.7, 0.1, 1),
    maxCropsPerPage: Math.floor(clamp(userOptions.maxCropsPerPage ?? 12, 1, 50)),
  };

  // Prioritize errors first, then largest absolute pixel deviation
  const prioritized = [...findings].sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'error' ? -1 : 1;
    return Math.abs(b.deltaPx) - Math.abs(a.deltaPx);
  });

  const groups: Array<{ findings: LayoutFinding[]; clip: CropRect }> = [];

  for (const finding of prioritized) {
    const rawUnion = unionRects(finding.subject.rect, finding.anchor.rect);
    const unionW = rawUnion.right - rawUnion.left;
    const unionH = rawUnion.bottom - rawUnion.top;

    // If anchor and subject are extremely far apart (> maxWidth or > maxHeight), focus tightly on subject
    const targetBox =
      unionW + opts.padX * 2 > opts.maxWidth || unionH + opts.padY * 2 > opts.maxHeight
        ? {
            left: finding.subject.rect.left,
            top: finding.subject.rect.top,
            right: finding.subject.rect.right,
            bottom: finding.subject.rect.bottom,
          }
        : rawUnion;

    const clip = computeClipForBox(targetBox, viewport, opts);
    if (!clip) continue;

    // Merge into an existing crop group if overlap >= mergeOverlapRatio and merged stays within max bounds
    let merged = false;
    for (const group of groups) {
      if (clipOverlapRatio(group.clip, clip) >= opts.mergeOverlapRatio) {
        const mergedLeft = Math.min(group.clip.x, clip.x);
        const mergedTop = Math.min(group.clip.y, clip.y);
        const mergedRight = Math.max(group.clip.x + group.clip.width, clip.x + clip.width);
        const mergedBottom = Math.max(group.clip.y + group.clip.height, clip.y + clip.height);
        const mergedW = mergedRight - mergedLeft;
        const mergedH = mergedBottom - mergedTop;
        if (mergedW <= opts.maxWidth && mergedH <= opts.maxHeight) {
          group.clip = { x: mergedLeft, y: mergedTop, width: mergedW, height: mergedH };
          group.findings.push(finding);
          merged = true;
          break;
        }
      }
    }

    if (!merged) {
      if (groups.length >= opts.maxCropsPerPage) continue;
      groups.push({ findings: [finding], clip });
    }
  }

  return groups.map((g, idx) => ({
    id: `CROP-${idx + 1}`,
    findings: g.findings,
    clip: g.clip,
    severity: g.findings.some((f) => f.severity === 'error') ? 'error' : 'warn',
  }));
}
