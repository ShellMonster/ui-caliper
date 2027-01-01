import { intersectBoxRects, round2 } from '../core/geometry.js';
import type { VisualAtom } from '../core/types/atom.js';
import type { LayerKind } from '../core/types/base.js';
import type { BoxRect } from '../core/types/bounds.js';
import type { TransientChromeOcclusion } from '../core/types/signals.js';

const MAX_NATIVE_TRANSIENT_OCCLUSIONS = 16;
const MAX_NATIVE_CHROME_TARGETS = 64;

const MODAL_OR_MENU_LAYER_KINDS: ReadonlySet<LayerKind> = new Set([
  'dialog',
  'drawer',
  'dropdown',
  'menu',
]);

export interface NativeForegroundOverlayCandidate {
  readonly kind: LayerKind;
  readonly label: string;
  readonly selector: string;
  readonly rect: BoxRect;
  readonly sameFrameVerified: boolean;
}

/**
 * Shared same-frame Android/iOS helper detecting non-modal compact foreground banners/toasts
 * overlapping persistent base-layer bottom-bar / top-bar / FAB chrome.
 * Strictly requires same-frame window/nesting order evidence (never stitches cross-time shots).
 */
export function collectNativeTransientChromeOcclusions(params: {
  readonly baseAtoms: readonly VisualAtom[];
  readonly overlays: readonly NativeForegroundOverlayCandidate[];
  readonly viewport: { readonly width: number; readonly height: number };
}): readonly TransientChromeOcclusion[] {
  const { baseAtoms, overlays, viewport } = params;
  const vw = viewport.width;
  const vh = viewport.height;
  if (overlays.length === 0 || baseAtoms.length === 0 || vw <= 0 || vh <= 0) return [];

  // Exclude if any same-frame modal dialog/drawer is active over the base layer.
  const hasActiveModal = overlays.some(
    (o) =>
      o.kind === 'dialog' ||
      o.kind === 'drawer' ||
      (o.rect.width >= vw * 0.9 && o.rect.height >= vh * 0.85),
  );
  if (hasActiveModal) return [];

  const maxBannerHeight = Math.min(120, vh * 0.22);
  const compactBanners = overlays
    .filter((o) => {
      if (!o.sameFrameVerified) return false;
      if (MODAL_OR_MENU_LAYER_KINDS.has(o.kind)) return false;
      if (o.rect.width < 24 || o.rect.height < 16 || o.rect.height > maxBannerHeight) return false;
      if (o.rect.width * o.rect.height > 0.25 * vw * vh) return false;
      return true;
    })
    .slice(0, MAX_NATIVE_TRANSIENT_OCCLUSIONS);

  if (compactBanners.length === 0) return [];

  const chromeTargets: Array<{
    readonly atom: VisualAtom;
    readonly kind: 'bottom-bar' | 'top-bar' | 'fab';
    readonly rect: BoxRect;
  }> = [];
  for (const atom of baseAtoms) {
    if (chromeTargets.length >= MAX_NATIVE_CHROME_TARGETS) break;
    if (atom.kind !== 'control' || atom.isDisabled) continue;
    const r = atom.visibleRect ?? atom.rect;
    if (r.width < 12 || r.height < 12) continue;
    let kind: 'bottom-bar' | 'top-bar' | 'fab' | null = null;
    if (atom.isFloatingTool) {
      kind = 'fab';
    } else if (atom.inPageHeader || (atom.inNavContainer && r.top <= 96)) {
      kind = 'top-bar';
    } else if (atom.inNavContainer && r.bottom >= vh - 120) {
      kind = 'bottom-bar';
    }
    if (kind) chromeTargets.push({ atom, kind, rect: r });
  }

  if (chromeTargets.length === 0) return [];

  const out: TransientChromeOcclusion[] = [];
  for (const banner of compactBanners) {
    if (out.length >= MAX_NATIVE_TRANSIENT_OCCLUSIONS) break;
    for (const target of chromeTargets) {
      if (out.length >= MAX_NATIVE_TRANSIENT_OCCLUSIONS) break;
      const inter = intersectBoxRects(banner.rect, target.rect);
      if (!inter || inter.width < 6 || inter.height < 6) continue;
      const targetArea = Math.max(1, target.rect.width * target.rect.height);
      const overlapRatio = (inter.width * inter.height) / targetArea;
      const overlapDepthPx = Math.min(inter.width, inter.height);
      if (overlapRatio < 0.15 && overlapDepthPx < 10) continue;
      out.push({
        bannerSelector: banner.selector,
        bannerLabel: banner.label,
        bannerRect: banner.rect,
        chromeSelector: target.atom.selector,
        chromeLabel: target.atom.label,
        chromeAtomId: target.atom.id,
        chromeKind: target.kind,
        chromeRect: target.rect,
        overlapRect: inter,
        overlapRatio: round2(overlapRatio),
        overlapDepthPx: round2(overlapDepthPx),
        visuallyOccluded: true,
        hitIntercepted: true,
        sameFrameVerified: true,
      });
    }
  }

  return out;
}
