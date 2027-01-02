import { resolveHitRect, resolveIntrinsicVisualRect } from './evidence/bounds.js';
import { round2 } from './geometry.js';
import type { VisualAtom } from './types/atom.js';
import type { PlatformKind } from './types/base.js';
import type { BoxRect } from './types/bounds.js';

/**
 * Single Source of Truth (SSOT) platform upper bounds for compact single-line inline controls
 * (dropdowns, inline buttons, segmented bars, filter pills). Shared by L0, L1, L2, and L3.
 */
export const PLATFORM_COMPACT_CONTROL_HEIGHT_MAX: Readonly<Record<PlatformKind, number>> =
  Object.freeze({
    ios: 44,
    android: 44,
    web: 40,
    macos: 36,
  });

export const FULL_WIDTH_CTA_RATIO = 0.72;
export const INLINE_BLOAT_FONT_RATIO = 3.0;
export const EXTREME_BLOAT_FONT_RATIO = 3.6;

export interface ControlHeightMetrics {
  readonly visualRect: BoxRect;
  readonly visualHeight: number;
  readonly hitRect: BoxRect;
  readonly hitHeight: number;
  readonly isFullWidthPrimaryCta: boolean;
  readonly isMultiLine: boolean;
  readonly hasDistinctSurface: boolean;
}

export function getPlatformCompactHeightMax(platform: PlatformKind): number {
  return PLATFORM_COMPACT_CONTROL_HEIGHT_MAX[platform];
}

/**
 * SSOT intrinsic visual height reader used by L0, L1, L2, L3, overlay badges, and standards metrics.
 * Reads `visualRect ?? rect` so viewport/scroll-container clipping (`visibleRect`) never shrinks a
 * control's measured intrinsic height.
 */
export function resolveEffectiveVisualHeight(
  atom: Pick<VisualAtom, 'rect' | 'visualRect' | 'visibleRect' | 'boundsEvidence'>,
): number {
  return round2(resolveIntrinsicVisualRect(atom as VisualAtom).rect.height);
}

/**
 * SSOT predicate identifying binary toggle and continuous range widgets whose intrinsic
 * track height is structurally distinct from rectangular buttons, inputs, and selects.
 */
export function isToggleOrRangeWidget(
  atom: Pick<VisualAtom, 'controlTag' | 'role'>,
): boolean {
  return (
    atom.controlTag === 'switch' ||
    atom.role === 'switch' ||
    atom.controlTag === 'checkbox' ||
    atom.controlTag === 'radio' ||
    atom.controlTag === 'slider'
  );
}

export function isFullWidthPrimaryCtaAtom(
  atom: Pick<VisualAtom, 'kind' | 'subKind' | 'controlTag' | 'rect' | 'visualRect' | 'visibleRect' | 'boundsEvidence' | 'lineCount' | 'wrappedLineCount' | 'inNavContainer'>,
  containerWidth: number,
): boolean {
  if (atom.kind !== 'control') return false;
  if (atom.subKind !== 'button' && atom.controlTag !== 'button') return false;
  if (atom.inNavContainer) return false;
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return false;
  const vis = resolveIntrinsicVisualRect(atom as VisualAtom).rect;
  const lines = atom.lineCount ?? atom.wrappedLineCount ?? 1;
  return lines <= 1 && vis.width / containerWidth >= FULL_WIDTH_CTA_RATIO - 1e-6;
}

export function isMultiLineControlAtom(
  atom: Pick<VisualAtom, 'tag' | 'controlTag' | 'role' | 'lineCount' | 'wrappedLineCount'>,
): boolean {
  const tag = atom.tag.toLowerCase();
  if (tag === 'textarea' || atom.controlTag === 'textarea' || tag === 'axtextarea') return true;
  if (atom.role === 'textbox' && (atom.lineCount ?? atom.wrappedLineCount ?? 1) >= 2) return true;
  return (atom.lineCount ?? atom.wrappedLineCount ?? 1) >= 2;
}

