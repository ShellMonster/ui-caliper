import type { VisualAtom } from '../../../../core/types/atom.js';
import type { BoxRect } from '../../../../core/types/bounds.js';
import {
  getComposedClosest,
  getComposedParent,
  isComposedDescendantOrSame,
  MAX_COMPOSED_HOPS,
} from '../../page-shared/composed.js';
import { MAX_TARGET_ATTEMPTS, MAX_TARGET_PROBES } from '../wire/limits.js';
import { OVERLAY_PRUNE_SELECTOR, type ExtractorContext } from './context.js';
import type { SampleResult } from './sample.js';
import type { VisibilityResult } from './visibility/cull.js';

export interface WebTargetsCollection {
  readonly webTargets: VisualAtom[];
  readonly webTargetsTruncated?: boolean;
  readonly webTargetBudget?: { readonly attempted: number; readonly probes: number };
}

export function collectWebTargets(
  ctx: ExtractorContext,
  sample: SampleResult,
  visibility: VisibilityResult,
): WebTargetsCollection {
  const {
    hasExplicitRoot,
    rootScope,
    excludeOverlays,
    maxAtoms,
    getRect,
    getStyle,
    clipVisibleBox,
    buildSelector,
  } = ctx;

  const webTargets: VisualAtom[] = [];
  const ids = new WeakMap<HTMLElement, string>();

  const inlineLink = (el: HTMLElement) => {
    if (getStyle(el).display !== 'inline') return false;
    let node: HTMLElement | null = el;
    for (let depth = 0; node && depth < 5; depth++, node = node.parentElement) {
      if (node.parentElement?.matches('p, [role="paragraph"]')) return true;
      if (node !== el && getStyle(node).display !== 'inline') break;
      for (const sibling of [node.previousSibling, node.nextSibling]) {
        if (sibling?.nodeType === Node.TEXT_NODE && sibling.textContent?.trim()) return true;
      }
    }
    return false;
  };

  const webTargetBudget = { attempted: 0, probes: 0 };
  const canHit = (el: HTMLElement, r: BoxRect) => {
    const hit = (x: number, y: number) => {
      webTargetBudget.probes++;
      const hits = visibility.getHitElementsAt(x, y, true);
      for (let i = 0; i < Math.min(hits.length, 32); i++) {
        const h = hits[i];
        if (isComposedDescendantOrSame(el, h)) return true;
        if (hasExplicitRoot && !isComposedDescendantOrSame(rootScope, h)) continue;
        const overlay = excludeOverlays && getComposedClosest(h, OVERLAY_PRUNE_SELECTOR);
        if (overlay && !isComposedDescendantOrSame(overlay, el)) continue;
        return false;
      }
      return false;
    };
    if (hit(r.midX, r.midY)) return true;
    const dx = Math.min(0.5, r.width / 4);
    const dy = Math.min(0.5, r.height / 4);
    return (
      hit(r.left + dx, r.midY) ||
      hit(r.right - dx, r.midY) ||
      hit(r.midX, r.top + dy) ||
      hit(r.midX, r.bottom - dy)
    );
  };

  const layers = new Map<HTMLElement, string>();
  const targetLayer = (el: HTMLElement) => {
    let inList = false;
    let node: HTMLElement | null = el;
    for (
      let depth = 0;
      node && node !== document.body && depth < MAX_COMPOSED_HOPS;
      depth++, node = getComposedParent(node)
    ) {
      if (node.matches('dialog[open], dialog:modal, :popover-open, [role="dialog"], [role="alertdialog"]')) {
        return node;
      }
      if (node.matches('[role="menu"], [role="listbox"]')) inList = true;
      else if (
        inList &&
        node.matches('main, nav, header, footer, aside, [role="navigation"], [role="main"], [role="complementary"]')
      ) {
        inList = false;
      }
      if (!inList) continue;
      const pos = getStyle(node).position;
      if (
        pos === 'fixed' ||
        pos === 'absolute' ||
        node.matches('[data-lrp-overlay-shell], [data-floating-popup="true"], [data-radix-popper-content-wrapper]')
      ) {
        return node;
      }
    }
    return null;
  };

  for (const el of sample.targetNodes ?? []) {
    const role = el.getAttribute('role')?.trim().toLowerCase();
    if (el.matches(':disabled, [disabled]') || getComposedClosest(el, '[aria-disabled="true"], [inert]')) {
      continue;
    }
    const style = getStyle(el);
    if (
      style.pointerEvents === 'none' ||
      style.visibility !== 'visible' ||
      ((el.tagName === 'A' || role === 'link') && inlineLink(el))
    ) {
      continue;
    }
    const rect = clipVisibleBox(el, true);
    if (typeof rect === 'boolean') continue;
    const rawRect = getRect(el);
    const hitRect: BoxRect | undefined =
      rawRect.width > 0 &&
      rawRect.height > 0 &&
      (rawRect.width - rect.width > 1e-4 || rawRect.height - rect.height > 1e-4)
        ? {
            left: rawRect.left,
            top: rawRect.top,
            right: rawRect.right,
            bottom: rawRect.bottom,
            width: rawRect.right - rawRect.left,
            height: rawRect.bottom - rawRect.top,
            midX: (rawRect.left + rawRect.right) / 2,
            midY: (rawRect.top + rawRect.bottom) / 2,
          }
        : undefined;
    if (webTargets.length >= maxAtoms) return { webTargets, webTargetsTruncated: true };
    if (
      webTargetBudget.attempted >= MAX_TARGET_ATTEMPTS ||
      webTargetBudget.probes + 5 > MAX_TARGET_PROBES
    ) {
      return { webTargets, webTargetsTruncated: true, webTargetBudget };
    }
    webTargetBudget.attempted++;
    if (!canHit(el, rect)) continue;
    const layer = targetLayer(el);
    let fixedOverlayGroupId = visibility.getFixedOverlayGroupId(el);
    if (layer) {
      if (!layers.has(layer)) layers.set(layer, 'surface-' + layers.size);
      fixedOverlayGroupId = layers.get(layer) + '/' + (fixedOverlayGroupId ?? '');
    }
    const ancestorAtomIds: string[] = [];
    let parent = getComposedParent(el);
    for (
      let depth = 0;
      parent && depth < MAX_COMPOSED_HOPS;
      depth++, parent = getComposedParent(parent)
    ) {
      const id = ids.get(parent);
      if (id) ancestorAtomIds.push(id);
    }
    const id = visibility.elToAtomId.get(el) ?? 'W-' + (webTargets.length + 1);
    ids.set(el, id);
    webTargets.push({
      id,
      kind: 'control',
      tag: el.tagName,
      role,
      label: '',
      regionId: '',
      selector: buildSelector(el),
      ancestorAtomIds,
      rect,
      ...(hitRect ? { hitRect, visibleRect: rect } : {}),
      fixedOverlayGroupId,
    });
  }
  return { webTargets };
}
