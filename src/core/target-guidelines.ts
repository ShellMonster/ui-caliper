import { hitBoundsKind, resolveHitRect } from './evidence/bounds.js';
import { GUIDELINE_CATALOG } from './guideline-catalog.js';
import { buildBoundedSpatialIndex, type SpatialQueryBudget } from './spatial-index.js';
import type { VisualAtom } from './types/atom.js';
import type { CoordUnit, ReportLang } from './types/base.js';
import type { BoxRect } from './types/bounds.js';
import type { GuidelineItem } from './types/l1/guideline.js';

export const MAX_GUIDELINE_ITEMS = 20;

type TargetRule = typeof GUIDELINE_CATALOG['web-target-size-minimum' | 'android-touch-target-spacing' | 'macos-pointer-target-size'];
type Target = {
  atom: VisualAtom;
  rect: BoxRect;
  hitRect: BoxRect;
  bounds: 'measured' | 'layout' | 'estimated';
  skipSubject: boolean;
};

const interactiveRole = /^(button|link|checkbox|radio|switch|tab|option|menuitem(?:checkbox|radio)?|combobox|textbox|searchbox|slider|spinbutton|listbox|treeitem|scrollbar)$/i;

function interactive(a: VisualAtom, web: boolean) {
  if (a.isDisabled || a.isUnpaintedOverlay || a.isInlineLink) return false;
  if (web) {
    return /^(button|a|input|select|textarea|summary)$/i.test(a.tag) || interactiveRole.test(a.role ?? '') ||
      (a.kind === 'control' && (a.subKind === 'button' || a.subKind === 'field' || a.subKind === 'nav-link' ||
        /^(icon-button|link|switch|option|button|input|select)$/.test(a.controlTag ?? '')));
  }
  return a.kind === 'control' && a.subKind !== 'label' && a.controlTag !== 'text';
}

// Direct SDK callers may supply an unclipped hit box alongside visible
// bounds. Preserve subpixel dimensions at the WCAG tangency boundary.
function webTargetRect(hit: BoxRect, viewport: BoxRect, clip = viewport): BoxRect | null {
  const left = Math.max(hit.left, viewport.left, clip.left);
  const top = Math.max(hit.top, viewport.top, clip.top);
  const right = Math.min(hit.right, viewport.right, clip.right);
  const bottom = Math.min(hit.bottom, viewport.bottom, clip.bottom);
  if (right <= left || bottom <= top) return null;
  if (left === hit.left && top === hit.top && right === hit.right && bottom === hit.bottom) return hit;
  return { left, top, right, bottom, width: right - left, height: bottom - top,
    midX: (left + right) / 2, midY: (top + bottom) / 2 };
}

function epsilon(r: BoxRect) {
  return Math.max(1, Math.abs(r.left), Math.abs(r.right), Math.abs(r.top), Math.abs(r.bottom)) * 1e-9;
}

function separation(a: BoxRect, b: BoxRect) {
  return Math.hypot(Math.max(0, a.left - b.right, b.left - a.right), Math.max(0, a.top - b.bottom, b.top - a.bottom));
}