/**
 * Resolves unified visual height (painted chrome) vs hit height (interactive target area).
 */
export function resolveControlHeightMetrics(
  atom: VisualAtom,
  containerWidth: number,
): ControlHeightMetrics {
  const visualRect = resolveIntrinsicVisualRect(atom).rect;
  const hitRect = resolveHitRect(atom).rect;
  return {
    visualRect,
    visualHeight: round2(visualRect.height),
    hitRect,
    hitHeight: round2(hitRect.height),
    isFullWidthPrimaryCta: isFullWidthPrimaryCtaAtom(atom, containerWidth),
    isMultiLine: isMultiLineControlAtom(atom),
    hasDistinctSurface: atom.hasDistinctSurface === true,
  };
}

/**
 * Determines whether an atom is eligible for compact single-line inline control height checks
 * (excludes full-width primary CTAs, multi-line textareas, cards, tables, labels, switches,
 * graphic icon-only buttons, and surfaceless plain text links).
 */
export function isCompactInlineControlCandidate(
  atom: VisualAtom,
  containerWidth: number,
  options?: { readonly requireDistinctSurface?: boolean },
): boolean {
  if (atom.kind !== 'control' || atom.isDisabled || atom.isGraphicControl) return false;
  if (atom.subKind === 'label' || atom.controlTag === 'text' || isToggleOrRangeWidget(atom)) {
    return false;
  }
  if (atom.controlTag === 'icon-button' || atom.isCircularControl) return false;
  if (atom.isEdgeHandle || atom.isFloatingTool || atom.isCornerDismissButton) return false;
  if (atom.inNavContainer && atom.subKind === 'nav-link') return false;
  const m = resolveControlHeightMetrics(atom, containerWidth);
  if (m.visualHeight <= 0 || m.visualRect.width <= 0) return false;
  if (m.isFullWidthPrimaryCta || m.isMultiLine) return false;
  if (options?.requireDistinctSurface !== false && !m.hasDistinctSurface) return false;
  return true;
}

export interface BloatedControlEvaluation {
  readonly bloated: boolean;
  readonly reason?: 'inline-bloat' | 'extreme-ratio';
  readonly ratio: number;
  readonly platformMax: number;
}

/**
 * SSOT bloat predicate shared by L3 `control-font-proportion-imbalance`.
 * - Inline bloat: `visualHeight / fontSize >= 3.0` AND `visualHeight > platformCompactMax`.
 * - Extreme bloat: `visualHeight / fontSize >= 3.6`.
 */
export function evaluateInlineControlBloat(params: {
  readonly platform: PlatformKind;
  readonly visualHeight: number;
  readonly fontSize: number;
  readonly isFullWidthPrimaryCta?: boolean;
  readonly isMultiLine?: boolean;
  readonly hasDistinctSurface?: boolean;
}): BloatedControlEvaluation {
  const platformMax = getPlatformCompactHeightMax(params.platform);
  if (
    params.hasDistinctSurface !== true ||
    params.isFullWidthPrimaryCta === true ||
    params.isMultiLine === true ||
    !Number.isFinite(params.visualHeight) ||
    params.visualHeight <= 0 ||
    !Number.isFinite(params.fontSize) ||
    params.fontSize <= 0
  ) {
    return { bloated: false, ratio: 0, platformMax };
  }
  const ratio = round2(params.visualHeight / params.fontSize);
  if (ratio >= EXTREME_BLOAT_FONT_RATIO - 1e-6) {
    return { bloated: true, reason: 'extreme-ratio', ratio, platformMax };
  }
  if (
    ratio >= INLINE_BLOAT_FONT_RATIO - 1e-6 &&
    params.visualHeight > platformMax + 1e-6
  ) {
    return { bloated: true, reason: 'inline-bloat', ratio, platformMax };
  }
  return { bloated: false, ratio, platformMax };
}