export function evaluateTargets(rule: TargetRule, atoms: readonly VisualAtom[], viewport: BoxRect, lang: ReportLang) {
  const { platform, profile, message, exceptions, ...metadata } = rule;
  const web = platform === 'web';
  const android = platform === 'android';
  const limit = rule.referenceValue;
  const targets: Target[] = [];
  let controls = 0;
  const visible = (r: BoxRect) => r.width > 0 && r.height > 0 && r.left < viewport.right && r.right > 0 &&
    r.top < viewport.bottom && r.bottom > 0;
  for (const atom of atoms) {
    if (!interactive(atom, web) || !visible(atom.visibleRect ?? atom.rect)) continue;
    controls++;
    const hit = resolveHitRect(atom);
    const bounds = hitBoundsKind(hit);
    if (android && bounds !== 'measured') continue;
    const rect = web ? webTargetRect(hit.rect, viewport, atom.visibleRect) : hit.rect;
    if (!rect || !visible(rect)) continue;
    let skipSubject = false;
    if (platform === 'macos') {
      const vis = atom.visibleRect;
      const clippedHalfHidden =
        vis !== undefined &&
        hit.rect.width > 0 &&
        hit.rect.height > 0 &&
        vis.height < hit.rect.height * 0.5;
      if (atom.isEdgeHandle === true || atom.tag === 'Splitter' || atom.tag === 'AXSplitter' || clippedHalfHidden) {
        skipSubject = true;
      }
    } else if (web) {
      // Do not evaluate a partially off-screen viewport/scroll sliver as an undersized subject when
      // the control's unclipped layout box is substantially larger (e.g. a 32px tree row showing 1px
      // at the viewport bottom edge or a 20px command row showing 2px at a scroll container edge).
      // Keep the clipped target in `targets` so it remains in the neighbor geometry set!
      const isClippedSliver =
        (rect.height < 6 && hit.rect.height >= 16 && rect.height < hit.rect.height * 0.35) ||
        (rect.width < 6 && hit.rect.width >= 16 && rect.width < hit.rect.width * 0.35);
      const isViewportVerticalClip =
        hit.rect.width >= limit &&
        hit.rect.height >= limit &&
        rect.height < limit &&
        ((hit.rect.bottom > viewport.bottom && Math.abs(rect.bottom - viewport.bottom) <= 0.5) ||
          (hit.rect.top < viewport.top && Math.abs(rect.top - viewport.top) <= 0.5)) &&
        Math.abs(rect.left - Math.max(viewport.left, hit.rect.left)) <= 0.5 &&
        Math.abs(rect.right - Math.min(viewport.right, hit.rect.right)) <= 0.5;
      skipSubject = isClippedSliver || isViewportVerticalClip;
    }
    targets.push({ atom, rect, hitRect: hit.rect, bounds, skipSubject });
  }
  if (!controls) return { skipReason: 'no-applicable-rules' };
  if (android && targets.length < 2) return { skipReason: targets.length ? 'insufficient-hit-rects' : 'missing-measured-hit-rect' };
  if (!targets.length) return { skipReason: 'insufficient-evidence' };

  const items: GuidelineItem[] = [];
  let truncated = 0;
  const emit = (a: Target, b?: Target, distances?: { gap?: number; centerDistance?: number; rectangleDistance?: number }) => {
    if (items.length >= MAX_GUIDELINE_ITEMS) { truncated++; return; }
    const peers = b ? [a.atom, b.atom] : [a.atom];
    items.push({
      ...metadata, scope: b ? 'pair' : 'control',
      message: message[lang], exceptions: exceptions[lang],
      atomIds: peers.map(p => p.id), selectors: peers.map(p => p.selector),
      measured: { width: a.rect.width, height: a.rect.height, bounds: a.bounds, ...distances },
    });
  };
  const small = (r: BoxRect) => Math.min(r.width, r.height) < limit - epsilon(r);
  if (platform === 'macos') {
    for (const a of targets) if (!a.skipSubject && small(a.rect)) emit(a);
    return { items, truncated };
  }

  const index = buildBoundedSpatialIndex(targets.map(value => ({
    minX: value.rect.left, maxX: value.rect.right, minY: value.rect.top, maxY: value.rect.bottom,
    orderKey: value.atom.id, value,
  })));
  const ancestorSetByArray = new Map<readonly string[], ReadonlySet<string>>();
  const hasAncestor = (atom: VisualAtom, ancestorId: string): boolean => {
    const ids = atom.ancestorAtomIds;
    if (ids.length === 0) return false;
    if (ids.length <= 4) return ids.includes(ancestorId);
    let set = ancestorSetByArray.get(ids);
    if (!set) {
      set = new Set(ids);
      ancestorSetByArray.set(ids, set);
    }
    return set.has(ancestorId);
  };
  // Cap raw hits and node/entry visits before exclusions. Abandon incomplete
  // neighborhoods cleanly rather than fabricating a pass on pathological layouts.
  const ruleCap = Math.min(512 * targets.length, 262_144);
  const budget: SpatialQueryBudget = {
    nodesRemaining: ruleCap,
    entriesRemaining: ruleCap,
    predicateCallsRemaining: ruleCap,
  };
  for (const a of targets) {
    if (a.skipSubject) continue;
    const r = a.rect;
    if (web && !small(r)) continue;
    const query = web
      ? index.queryBounded(r.midX - limit, r.midY - limit, r.midX + limit, r.midY + limit, {
          maxResults: 128,
          budget,
        })
      : index.queryBounded(r.left - limit, r.top - limit, r.right + limit, r.bottom + limit, {
          maxResults: 128,
          budget,
        });
    if (!query.complete) return { skipReason: 'candidates-truncated' };
    for (const b of query.items) {
      if (a.atom.id === b.atom.id || a.atom.fixedOverlayGroupId !== b.atom.fixedOverlayGroupId ||
          hasAncestor(a.atom, b.atom.id) || hasAncestor(b.atom, a.atom.id)) continue;
      const s = b.rect;
      const eps = Math.max(epsilon(r), epsilon(s));
      if (android) {
        if (a.atom.id > b.atom.id) continue;
        const gap = separation(r, s);
        if (gap > eps && gap < limit - eps) emit(a, b, { gap });
      } else {
        const rectangleDistance = Math.hypot(Math.max(0, s.left - r.midX, r.midX - s.right),
          Math.max(0, s.top - r.midY, r.midY - s.bottom));
        // For a viewport/scroll-clipped neighbor `b`, its visible box `s` still blocks `a`'s 24px
        // spacing circle (`rectangleDistance`), while its unclipped `hitRect` gives its true center
        // so edge-clipping cannot artificially pull a neighbor's center closer to `a`.
        const peerForCenter = b.skipSubject ? b.hitRect : s;
        const centerDistance = Math.hypot(r.midX - peerForCenter.midX, r.midY - peerForCenter.midY);
        if (rectangleDistance < limit / 2 - eps || (small(peerForCenter) && centerDistance < limit - eps)) {
          emit(a, b, { centerDistance, rectangleDistance });
          break; // one witness per undersized target
        }
      }
    }
  }
  return { items, truncated };
}

/**
 * Evaluates L1 `icon-control-accessible-name` across Web, Android, iOS, and macOS.
 * Only flags independent, actionable, non-decorative, visible icon-only controls whose
 * verified computed accessible name state is `'empty'` (`'unknown'` / redacted nodes skip cleanly).
 * Never exports raw accessible name text.
 */
export function evaluateIconAccessibleNames(
  atoms: readonly VisualAtom[],
  viewport: BoxRect,
  unit: CoordUnit,
  lang: ReportLang,
  extraIconTargets?: readonly VisualAtom[],
  extraIconTargetsTruncated = 0,
): { readonly skipReason: string } | { readonly items: GuidelineItem[]; readonly truncated: number } {
  const rule = GUIDELINE_CATALOG['icon-control-accessible-name'];
  const { platform: _p, profile: _pr, message, exceptions, ...meta } = rule;
  const items: GuidelineItem[] = [];
  let truncated =
    Number.isFinite(extraIconTargetsTruncated) && extraIconTargetsTruncated > 0
      ? Math.floor(extraIconTargetsTruncated)
      : 0;
  let evaluated = 0;
  let unknownCount = 0;
  const seenIds = new Set<string>();

  const candidates =
    extraIconTargets && extraIconTargets.length > 0 ? [...atoms, ...extraIconTargets] : atoms;

  for (const atom of candidates) {
    if (seenIds.has(atom.id)) continue;
    seenIds.add(atom.id);
    if (atom.kind !== 'control') continue;
    if (atom.isGraphicControl !== true && atom.controlTag !== 'icon-button') continue;
    if (atom.isDisabled || atom.isUnpaintedOverlay || atom.isBrandLogo) continue;
    const vis = atom.visibleRect ?? atom.rect;
    if (
      vis.width <= 0 ||
      vis.height <= 0 ||
      vis.right <= viewport.left ||
      vis.left >= viewport.right ||
      vis.bottom <= viewport.top ||
      vis.top >= viewport.bottom
    ) {
      continue;
    }
    if (atom.accessibleNameState === undefined) continue;
    if (atom.accessibleNameState === 'unknown') {
      unknownCount++;
      continue;
    }
    evaluated++;
    if (atom.accessibleNameState === 'empty') {
      if (items.length >= MAX_GUIDELINE_ITEMS) {
        truncated++;
        continue;
      }
      items.push({
        ...meta,
        unit,
        scope: atom.regionId || 'main',
        measured: { accessibleNameState: 'empty' },
        atomIds: [atom.id],
        selectors: [atom.selector],
        message: message[lang],
        exceptions: exceptions[lang],
      });
    }
  }

  if (evaluated === 0) {
    return {
      skipReason: unknownCount > 0 ? 'accessible-name-unknown' : 'no-icon-controls',
    };
  }
  return { items, truncated };
}
